/**
 * Canonical serialization, input normalization, validation, and weight helpers.
 */

export const ALGORITHMS = Object.freeze({
  CAP_FLOW: "cap-flow-v1",
  SIMPLE: "simple",
  SEQUENTIAL: "sequential",
  MAX_FLOW_REPEAT: "max-flow-repeat",
});

export const SUPPORTED_ALGORITHMS = Object.freeze(Object.values(ALGORITHMS));
export const WEIGHT_MODES = Object.freeze(["equal", "tickets", "selected_count"]);
export const ITEM_ORDER_MODES = Object.freeze(["listed", "seeded_shuffle"]);
export const FALLBACK_MODES = Object.freeze(["none", "open_all"]);

export function byCodeUnit(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function idCompare(a, b) {
  const x = Number(a);
  const y = Number(b);
  if (Number.isFinite(x) && Number.isFinite(y) && String(x) === String(a) && String(y) === String(b) && x !== y) {
    return x - y;
  }
  return byCodeUnit(String(a), String(b));
}

export function sortedParticipants(participants) {
  return participants.slice().sort((a, b) => byCodeUnit(String(a.name), String(b.name)));
}

/**
 * Deterministic JSON serialization with object keys sorted by UTF-16 code units.
 * @param {unknown} value
 * @returns {string}
 */
export function stableStringify(value) {
  if (Array.isArray(value)) {
    return "[" + value.map((x) => (x === undefined ? "null" : stableStringify(x))).join(",") + "]";
  }
  if (value && typeof value === "object") {
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort(byCodeUnit);
    return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableStringify(value[k])).join(",") + "}";
  }
  return JSON.stringify(value);
}

function isPositiveInt(n, max = 999999) {
  return Number.isInteger(n) && n >= 1 && n <= max;
}

/**
 * Validate and normalize draw input without mutating the caller's object.
 * @param {object} raw
 */
export function normalizeInput(raw) {
  if (!raw || typeof raw !== "object") {
    throw new TypeError("Draw input must be a non-null object.");
  }

  const rawOptions = raw.options && typeof raw.options === "object" ? raw.options : {};
  const algorithm = rawOptions.algorithm ?? ALGORITHMS.CAP_FLOW;
  if (!SUPPORTED_ALGORITHMS.includes(algorithm)) {
    throw new RangeError(`Unsupported algorithm: ${String(algorithm).slice(0, 40)}`);
  }

  const weightMode = rawOptions.weightMode ?? "equal";
  if (!WEIGHT_MODES.includes(weightMode)) {
    throw new RangeError(`Unsupported weightMode: ${String(weightMode)}`);
  }

  const itemOrderMode = rawOptions.itemOrderMode ?? "listed";
  if (!ITEM_ORDER_MODES.includes(itemOrderMode)) {
    throw new RangeError(`Unsupported itemOrderMode: ${String(itemOrderMode)}`);
  }

  const fallbackMode = rawOptions.fallbackMode ?? "none";
  if (!FALLBACK_MODES.includes(fallbackMode)) {
    throw new RangeError(`Unsupported fallbackMode: ${String(fallbackMode)}`);
  }

  if (!Array.isArray(raw.participants) || raw.participants.length === 0) {
    throw new RangeError("participants must be a non-empty array.");
  }

  const seenNames = new Set();
  const participants = raw.participants.map((p, index) => {
    if (!p || typeof p !== "object") {
      throw new TypeError(`participants[${index}] must be an object.`);
    }
    const name = String(p.name ?? "").trim();
    if (!name) {
      throw new RangeError(`participants[${index}].name must be a non-empty string.`);
    }
    if (seenNames.has(name)) {
      throw new RangeError(`Duplicate participant name: ${name}`);
    }
    seenNames.add(name);

    const rawItemIds = Array.isArray(p.itemIds) ? p.itemIds : [];
    const itemIds = Array.from(new Set(rawItemIds.map((id) => String(id).trim()).filter(Boolean))).sort(idCompare);

    const weight = p.weight === undefined ? 1 : Number(p.weight);
    if (!Number.isFinite(weight) || weight <= 0) {
      throw new RangeError(`participants[${index}].weight must be a positive finite number.`);
    }
    return { name, itemIds, weight };
  });

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  if (algorithm !== ALGORITHMS.SIMPLE && rawItems.length === 0) {
    throw new RangeError("items must be a non-empty array for multi-item draw algorithms.");
  }

  const seenItemIds = new Set();
  const items = rawItems.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new TypeError(`items[${index}] must be an object.`);
    }
    const id = String(item.id ?? "").trim();
    const name = String(item.name ?? id).trim();
    const qty = Number(item.qty);
    if (!id) throw new RangeError(`items[${index}].id must be a non-empty string.`);
    if (seenItemIds.has(id)) throw new RangeError(`Duplicate item id: ${id}`);
    if (!isPositiveInt(qty, 9999)) throw new RangeError(`items[${index}].qty must be an integer between 1 and 9999.`);
    seenItemIds.add(id);
    return { id, name: name || id, qty };
  });

  if (algorithm === ALGORITHMS.SIMPLE) {
    const winnerCount = rawOptions.winnerCount === undefined ? 1 : Number(rawOptions.winnerCount);
    if (!isPositiveInt(winnerCount, 9999)) {
      throw new RangeError("options.winnerCount must be an integer between 1 and 9999.");
    }
    return {
      participants,
      items: [],
      options: {
        algorithm,
        winnerCount,
        weightMode: weightMode === "selected_count" ? "equal" : weightMode,
      },
    };
  }

  const excludeAfterWin = Boolean(rawOptions.excludeAfterWin);
  const maxWins = rawOptions.maxWins === undefined ? 1 : Number(rawOptions.maxWins);
  const allowRepeatWin = rawOptions.allowRepeatWin === undefined
    ? algorithm === ALGORITHMS.MAX_FLOW_REPEAT || (rawOptions.maxWinsPerItem !== undefined && Number(rawOptions.maxWinsPerItem) > 1)
    : Boolean(rawOptions.allowRepeatWin);
  const maxWinsPerItem = rawOptions.maxWinsPerItem === undefined
    ? (allowRepeatWin ? maxWins : 1)
    : Number(rawOptions.maxWinsPerItem);

  if (!isPositiveInt(maxWins, 9999)) {
    throw new RangeError("options.maxWins must be an integer between 1 and 9999.");
  }
  if (!isPositiveInt(maxWinsPerItem, 9999)) {
    throw new RangeError("options.maxWinsPerItem must be an integer between 1 and 9999.");
  }
  if (algorithm === ALGORITHMS.CAP_FLOW) {
    if (!allowRepeatWin && maxWinsPerItem !== 1) {
      throw new RangeError("When allowRepeatWin is false, maxWinsPerItem must be 1.");
    }
    if (excludeAfterWin && (maxWins > 1 || maxWinsPerItem > 1)) {
      throw new RangeError(
        `options.excludeAfterWin conflicts with maxWins=${maxWins} / maxWinsPerItem=${maxWinsPerItem}; set both caps to 1 or disable excludeAfterWin.`
      );
    }
  }

  return {
    participants,
    items,
    options: {
      algorithm,
      maxWins,
      maxWinsPerItem: algorithm === ALGORITHMS.CAP_FLOW ? maxWinsPerItem : (allowRepeatWin ? maxWins : 1),
      allowRepeatWin,
      excludeAfterWin,
      weightMode,
      itemOrderMode,
      fallbackMode,
    },
  };
}

/**
 * Compute selection weight for a normalized participant.
 * @param {{ itemIds: string[], weight: number }} participant
 * @param {{ weightMode: string }} options
 * @returns {number}
 */
export function weightFor(participant, options) {
  if (options.weightMode === "equal") return 1;
  if (options.weightMode === "tickets") return Math.max(1, Number(participant.weight) || 1);
  return Math.max(1, participant.itemIds.length || 1);
}

/**
 * Produce a canonical JSON string over normalized input and seed.
 * For `cap-flow-v1`, participant ordering is canonicalized by UTF-16 code units
 * so roster typing order never affects the hash or draw outcome.
 * @param {object} normalized
 * @param {string} seed
 * @returns {string}
 */
export function canonicalizeInput(normalized, seed) {
  const people = normalized.options.algorithm === ALGORITHMS.CAP_FLOW
    ? sortedParticipants(normalized.participants)
    : normalized.participants;

  return stableStringify({
    participants: people.map((p) => ({
      name: String(p.name),
      itemIds: p.itemIds.map(String).sort(idCompare),
      weight: Number(p.weight) || 1,
    })),
    items: normalized.items.map((item) => ({
      id: String(item.id),
      name: String(item.name),
      qty: Number(item.qty),
    })),
    options: {
      ...normalized.options,
      seed: String(seed),
    },
  });
}

/**
 * Canonical JSON serialization of draw records for hashing.
 * @param {Array<object>} records
 * @returns {string}
 */
export function canonicalizeRecords(records) {
  return stableStringify(records.map((r) => ({
    status: r.status,
    itemId: String(r.itemId),
    itemName: String(r.itemName),
    slot: r.slot,
    winner: r.winner === null ? null : String(r.winner),
    weight: r.weight,
    candidateCount: r.candidateCount,
    totalWeight: r.totalWeight,
    random: r.random,
    reason: String(r.reason),
  })));
}

/**
 * Seeded Fisher-Yates shuffle returning a new array.
 * @template T
 * @param {T[]} arr
 * @param {() => number} rng
 * @returns {T[]}
 */
export function seededShuffle(arr, rng) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Deterministic weighted pick from a candidate list using `rng()`.
 * @param {Array<object>} candidates
 * @param {() => number} rng
 * @param {object} options
 */
export function weightedPick(candidates, rng, options) {
  const pool = candidates
    .map((person) => ({ person, weight: weightFor(person, options) }))
    .filter((entry) => entry.weight > 0);
  const totalWeight = pool.reduce((sum, entry) => sum + entry.weight, 0);
  if (!pool.length || totalWeight <= 0) return null;
  const random = rng();
  let target = random * totalWeight;
  for (const entry of pool) {
    target -= entry.weight;
    if (target < 0) return { person: entry.person, weight: entry.weight, random, totalWeight };
  }
  const last = pool[pool.length - 1];
  return { person: last.person, weight: last.weight, random, totalWeight };
}
