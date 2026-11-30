/**
 * Example 3: Transparently handling a winner cancellation via adjustResult().
 * Edited receipts remain rule-validated and hash-committed, while verify()
 * explicitly marks `edited: true, seedReplay: false`.
 */

import { adjustResult, draw, verify } from "../src/index.js";

const input = {
  items: [
    { id: "A", name: "Vinyl LP", qty: 2 },
    { id: "B", name: "Cassette", qty: 1 },
  ],
  participants: [
    { name: "Alice", itemIds: ["A", "B"] },
    { name: "Bob", itemIds: ["A", "B"] },
    { name: "Carol", itemIds: ["A"] },
    { name: "Dana", itemIds: ["A", "B"] },
  ],
  options: {
    algorithm: "cap-flow-v1",
    maxWins: 1,
    maxWinsPerItem: 1,
    allowRepeatWin: false,
  },
};

const original = await draw(input, { seed: "release-demo-01" });
const winners = original.records.map((r) => r.winner);
const reserve = input.participants.map((p) => p.name).find((name) => !winners.includes(name));

const adjusted = await adjustResult(original, [reserve, winners[1], winners[2]], {
  finalizedAt: "2026-11-30T00:00:00.000Z",
});

if (!adjusted.ok) {
  throw new Error(adjusted.validation.errors.join("; "));
}

const verdict = await verify(adjusted.receipt);
console.log("Original slot 0 winner :", winners[0]);
console.log("Adjusted slot 0 winner :", adjusted.receipt.records[0].winner, `(${adjusted.receipt.records[0].reason})`);
console.log("Verification verdict   :", JSON.stringify(verdict));
