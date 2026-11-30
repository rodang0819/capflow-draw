# Contributing to `capflow-draw`

Thank you for your interest in contributing to `capflow-draw`.

## Core Principles

- **Zero runtime dependencies:** The library and CLI must run on Node.js ≥ 18 and modern browsers with no third-party runtime packages.
- **Determinism and backward compatibility:** Changes to `cap-flow-v1`, canonical serialization, or record hashing can break verification of previously issued receipts. Any change that alters draw outputs for identical `(input, seed)` pairs must introduce a new versioned algorithm identifier rather than mutating `cap-flow-v1`.
- **Pure, immutable helpers:** Core functions must never mutate caller inputs, read wall-clock time during `draw()`, or depend on DOM/storage globals.

## Development Workflow

1. Fork the repository and create a topic branch.
2. Run the existing test suite and examples:
   ```bash
   npm test
   npm run verify:examples
   ```
3. Add or update tests in `test/` covering both normal behavior and edge cases (such as infeasibility cuts, tamper vectors, or Unicode grapheme boundaries).
4. Update `types/index.d.ts` and `README.md` if you add or change any public export.
5. Open a pull request with a clear description of the problem, technical rationale, and verification steps.

## Code Style

- Standard ES modules (`.js` / `.mjs`) with JSDoc comments and matching declarations in `types/index.d.ts`.
- Prefer small, pure functions with explicit error messages and zero hidden side effects.
