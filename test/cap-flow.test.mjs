import test from "node:test";
import assert from "node:assert/strict";
import { ALGORITHMS, draw, preflight, validateAllocation, verify } from "../src/index.js";

test("cap-flow-v1 avoids greedy deadlocks that naive sequential drawing fails on", async () => {
  // Item A (qty 1): Alice, Bob applied. Item B (qty 1): only Alice applied.
  // With maxWins=1, a greedy draw for A can pick Alice and leave B impossible to fill.
  // cap-flow-v1 must deduce that Alice is required for B and assign Bob to A across ALL seeds.
  const input = {
    items: [
      { id: "A", name: "Edition A", qty: 1 },
      { id: "B", name: "Edition B", qty: 1 },
    ],
    participants: [
      { name: "Alice", itemIds: ["A", "B"], weight: 100 },
      { name: "Bob", itemIds: ["A"], weight: 1 },
    ],
    options: {
      algorithm: ALGORITHMS.CAP_FLOW,
      maxWins: 1,
      maxWinsPerItem: 1,
      allowRepeatWin: false,
      weightMode: "tickets",
    },
  };

  assert.equal(preflight(input).feasible, true);
  for (let s = 0; s < 40; s++) {
    const receipt = await draw(input, { seed: `deadlock-${s}` });
    assert.equal(receipt.records.length, 2);
    assert.equal(receipt.records[0].winner, "Bob");
    assert.equal(receipt.records[1].winner, "Alice");
    assert.equal(validateAllocation(input, receipt.records).ok, true);
  }
});

test("cap-flow-v1 enforces both total win cap and per-item repeat cap across many seeds", async () => {
  const input = {
    items: [
      { id: "1", name: "Poster", qty: 4 },
      { id: "2", name: "Keychain", qty: 3 },
      { id: "3", name: "Sticker", qty: 3 },
    ],
    participants: [
      { name: "P1", itemIds: ["1", "2", "3"], weight: 5 },
      { name: "P2", itemIds: ["1", "2"], weight: 3 },
      { name: "P3", itemIds: ["1", "3"], weight: 2 },
      { name: "P4", itemIds: ["2", "3"], weight: 4 },
      { name: "P5", itemIds: ["1", "2", "3"], weight: 1 },
    ],
    options: {
      algorithm: ALGORITHMS.CAP_FLOW,
      maxWins: 3,
      maxWinsPerItem: 2,
      allowRepeatWin: true,
      weightMode: "tickets",
      itemOrderMode: "seeded_shuffle",
    },
  };

  const pre = preflight(input);
  assert.equal(pre.feasible, true);
  assert.equal(pre.neededSlots, 10);
  assert.equal(pre.maxAssignableSlots, 10);

  for (let i = 0; i < 30; i++) {
    const receipt = await draw(input, { seed: `multi-${i}` });
    assert.equal(receipt.records.length, 10);
    assert.equal(receipt.records.every((r) => r.status === "assigned"), true);
    assert.equal(validateAllocation(input, receipt.records).ok, true);
  }
});

test("cap-flow-v1 is strictly invariant to participant roster order and itemId list order", async () => {
  const baseParticipants = [
    { name: "Charlie", itemIds: ["2", "1"], weight: 2 },
    { name: "Alice", itemIds: ["1", "3", "2"], weight: 5 },
    { name: "Bob", itemIds: ["3", "1"], weight: 3 },
    { name: "Dana", itemIds: ["2", "3"], weight: 1 },
  ];
  const base = {
    items: [
      { id: "1", name: "Alpha", qty: 2 },
      { id: "2", name: "Beta", qty: 2 },
      { id: "3", name: "Gamma", qty: 1 },
    ],
    participants: baseParticipants,
    options: {
      algorithm: ALGORITHMS.CAP_FLOW,
      maxWins: 2,
      maxWinsPerItem: 1,
      allowRepeatWin: false,
      weightMode: "tickets",
    },
  };
  const reordered = {
    ...base,
    participants: [...baseParticipants].reverse().map((p) => ({
      ...p,
      itemIds: [...p.itemIds].reverse(),
    })),
  };

  const a = await draw(base, { seed: "order-invariance-seed" });
  const b = await draw(reordered, { seed: "order-invariance-seed" });

  assert.equal(a.inputHash, b.inputHash);
  assert.equal(a.resultHash, b.resultHash);
  assert.deepEqual(a.records, b.records);
});

test("preflight minimum-cut diagnostics pinpoint exact bottleneck items and cap limits", async () => {
  const infeasible = {
    items: [
      { id: "rare", name: "Rare Figure", qty: 5 },
      { id: "common", name: "Common Pin", qty: 1 },
    ],
    participants: [
      { name: "Alice", itemIds: ["rare", "common"] },
      { name: "Bob", itemIds: ["rare"] },
      { name: "Carol", itemIds: ["common"] },
    ],
    options: {
      algorithm: ALGORITHMS.CAP_FLOW,
      maxWins: 3,
      maxWinsPerItem: 2,
      allowRepeatWin: true,
    },
  };

  const pre = preflight(infeasible);
  assert.equal(pre.feasible, false);
  assert.equal(pre.neededSlots, 6);
  assert.equal(pre.maxAssignableSlots, 5);
  assert.ok(pre.cut);
  assert.deepEqual(pre.cut.items, ["Rare Figure"]);
  assert.equal(pre.cut.demand, 5);
  assert.equal(pre.cut.capacity, 4);
  assert.match(pre.message, /Rare Figure/);
  assert.match(pre.message, /per-item cap \(2\)/);

  await assert.rejects(
    () => draw(infeasible, { seed: "should-fail" }),
    (err) => err?.code === "INFEASIBLE_ALLOCATION" && err?.preflight?.feasible === false
  );
});

test("open_all fallback uses non-applicants ONLY when applicants cannot fill all slots", async () => {
  const input = {
    items: [{ id: "A", name: "Item A", qty: 3 }],
    participants: [
      { name: "Applicant1", itemIds: ["A"] },
      { name: "Other1", itemIds: [] },
      { name: "Other2", itemIds: [] },
    ],
    options: {
      algorithm: ALGORITHMS.CAP_FLOW,
      maxWins: 1,
      maxWinsPerItem: 1,
      allowRepeatWin: false,
      fallbackMode: "open_all",
    },
  };

  const receipt = await draw(input, { seed: "fallback-seed" });
  assert.equal(receipt.records.length, 3);
  assert.equal(receipt.records[0].winner, "Applicant1");
  assert.equal(receipt.records[0].reason, "applicant-feasible");
  assert.equal(receipt.records[1].reason, "fallback-open-all");
  assert.equal(receipt.records[2].reason, "fallback-open-all");
  assert.equal((await verify(receipt)).ok, true);
});

test("weighted sampling respects ticket weights statistically over 1,000 seeds", async () => {
  const input = {
    items: [{ id: "prize", name: "Grand Prize", qty: 1 }],
    participants: [
      { name: "Heavy", itemIds: ["prize"], weight: 9 },
      { name: "Light", itemIds: ["prize"], weight: 1 },
    ],
    options: {
      algorithm: ALGORITHMS.CAP_FLOW,
      maxWins: 1,
      maxWinsPerItem: 1,
      weightMode: "tickets",
    },
  };

  let heavyWins = 0;
  for (let i = 0; i < 1000; i++) {
    const r = await draw(input, { seed: `stat-${i}` });
    if (r.records[0].winner === "Heavy") heavyWins++;
  }
  // Expected ~900/1000 (std dev ~9.5); 850..950 is >5 sigma safety margin.
  assert.ok(heavyWins >= 850 && heavyWins <= 950, `unexpected heavyWins=${heavyWins}`);
});

test("simple, sequential, and max-flow-repeat algorithms execute and verify cleanly", async () => {
  const simpleInput = {
    participants: [{ name: "A", weight: 2 }, { name: "B", weight: 1 }, { name: "C", weight: 3 }],
    options: { algorithm: ALGORITHMS.SIMPLE, winnerCount: 2, weightMode: "tickets" },
  };
  const simpleReceipt = await draw(simpleInput, { seed: "simple-1" });
  assert.equal(simpleReceipt.records.length, 2);
  assert.notEqual(simpleReceipt.records[0].winner, simpleReceipt.records[1].winner);
  assert.equal((await verify(simpleReceipt)).ok, true);

  const seqInput = {
    items: [{ id: "1", name: "One", qty: 2 }],
    participants: [{ name: "A", itemIds: ["1"] }],
    options: { algorithm: ALGORITHMS.SEQUENTIAL, maxWins: 2 },
  };
  const seqReceipt = await draw(seqInput, { seed: "seq-1" });
  assert.equal(seqReceipt.records[0].status, "assigned");
  assert.equal(seqReceipt.records[1].status, "unassigned");
  assert.equal((await verify(seqReceipt)).ok, true);

  const repInput = {
    items: [{ id: "1", name: "One", qty: 3 }],
    participants: [{ name: "A", itemIds: ["1"] }, { name: "B", itemIds: ["1"] }],
    options: { algorithm: ALGORITHMS.MAX_FLOW_REPEAT, maxWins: 3, allowRepeatWin: true },
  };
  const repReceipt = await draw(repInput, { seed: "rep-1" });
  assert.equal(repReceipt.records.every((r) => r.status === "assigned"), true);
  assert.equal((await verify(repReceipt)).ok, true);
});

test("input validation rejects malformed options, duplicate names, and conflicting caps", () => {
  assert.throws(() => preflight(null), TypeError);
  assert.throws(() => preflight({ participants: [] }), RangeError);
  assert.throws(
    () =>
      preflight({
        items: [{ id: "A", qty: 1 }],
        participants: [{ name: "Alice", itemIds: ["A"] }, { name: "Alice", itemIds: ["A"] }],
      }),
    /Duplicate participant/
  );
  assert.throws(
    () =>
      preflight({
        items: [{ id: "A", qty: 1 }, { id: "A", qty: 2 }],
        participants: [{ name: "Alice", itemIds: ["A"] }],
      }),
    /Duplicate item/
  );
  assert.throws(
    () =>
      preflight({
        items: [{ id: "A", qty: 1 }],
        participants: [{ name: "Alice", itemIds: ["A"] }],
        options: { algorithm: ALGORITHMS.CAP_FLOW, excludeAfterWin: true, maxWins: 2 },
      }),
    /excludeAfterWin conflicts/
  );
});
