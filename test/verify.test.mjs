import test from "node:test";
import assert from "node:assert/strict";
import {
  ALGORITHMS,
  adjustResult,
  canonicalizeRecords,
  cryptoSeed,
  draw,
  sha256,
  sha256Pure,
  verify,
} from "../src/index.js";

function deepFreeze(obj) {
  if (obj && typeof obj === "object") {
    Object.freeze(obj);
    for (const v of Object.values(obj)) deepFreeze(v);
  }
  return obj;
}

test("pure-JS SHA-256 matches Web Crypto SHA-256 and NIST vectors exactly", async () => {
  const vectors = [
    ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    ["capflow-draw 한글 🐈‍⬛ verification", null],
  ];
  for (const [text, expected] of vectors) {
    const web = await sha256(text);
    const pure = sha256Pure(text);
    assert.equal(pure, web);
    if (expected) assert.equal(web, expected);
  }
});

test("cryptoSeed produces 128-bit formatted hex strings", () => {
  const a = cryptoSeed();
  const b = cryptoSeed();
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}$/);
  assert.notEqual(a, b);
});

test("pure draw receipt verifies via deterministic replay and catches every tamper vector", async () => {
  const input = deepFreeze({
    items: [
      { id: "A", name: "Photocard A", qty: 2 },
      { id: "B", name: "Photocard B", qty: 2 },
    ],
    participants: [
      { name: "Alice", itemIds: ["A", "B"], weight: 2 },
      { name: "Bob", itemIds: ["A", "B"], weight: 1 },
      { name: "Carol", itemIds: ["A", "B"], weight: 3 },
      { name: "Dana", itemIds: ["A", "B"], weight: 1 },
    ],
    options: {
      algorithm: ALGORITHMS.CAP_FLOW,
      maxWins: 2,
      maxWinsPerItem: 1,
      allowRepeatWin: false,
      weightMode: "tickets",
    },
  });

  const receipt = await draw(input, { seed: "audit-seed-2026" });
  const verdict = await verify(deepFreeze(structuredClone(receipt)));
  assert.deepEqual(verdict, {
    ok: true,
    algorithm: ALGORITHMS.CAP_FLOW,
    edited: false,
    seedReplay: true,
    inputHashMatch: true,
    resultHashMatch: true,
    recordsMatch: true,
    reasons: [],
  });

  const tamperCases = [
    ["winner swapped without rehash", (r) => { r.records[0].winner = "Alice" === r.records[0].winner ? "Bob" : "Alice"; }],
    ["seed altered", (r) => { r.seed = "different-seed"; }],
    ["inputHash altered", (r) => { r.inputHash = "0".repeat(64); }],
    ["resultHash altered", (r) => { r.resultHash = "f".repeat(64); }],
    ["participant weight altered", (r) => { r.input.participants[0].weight = 99; }],
    ["slot dropped", (r) => { r.records.pop(); }],
    ["schema altered", (r) => { r.schema = "unknown-v99"; }],
  ];

  for (const [label, mutate] of tamperCases) {
    const mutated = structuredClone(receipt);
    mutate(mutated);
    const res = await verify(mutated);
    assert.equal(res.ok, false, `expected tamper failure for: ${label}`);
    assert.ok(res.reasons.length > 0);
  }
});

test("operator adjustment enforces rules, marks edited rows, never masquerades as seed replay, and catches tampering", async () => {
  const input = {
    items: [
      { id: "A", name: "Album A", qty: 3 },
      { id: "B", name: "Album B", qty: 1 },
    ],
    participants: [
      { name: "P1", itemIds: ["A", "B"] },
      { name: "P2", itemIds: ["A"] },
      { name: "P3", itemIds: ["B"] },
      { name: "P4", itemIds: ["A", "B"] },
    ],
    options: {
      algorithm: ALGORITHMS.CAP_FLOW,
      maxWins: 2,
      maxWinsPerItem: 2,
      allowRepeatWin: true,
    },
  };

  const base = await draw(input, { seed: "adjust-seed" });
  const currentWinners = base.records.map((r) => r.winner);

  // Unchanged winners -> changed: false
  const noop = await adjustResult(base, currentWinners);
  assert.equal(noop.ok, true);
  assert.equal(noop.changed, false);

  // Invalid edits rejected with no receipt produced
  const ineligible = await adjustResult(base, ["P3", currentWinners[1], currentWinners[2], currentWinners[3]]);
  assert.equal(ineligible.ok, false);
  assert.equal(ineligible.receipt, null);
  assert.ok(ineligible.validation.errors.some((e) => e.includes("not eligible")));

  const outsider = await adjustResult(base, ["Mallory", currentWinners[1], currentWinners[2], currentWinners[3]]);
  assert.equal(outsider.ok, false);
  assert.ok(outsider.validation.errors.some((e) => e.includes("not in the participant roster")));

  const overPairCap = await adjustResult(base, ["P1", "P1", "P1", currentWinners[3]]);
  assert.equal(overPairCap.ok, false);
  assert.ok(overPairCap.validation.errors.some((e) => e.includes("per-item cap")));

  const overTotalCap = await adjustResult(base, ["P1", "P1", "P4", "P1"]);
  assert.equal(overTotalCap.ok, false);
  assert.ok(overTotalCap.validation.errors.some((e) => e.includes("total win cap")));

  // Valid replacement of slot 0
  const replacement = ["P1", "P2", "P4"].find((n) => n !== currentWinners[0] && currentWinners.filter((w) => w === n).length < 2);
  assert.ok(replacement);
  const validWinners = [replacement, ...currentWinners.slice(1)];
  const adj = await adjustResult(base, validWinners, { finalizedAt: "2026-11-30T00:00:00.000Z" });
  assert.equal(adj.ok, true);
  assert.equal(adj.changed, true);
  assert.equal(adj.receipt.records[0].winner, replacement);
  assert.equal(adj.receipt.records[0].reason, "operator-adjusted");
  assert.equal(adj.receipt.records[0].random, null);
  assert.deepEqual(adj.receipt.adjustment, {
    kind: "operator-edited",
    editNo: 1,
    finalizedAt: "2026-11-30T00:00:00.000Z",
  });
  assert.equal(JSON.stringify(adj.receipt).includes(base.resultHash), false);

  // Verification classifies it as edited=true, seedReplay=false
  const editedVerdict = await verify(adj.receipt);
  assert.deepEqual(editedVerdict, {
    ok: true,
    algorithm: ALGORITHMS.CAP_FLOW,
    edited: true,
    seedReplay: false,
    inputHashMatch: true,
    resultHashMatch: true,
    recordsMatch: true,
    reasons: [],
  });

  // Stripping `adjustment` cannot turn an edited receipt into a passing seed replay
  const stripped = structuredClone(adj.receipt);
  delete stripped.adjustment;
  const strippedVerdict = await verify(stripped);
  assert.equal(strippedVerdict.ok, false);
  assert.equal(strippedVerdict.seedReplay, true);

  // Even a re-hashed edited receipt with an outsider winner fails rule verification
  const forged = structuredClone(adj.receipt);
  forged.records[0].winner = "Mallory";
  forged.resultHash = await sha256(canonicalizeRecords(forged.records));
  const forgedVerdict = await verify(forged);
  assert.equal(forgedVerdict.ok, false);
  assert.equal(forgedVerdict.resultHashMatch, true);
  assert.equal(forgedVerdict.recordsMatch, false);
});
