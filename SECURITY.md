# Security Policy

## Scope and Threat Model

`capflow-draw` provides deterministic, tamper-evident draw receipts and privacy-preserving name masking. Security-relevant properties include:

- **Verification soundness:** `verify()` must reject altered inputs, altered seeds, altered winners, violated caps, and stripped `adjustment` metadata.
- **Canonical stability:** Participant ordering or object key ordering must not allow silent hash collisions or ambiguous replays.
- **Input validation:** Malformed options, duplicate identifiers, or conflicting caps must fail closed with explicit errors rather than producing invalid allocations.
- **Privacy masking:** `maskNames()` must never reveal a complete name, split multi-codepoint grapheme clusters, or leak handle lengths through variable-length masking.

### Out of Scope

- **Seed grinding by a malicious organizer** who privately tests many seeds before publishing a receipt. Prevent this at the application/protocol layer by publishing a seed commitment or deriving the seed from an unpredictable public source before entries close.
- **Non-uniformity over all complete matchings:** `cap-flow-v1` is documented as sequential feasible-candidate weighted sampling, not a uniform matching sampler.

## Reporting a Vulnerability

Please report suspected security or verification-bypass issues privately using GitHub Security Advisories on this repository rather than opening a public issue. Include:

1. A minimal reproducible input or receipt JSON.
2. The expected vs. actual verification or masking output.
3. Your Node.js or browser runtime version.

Confirmed reports will be acknowledged and addressed as promptly as possible, with credit given to the reporter unless anonymity is requested.
