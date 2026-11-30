# capflow-draw

Zero-dependency, cryptographically verifiable, deadlock-free constrained draw engine for JavaScript (Node.js ≥ 18 and browsers).

Originated from the Rodang0819 community group-buying platform, `capflow-draw` solves a recurring allocation and fairness problem faced by group-buy organizers, merchandise/blind-box split hosts, event organizers, and community raffle tools: **how to allocate limited multi-item inventory under per-person total caps, per-item caps, eligibility lists, and ticket weights without deadlocking mid-draw—while producing a self-contained, SHA-256 verifiable receipt.**

## Why `capflow-draw`?

### The real-world problem

When allocating scarce items across a roster of participants (for example, character photocards, blind-box splits, workshop seats, or limited community merchandise), organizers routinely enforce four simultaneous rules:

1. **Eligibility** — participants only receive items they applied for (with optional fallback when an item has too few applicants).
2. **Per-person total win cap** (`maxWins`) — no participant takes more than *K* slots across the entire event.
3. **Per-person same-item cap** (`maxWinsPerItem`) — a participant can win at most *C* copies of the same item.
4. **Weighted selection** — participants with more tickets or broader applications have proportionally higher selection weight.

A naive sequential draw fails in two painful ways:

- **Mid-draw deadlocks:** Picking a flexible participant early for Item A can leave Item B with zero remaining eligible candidates—even though a complete, valid allocation existed.
- **Opaque re-rolls:** When a draw fails or gets re-run manually, participants have no way to tell whether the organizer re-rolled to fix a deadlock or cherry-picked a favorable outcome.

### How `capflow-draw` solves it

1. **Max-flow feasibility preflight & minimum-cut diagnostics (`preflight`)**
   Before drawing, `capflow-draw` models the event as a capacitated bipartite flow network:

   ```text
   source ─(remaining qty)─▶ item i ─(pairCap − used[i][j])─▶ person j ─(totalCap − tot[j])─▶ sink
   ```

   Edmonds-Karp maximum flow verifies whether every slot can be filled simultaneously. If not, the residual-graph minimum *s-t* cut identifies the exact bottleneck items and whether the shortfall comes from `maxWins` or `maxWinsPerItem`—so organizers fix constraints upfront rather than discovering deadlocks mid-draw.

2. **Deadlock-free weighted sequential draw (`cap-flow-v1`)**
   At every slot, reverse reachability on the residual flow graph filters candidates strictly to participants whose assignment **preserves a complete allocation for all remaining slots**. One feasible candidate is chosen by ticket weight using a seeded PRNG (`xmur3` + `sfc32`), and the residual flow is updated incrementally via augmenting-cycle commit.

3. **Order-independent canonical commitments & deterministic replay (`verify`)**
   Participants are canonicalized by UTF-16 code-unit order and serialized deterministically before hashing (`SHA-256` via Web Crypto with a pure-JS FIPS 180-4 fallback). The PRNG seed is bound to `seed | inputHash[0..24]`, so changing any participant, weight, quantity, or option changes the entire stream. Anyone with the JSON receipt can call `verify(receipt)` to replay the draw bit-for-bit.

4. **Transparent post-draw operator adjustments (`adjustResult`)**
   Real events have dropouts and cancellations. `adjustResult()` validates replacement winners against the exact rules of the original draw, marks changed rows as `operator-adjusted` (`random: null`), re-hashes the final records, and tags the receipt with `adjustment.kind = "operator-edited"`. `verify()` **never** reports an edited receipt as `seedReplay: true`, and stripping `adjustment` fails replay verification.

5. **Collision-aware Unicode grapheme privacy masking (`maskNames`)**
   Public winner announcements often need to hide full usernames and handle lengths while still letting two winners with similar prefixes tell themselves apart. `maskNames()` uses `Intl.Segmenter` grapheme clusters (safe for Hangul, accented Latin, and ZWJ emoji like `🐈‍⬛`), applies a fixed-length `***` mask, progressively reveals characters **only for colliding handles** in the same list, and never reveals a complete name.

## Installation

```bash
npm install capflow-draw
```

Requirements:
- Node.js `>= 18.0.0` (or any modern browser with ES modules; zero runtime dependencies).

## Quick Start

```js
import { draw, maskNames, preflight, verify } from "capflow-draw";

const input = {
  items: [
    { id: "set-a", name: "Photocard A", qty: 2 },
    { id: "set-b", name: "Photocard B", qty: 1 },
  ],
  participants: [
    { name: "alice_01", itemIds: ["set-a", "set-b"], weight: 3 },
    { name: "alex_99", itemIds: ["set-a"], weight: 2 },
    { name: "mina_k", itemIds: ["set-a", "set-b"], weight: 1 },
  ],
  options: {
    algorithm: "cap-flow-v1",
    maxWins: 1,
    maxWinsPerItem: 1,
    allowRepeatWin: false,
    weightMode: "tickets",
  },
};

// 1. Check feasibility before drawing
const check = preflight(input);
if (!check.feasible) {
  throw new Error(check.message);
}

// 2. Run a deterministic, SHA-256 committed draw
const receipt = await draw(input, { seed: "event-2026-11-30" });

// 3. Independently verify the receipt
const verdict = await verify(receipt);
console.log(verdict);
// { ok: true, algorithm: 'cap-flow-v1', edited: false, seedReplay: true, ... }

// 4. Mask winner handles for public display without splitting emoji or leaking length
const masked = maskNames(receipt.records.map((r) => r.winner));
console.log(masked);
```

## CLI Usage

`capflow-draw` ships with a zero-dependency CLI for running and auditing JSON draw files:

```bash
# Check feasibility (exits 0 if feasible, 2 if infeasible with min-cut JSON)
npx capflow-draw preflight draw-input.json

# Execute a draw and write a verifiable receipt
npx capflow-draw draw draw-input.json --seed "my-public-seed" > receipt.json

# Independently verify a published receipt (exits 0 if valid, 2 if tampered/invalid)
npx capflow-draw verify receipt.json

# Mask a JSON array of winner names
npx capflow-draw mask winners.json
```

## Public API

### `preflight(input)`
Validates `input` and runs Edmonds-Karp max-flow feasibility analysis.
- Returns `{ feasible, neededSlots, maxAssignableSlots, message, cut }`.
- When `feasible === false`, `cut` lists the minimum-cut bottleneck `items`, `itemIds`, `totalCapLimited`, `pairCapLimited`, `demand`, and `capacity`.

### `draw(input, { seed }?)`
Executes a deterministic draw and returns a JSON-serializable `DrawReceipt`:
- `schema`: `"capflow-draw-receipt-v1"`
- `algorithm`: `"cap-flow-v1"` (default), `"simple"`, `"sequential"`, or `"max-flow-repeat"`
- `seed`: caller-supplied seed or 128-bit CSPRNG seed from `cryptoSeed()`
- `inputHash`: lowercase hex SHA-256 over canonical input + seed
- `resultHash`: lowercase hex SHA-256 over canonical draw records
- `records`: per-slot assignment records including `winner`, `weight`, `candidateCount`, `totalWeight`, `random`, and `reason`

### `verify(receipt)`
Independently verifies a `DrawReceipt`:
- Pure draws (`receipt.adjustment === undefined`): replays from `(receipt.input, receipt.seed)` and verifies `inputHash`, `resultHash`, and exact `records` equality (`seedReplay: true, edited: false`).
- Operator-adjusted draws (`receipt.adjustment !== undefined`): verifies `inputHash`, rule compliance via `validateAllocation()`, and `resultHash` (`seedReplay: false, edited: true`).

### `adjustResult(receipt, nextWinners, { finalizedAt }?)`
Replaces one or more winners in an existing receipt (for example after a participant cancels) while enforcing every constraint of the original draw (roster membership, item eligibility, per-item quantity, `maxWins`, `maxWinsPerItem`, immutable slot layout).

### `validateAllocation(input, records, baseRecords?)`
Pure rule validator returning `{ ok, errors }`.

### `maskNames(names, { mask }?)` / `maskName(name, { mask }?)` / `maskNameLevels(name, { mask }?)`
Collision-aware Unicode grapheme privacy masking (also importable via `capflow-draw/mask`).

### Cryptographic & Canonical Helpers
`sha256`, `sha256Pure`, `cryptoSeed`, `makeRng`, `stableStringify`, `canonicalizeInput`, `canonicalizeRecords`, `normalizeInput`, `ruleProfile`.

## Limitations and Non-Goals

Please understand the exact mathematical and security boundaries before using `capflow-draw` in production:

- **Not uniform over all feasible matchings:** `cap-flow-v1` performs sequential feasible-candidate weighted sampling. It guarantees deadlock-free complete allocations, respects weights among feasible candidates at each step, and is 100% deterministic and order-independent over participants—but it does **not** sample uniformly over the combinatorial space of all valid complete matchings.
- **Seed commitment is the organizer's responsibility:** Deterministic replay proves that *given* a seed and roster, the output was computed faithfully without post-hoc tampering. To prevent seed grinding ("re-rolling until a preferred winner appears"), organizers should commit to the `seed` (or publish a hash of the seed / derive the seed from a future public beacon) *before* closing entries or revealing the draw.
- **Not a CSPRNG for cryptographic key generation:** `xmur3` + `sfc32` is a fast, deterministic PRNG for reproducible simulation and auditing, not a cryptographic key derivation primitive.
- **In-memory scale:** Edmonds-Karp runs per slot (`O(S · V · E)` worst case). It is fast for typical community events (tens to a few hundred items and participants), and is not intended for million-participant industrial lotteries.

## Intended Audience & Use Cases

- Community group-buy organizers splitting multi-item merchandise sets or preorder bonuses.
- Event, workshop, and club hosts assigning limited seats with preference lists and per-person limits.
- Open-source giveaway and raffle tools that want verifiable receipts and privacy-preserving winner publication without adding heavy dependencies.

## Running Tests & Examples

```bash
npm test
npm run verify:examples
```

## License

[MIT](./LICENSE) © 2026 rodang0819
