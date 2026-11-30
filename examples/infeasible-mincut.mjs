/**
 * Example 2: Diagnosing an impossible allocation BEFORE drawing via minimum-cut analysis.
 */

import { preflight } from "../src/index.js";

const infeasibleInput = {
  items: [
    { id: "rare", name: "Signed Polaroid", qty: 4 },
    { id: "std", name: "Standard Badge", qty: 2 },
  ],
  participants: [
    { name: "Alice", itemIds: ["rare", "std"] },
    { name: "Bob", itemIds: ["rare"] },
    { name: "Carol", itemIds: ["std"] },
    { name: "Dana", itemIds: ["std"] },
  ],
  options: {
    algorithm: "cap-flow-v1",
    maxWins: 3,
    maxWinsPerItem: 1,
    allowRepeatWin: false,
  },
};

const check = preflight(infeasibleInput);
console.log("Feasible:", check.feasible);
console.log("Diagnosis:", check.message);
console.log("Minimum cut:", JSON.stringify(check.cut, null, 2));
