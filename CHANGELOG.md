# Changelog

All notable changes to `capflow-draw` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-11-30

### Added
- Standalone zero-dependency ESM library extracted and refactored from the Rodang0819 group-buying platform.
- `cap-flow-v1` max-flow constrained draw engine (`draw`, `preflight`, `drawCapFlow`, `preflightCapFlow`) with Edmonds-Karp feasibility checks, residual-graph minimum-cut bottleneck diagnostics, and order-independent participant canonicalization.
- Additional draw modes: `simple`, `sequential`, and `max-flow-repeat`.
- Cryptographic receipt commitments (`SHA-256` via Web Crypto with pure-JS FIPS 180-4 fallback) and deterministic replay verification (`verify`).
- Rule-validated, transparently tagged post-draw operator adjustments (`adjustResult`, `validateAllocation`).
- Collision-aware Unicode grapheme privacy masking (`maskNames`, `maskName`, `maskNameLevels`, `splitGraphemes`) via `Intl.Segmenter`.
- Zero-dependency CLI (`capflow-draw preflight | draw | verify | mask`).
- Complete TypeScript declarations (`types/index.d.ts`), automated tests (`node:test`), runnable examples, and GitHub Actions CI across Node 20, 22, and 24.
