import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/capflow-draw.js", import.meta.url));

function runCli(args) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
    return { status: 0, stdout };
  } catch (err) {
    return { status: err.status, stdout: err.stdout || "", stderr: err.stderr || "" };
  }
}

test("CLI preflight, draw, verify, tamper-verify, and mask work end-to-end", () => {
  const dir = mkdtempSync(join(tmpdir(), "capflow-cli-"));
  try {
    const inputPath = join(dir, "input.json");
    const receiptPath = join(dir, "receipt.json");
    const tamperedPath = join(dir, "tampered.json");
    const infeasiblePath = join(dir, "infeasible.json");
    const namesPath = join(dir, "names.json");

    writeFileSync(
      inputPath,
      JSON.stringify({
        items: [
          { id: "A", name: "Item A", qty: 1 },
          { id: "B", name: "Item B", qty: 1 },
        ],
        participants: [
          { name: "Alice", itemIds: ["A", "B"], weight: 3 },
          { name: "Bob", itemIds: ["A"], weight: 1 },
        ],
        options: { algorithm: "cap-flow-v1", maxWins: 1, maxWinsPerItem: 1, weightMode: "tickets" },
      })
    );

    const pre = runCli(["preflight", inputPath]);
    assert.equal(pre.status, 0);
    assert.equal(JSON.parse(pre.stdout).feasible, true);

    const drawn = runCli(["draw", inputPath, "--seed", "cli-test-seed"]);
    assert.equal(drawn.status, 0);
    const receipt = JSON.parse(drawn.stdout);
    assert.equal(receipt.records[0].winner, "Bob");
    assert.equal(receipt.records[1].winner, "Alice");
    writeFileSync(receiptPath, drawn.stdout);

    const verified = runCli(["verify", receiptPath]);
    assert.equal(verified.status, 0);
    assert.equal(JSON.parse(verified.stdout).ok, true);

    const tampered = structuredClone(receipt);
    tampered.records[0].winner = "Alice";
    writeFileSync(tamperedPath, JSON.stringify(tampered));
    const badVerify = runCli(["verify", tamperedPath]);
    assert.equal(badVerify.status, 2);
    assert.equal(JSON.parse(badVerify.stdout).ok, false);

    writeFileSync(
      infeasiblePath,
      JSON.stringify({
        items: [{ id: "A", name: "Rare", qty: 3 }],
        participants: [{ name: "Alice", itemIds: ["A"] }],
        options: { algorithm: "cap-flow-v1", maxWins: 1, maxWinsPerItem: 1 },
      })
    );
    const badPre = runCli(["preflight", infeasiblePath]);
    assert.equal(badPre.status, 2);
    assert.equal(JSON.parse(badPre.stdout).feasible, false);

    writeFileSync(namesPath, JSON.stringify(["Alice", "Alex", "Bob"]));
    const masked = runCli(["mask", namesPath]);
    assert.equal(masked.status, 0);
    assert.deepEqual(JSON.parse(masked.stdout), ["Al***e", "Al***x", "B***"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
