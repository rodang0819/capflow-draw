/**
 * High-level draw execution, deterministic replay verification, rule validation,
 * and transparent post-draw operator adjustments.
 */

import {
  ALGORITHMS,
  canonicalizeInput,
  canonicalizeRecords,
  normalizeInput,
  seededShuffle,
  weightedPick,
  weightFor,
} from "./canonical.js";
import { cryptoSeed, makeRng, sha256 } from "./crypto.js";
import { drawCapFlow, drawMaxFlowRepeat, preflightCapFlow } from "./cap-flow.js";

export const RECEIPT_SCHEMA = "capflow-draw-receipt-v1";

function drawSimple(normalized, rng) {
  const records = [];
  const used = new Set();
  for (let i = 0; i < normalized.options.winnerCount; i++) {
    const candidates = normalized.participants.filter((p) => !used.has(p.name));
    if (!candidates.length) break;
    const pick = weightedPick(candidates, rng, normalized.options);
    if (!pick) break;
    used.add(pick.person.name);
    records.push({
      status: "assigned",
      itemId: "0",
      itemName: "simple",
      slot: i + 1,
      winner: pick.person.name,
      weight: weightFor(pick.person, normalized.options),
      candidateCount: candidates.length,
      totalWeight: pick.totalWeight,
      random: pick.random,
      reason: "simple-draw",
    });
  }
  return records;
}

function drawSequential(normalized, rng) {
  const o = normalized.options;
  const records = [];
  const winCount = new Map();
  const totalCap = o.excludeAfterWin ? 1 : o.maxWins;
  const order = o.itemOrderMode === "seeded_shuffle" ? seededShuffle(normalized.items, rng) : normalized.items.slice();

  for (const item of order) {
    const usedInItem = new Set();
    for (let slot = 1; slot <= item.qty; slot++) {
      let candidates = normalized.participants.filter(
        (p) => p.itemIds.includes(item.id) && !usedInItem.has(p.name) && (winCount.get(p.name) || 0) < totalCap
      );
      let reason = "applicant-sequential";
      if (!candidates.length && o.fallbackMode === "open_all") {
        candidates = normalized.participants.filter(
          (p) => !usedInItem.has(p.name) && (winCount.get(p.name) || 0) < totalCap
        );
        reason = "fallback-open-all";
      }
      if (!candidates.length) {
        records.push({
          status: "unassigned",
          itemId: item.id,
          itemName: item.name,
          slot,
          winner: null,
          weight: 0,
          candidateCount: 0,
          totalWeight: 0,
          random: null,
          reason: "no-candidate",
        });
        continue;
      }
      const pick = weightedPick(candidates, rng, o);
      usedInItem.add(pick.person.name);
      winCount.set(pick.person.name, (winCount.get(pick.person.name) || 0) + 1);
      records.push({
        status: "assigned",
        itemId: item.id,
        itemName: item.name,
        slot,
        winner: pick.person.name,
        weight: weightFor(pick.person, o),
        candidateCount: candidates.length,
        totalWeight: pick.totalWeight,
        random: pick.random,
        reason,
      });
    }
  }

  const rank = new Map(normalized.items.map((item, idx) => [String(item.id), idx]));
  const statusRank = (s) => (s === "assigned" ? 0 : 1);
  records.sort(
    (a, b) =>
      (rank.get(String(a.itemId)) ?? 0) - (rank.get(String(b.itemId)) ?? 0) ||
      statusRank(a.status) - statusRank(b.status) ||
      a.slot - b.slot
  );
  return records;
}

/**
 * Derive the effective constraint profile for a normalized draw input.
 * @param {object} input
 */
export function ruleProfile(input) {
  const normalized = normalizeInput(input);
  const o = normalized.options;
  if (o.algorithm === ALGORITHMS.SIMPLE) {
    return { algorithm: o.algorithm, totalCap: 1, pairCap: 1, openAll: true, requireComplete: false };
  }
  const totalCap = o.excludeAfterWin ? 1 : o.maxWins;
  const openAll = o.fallbackMode === "open_all";
  if (o.algorithm === ALGORITHMS.CAP_FLOW) {
    const pairCap = Math.min(o.allowRepeatWin ? o.maxWinsPerItem : 1, totalCap);
    return { algorithm: o.algorithm, totalCap, pairCap, openAll, requireComplete: true };
  }
  if (o.algorithm === ALGORITHMS.MAX_FLOW_REPEAT) {
    return { algorithm: o.algorithm, totalCap, pairCap: totalCap, openAll, requireComplete: false };
  }
  return { algorithm: o.algorithm, totalCap, pairCap: 1, openAll, requireComplete: false };
}

/**
 * Check whether a constrained draw input can fill every item slot under all caps.
 * For infeasible inputs, returns minimum-cut bottleneck diagnostics.
 * @param {object} input
 */
export function preflight(input) {
  const normalized = normalizeInput(input);
  if (normalized.options.algorithm === ALGORITHMS.SIMPLE) {
    const neededSlots = normalized.options.winnerCount;
    const maxAssignableSlots = Math.min(neededSlots, normalized.participants.length);
    return {
      feasible: maxAssignableSlots === neededSlots,
      neededSlots,
      maxAssignableSlots,
      message:
        maxAssignableSlots === neededSlots
          ? null
          : `Requested ${neededSlots} distinct winners, but only ${normalized.participants.length} participant(s) exist.`,
      cut: null,
    };
  }
  return preflightCapFlow(normalized);
}

async function simulateNormalized(normalized, seed) {
  const canonicalText = canonicalizeInput(normalized, seed);
  const inputHash = await sha256(canonicalText);
  const rng = makeRng(`${seed}|${inputHash.slice(0, 24)}`);

  let records;
  switch (normalized.options.algorithm) {
    case ALGORITHMS.SIMPLE:
      records = drawSimple(normalized, rng);
      break;
    case ALGORITHMS.CAP_FLOW:
      records = drawCapFlow(normalized, rng);
      break;
    case ALGORITHMS.MAX_FLOW_REPEAT:
      records = drawMaxFlowRepeat(normalized, rng);
      break;
    case ALGORITHMS.SEQUENTIAL:
      records = drawSequential(normalized, rng);
      break;
    default:
      throw new RangeError(`Unsupported algorithm: ${normalized.options.algorithm}`);
  }

  const resultHash = await sha256(canonicalizeRecords(records));
  return { inputHash, resultHash, records };
}

/**
 * Run a deterministic, cryptographically committed draw and return a verifiable receipt.
 * @param {object} input
 * @param {{ seed?: string }} [opts]
 */
export async function draw(input, opts = {}) {
  const normalized = normalizeInput(input);
  const seed = opts.seed !== undefined && String(opts.seed).length > 0 ? String(opts.seed) : cryptoSeed();
  const { inputHash, resultHash, records } = await simulateNormalized(normalized, seed);
  return {
    schema: RECEIPT_SCHEMA,
    algorithm: normalized.options.algorithm,
    seed,
    inputHash,
    resultHash,
    input: normalized,
    records,
  };
}

/**
 * Validate a set of draw records against all rules of `input` (and optional immutable `baseRecords`).
 * @param {object} input
 * @param {Array<object>} records
 * @param {Array<object>} [baseRecords]
 */
export function validateAllocation(input, records, baseRecords) {
  const normalized = normalizeInput(input);
  const profile = ruleProfile(normalized);
  const errors = [];

  if (!Array.isArray(records)) {
    return { ok: false, errors: ["records must be an array."] };
  }

  const byName = new Map(normalized.participants.map((p) => [p.name, p]));
  const perPerson = new Map();
  const perPair = new Map();
  const perItem = new Map();
  const seenSimple = new Set();

  if (baseRecords !== undefined) {
    if (!Array.isArray(baseRecords) || records.length !== baseRecords.length) {
      errors.push("Slot count does not match the original draw.");
    } else {
      records.forEach((r, idx) => {
        const b = baseRecords[idx];
        if (
          String(r.itemId) !== String(b.itemId) ||
          r.slot !== b.slot ||
          r.status !== b.status ||
          (b.status !== "assigned" && r.winner !== b.winner)
        ) {
          errors.push(`Slot ${b.itemName} #${b.slot}: layout differs from the original draw.`);
        }
      });
    }
  }

  for (const r of records) {
    if (r.status !== "assigned") {
      if (profile.requireComplete) {
        errors.push(`Slot ${r.itemName} #${r.slot}: unassigned slot is not allowed under ${profile.algorithm}.`);
      }
      continue;
    }
    const person = byName.get(r.winner);
    if (!person) {
      errors.push(`Slot ${r.itemName} #${r.slot}: "${r.winner}" is not in the participant roster.`);
      continue;
    }
    if (profile.algorithm === ALGORITHMS.SIMPLE) {
      if (seenSimple.has(r.winner)) {
        errors.push(`${r.winner}: simple draw allows at most one win per participant.`);
      }
      seenSimple.add(r.winner);
    } else if (!profile.openAll && !person.itemIds.includes(String(r.itemId))) {
      errors.push(`Slot ${r.itemName} #${r.slot}: "${r.winner}" is not eligible for item "${r.itemId}".`);
    }

    const pairKey = `${r.winner}\u0000${String(r.itemId)}`;
    perPerson.set(r.winner, (perPerson.get(r.winner) || 0) + 1);
    perPair.set(pairKey, (perPair.get(pairKey) || 0) + 1);
    perItem.set(String(r.itemId), (perItem.get(String(r.itemId)) || 0) + 1);
  }

  if (profile.algorithm !== ALGORITHMS.SIMPLE) {
    for (const item of normalized.items) {
      const assigned = perItem.get(String(item.id)) || 0;
      if (profile.requireComplete ? assigned !== item.qty : assigned > item.qty) {
        errors.push(`Item "${item.name}": expected ${item.qty} slot(s), got ${assigned}.`);
      }
    }
    for (const [name, count] of perPerson) {
      if (count > profile.totalCap) {
        errors.push(`${name}: exceeded total win cap of ${profile.totalCap} (got ${count}).`);
      }
    }
    for (const [pairKey, count] of perPair) {
      if (count > profile.pairCap) {
        const [name, itemId] = pairKey.split("\u0000");
        const itemName = normalized.items.find((i) => String(i.id) === itemId)?.name || itemId;
        errors.push(`${name}: exceeded per-item cap of ${profile.pairCap} on "${itemName}" (got ${count}).`);
      }
    }
  } else if (records.filter((r) => r.status === "assigned").length > normalized.options.winnerCount) {
    errors.push(`Assigned winners exceed options.winnerCount (${normalized.options.winnerCount}).`);
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Create a rule-validated, transparently labeled operator adjustment of an existing receipt.
 * Never mutates the input receipt and never retains replaced records inside `adjustment`.
 * @param {object} receipt
 * @param {Array<string|null>} nextWinners
 * @param {{ finalizedAt?: string }} [opts]
 */
export async function adjustResult(receipt, nextWinners, opts = {}) {
  if (!receipt || typeof receipt !== "object" || !Array.isArray(receipt.records)) {
    throw new TypeError("receipt must be a valid draw receipt.");
  }
  const normalized = normalizeInput(receipt.input);
  const byName = new Map(normalized.participants.map((p) => [p.name, p]));
  const base = receipt.records;

  if (!Array.isArray(nextWinners) || nextWinners.length !== base.length) {
    return {
      ok: false,
      changed: false,
      validation: { ok: false, errors: ["nextWinners length must match receipt.records length."] },
      receipt: null,
    };
  }

  const nextRecords = base.map((row, idx) => {
    const proposed = nextWinners[idx];
    if (row.status !== "assigned" || proposed === row.winner) return { ...row };
    if (!byName.has(proposed)) {
      return { ...row, winner: proposed === null ? null : String(proposed) };
    }
    return {
      ...row,
      winner: proposed,
      weight: weightFor(byName.get(proposed), normalized.options),
      candidateCount: 0,
      totalWeight: 0,
      random: null,
      reason: "operator-adjusted",
    };
  });

  const validation = validateAllocation(normalized, nextRecords, base);
  const changed = base.some((row, idx) => row.status === "assigned" && nextWinners[idx] !== row.winner);

  if (!validation.ok) {
    return { ok: false, changed, validation, receipt: null };
  }
  if (!changed) {
    return { ok: true, changed: false, validation, receipt: structuredClone(receipt) };
  }

  const resultHash = await sha256(canonicalizeRecords(nextRecords));
  const nextReceipt = {
    schema: RECEIPT_SCHEMA,
    algorithm: normalized.options.algorithm,
    seed: String(receipt.seed),
    inputHash: String(receipt.inputHash),
    resultHash,
    input: normalized,
    records: nextRecords,
    adjustment: {
      kind: "operator-edited",
      editNo: (receipt.adjustment?.editNo || 0) + 1,
      finalizedAt: opts.finalizedAt || new Date().toISOString(),
    },
  };

  return { ok: true, changed: true, validation, receipt: nextReceipt };
}

/**
 * Independently verify a draw receipt.
 * - Pure receipts (`adjustment === undefined`) replay deterministically from `(input, seed)`
 *   and must match `inputHash`, `resultHash`, and every record exactly.
 * - Operator-edited receipts (`adjustment !== undefined`) are NEVER reported as `seedReplay: true`;
 *   instead, `inputHash`, all allocation constraints, and `resultHash` are verified.
 * @param {object} receipt
 */
export async function verify(receipt) {
  const out = {
    ok: false,
    algorithm: null,
    edited: false,
    seedReplay: true,
    inputHashMatch: false,
    resultHashMatch: false,
    recordsMatch: false,
    reasons: [],
  };

  if (!receipt || typeof receipt !== "object") {
    out.reasons.push("Receipt must be a non-null object.");
    return out;
  }
  if (receipt.schema !== RECEIPT_SCHEMA) {
    out.reasons.push(`Unsupported receipt schema: ${String(receipt.schema)}`);
    return out;
  }

  let normalized;
  try {
    normalized = normalizeInput(receipt.input);
  } catch (err) {
    out.reasons.push(err instanceof Error ? err.message : "Invalid draw input.");
    return out;
  }

  if (receipt.algorithm !== normalized.options.algorithm) {
    out.reasons.push("Receipt algorithm does not match input.options.algorithm.");
    return out;
  }
  out.algorithm = normalized.options.algorithm;

  if (!Array.isArray(receipt.records)) {
    out.reasons.push("Receipt records must be an array.");
    return out;
  }

  const seed = String(receipt.seed ?? "");
  if (!seed) {
    out.reasons.push("Receipt seed must be a non-empty string.");
    return out;
  }

  if (receipt.adjustment !== undefined) {
    out.edited = true;
    out.seedReplay = false;
    if (
      !receipt.adjustment ||
      typeof receipt.adjustment !== "object" ||
      receipt.adjustment.kind !== "operator-edited" ||
      !Number.isInteger(receipt.adjustment.editNo) ||
      receipt.adjustment.editNo < 1
    ) {
      out.reasons.push("Invalid adjustment metadata.");
      return out;
    }

    const expectedInputHash = await sha256(canonicalizeInput(normalized, seed));
    out.inputHashMatch = String(receipt.inputHash || "").toLowerCase() === expectedInputHash;
    const rules = validateAllocation(normalized, receipt.records);
    out.recordsMatch = rules.ok;
    const expectedResultHash = await sha256(canonicalizeRecords(receipt.records));
    out.resultHashMatch = String(receipt.resultHash || "").toLowerCase() === expectedResultHash;

    if (!out.inputHashMatch) out.reasons.push("inputHash does not match canonical input and seed.");
    if (!rules.ok) out.reasons.push("Final allocation violates draw rules: " + rules.errors.slice(0, 3).join(" "));
    if (!out.resultHashMatch) out.reasons.push("resultHash does not match final records.");
    out.ok = out.inputHashMatch && out.recordsMatch && out.resultHashMatch;
    return out;
  }

  try {
    const replay = await simulateNormalized(normalized, seed);
    out.inputHashMatch = String(receipt.inputHash || "").toLowerCase() === replay.inputHash;
    out.resultHashMatch = String(receipt.resultHash || "").toLowerCase() === replay.resultHash;
    out.recordsMatch = canonicalizeRecords(receipt.records) === canonicalizeRecords(replay.records);

    if (!out.inputHashMatch) out.reasons.push("inputHash does not match canonical input and seed.");
    if (!out.resultHashMatch) out.reasons.push("resultHash does not match replayed draw.");
    if (!out.recordsMatch) out.reasons.push("Recorded winners do not match deterministic replay.");
    out.ok = out.inputHashMatch && out.resultHashMatch && out.recordsMatch;
  } catch (err) {
    out.reasons.push(err?.code === "INFEASIBLE_ALLOCATION" ? "Input is infeasible under configured caps." : "Replay failed.");
  }
  return out;
}
