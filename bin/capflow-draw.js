#!/usr/bin/env node
/**
 * capflow-draw CLI: run feasibility preflight, deterministic draws, receipt verification,
 * and collision-aware name masking from JSON files.
 */

import { readFileSync } from "node:fs";
import { draw, maskNames, preflight, verify } from "../src/index.js";

function usage() {
  return [
    "capflow-draw — verifiable, deadlock-free constrained draw CLI",
    "",
    "Usage:",
    "  capflow-draw preflight <input.json>",
    "  capflow-draw draw <input.json> [--seed <seed>]",
    "  capflow-draw verify <receipt.json>",
    "  capflow-draw mask <names.json>",
    "",
    "Exit codes:",
    "  0  success / feasible / verified",
    "  1  usage or runtime error",
    "  2  infeasible draw (preflight) or failed verification (verify)",
  ].join("\n");
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "-h" || cmd === "--help") {
    console.log(usage());
    process.exit(0);
  }

  const file = args[1];
  if (!file) {
    console.error("Error: missing input file path.\n");
    console.error(usage());
    process.exit(1);
  }

  if (cmd === "preflight") {
    const result = preflight(readJson(file));
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.feasible ? 0 : 2);
  }

  if (cmd === "draw") {
    let seed;
    const seedFlag = args.indexOf("--seed");
    if (seedFlag >= 0) {
      seed = args[seedFlag + 1];
      if (!seed) {
        console.error("Error: --seed requires a value.");
        process.exit(1);
      }
    }
    const receipt = await draw(readJson(file), seed ? { seed } : {});
    console.log(JSON.stringify(receipt, null, 2));
    process.exit(0);
  }

  if (cmd === "verify") {
    const verdict = await verify(readJson(file));
    console.log(JSON.stringify(verdict, null, 2));
    process.exit(verdict.ok ? 0 : 2);
  }

  if (cmd === "mask") {
    const data = readJson(file);
    const names = Array.isArray(data) ? data : data?.names;
    const masked = maskNames(names);
    console.log(JSON.stringify(masked, null, 2));
    process.exit(0);
  }

  console.error(`Unknown command: ${cmd}\n`);
  console.error(usage());
  process.exit(1);
}

main().catch((err) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
