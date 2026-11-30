/**
 * Example 1: Group-buy multi-item allocation with per-person total cap,
 * per-item repeat cap, ticket weights, deterministic replay verification,
 * and collision-aware public winner masking.
 */

import { draw, maskNames, preflight, verify } from "../src/index.js";

const input = {
  items: [
    { id: "set-a", name: "Character Photocard A", qty: 2 },
    { id: "set-b", name: "Character Photocard B", qty: 2 },
    { id: "set-c", name: "Limited Acrylic Stand", qty: 1 },
  ],
  participants: [
    { name: "alice_01", itemIds: ["set-a", "set-b", "set-c"], weight: 3 },
    { name: "alex_99", itemIds: ["set-a", "set-b"], weight: 2 },
    { name: "mina_k", itemIds: ["set-b", "set-c"], weight: 2 },
    { name: "sora_lee", itemIds: ["set-a", "set-c"], weight: 1 },
  ],
  options: {
    algorithm: "cap-flow-v1",
    maxWins: 2,
    maxWinsPerItem: 1,
    allowRepeatWin: false,
    weightMode: "tickets",
    itemOrderMode: "seeded_shuffle",
  },
};

const check = preflight(input);
if (!check.feasible) {
  throw new Error(`Allocation infeasible: ${check.message}`);
}

const receipt = await draw(input, { seed: "group-buy-2026-11-30" });
const verdict = await verify(receipt);

const rawWinners = receipt.records.map((r) => r.winner);
const publicMasks = maskNames(rawWinners);

console.log("Input SHA-256 :", receipt.inputHash);
console.log("Result SHA-256:", receipt.resultHash);
console.log("Verified      :", verdict.ok, `(seedReplay=${verdict.seedReplay})`);
console.log("\nPublic masked results:");
receipt.records.forEach((rec, i) => {
  console.log(`  - ${rec.itemName} #${rec.slot}: ${publicMasks[i]} (raw: ${rec.winner})`);
});
