import test from "node:test";
import assert from "node:assert/strict";
import { maskName, maskNameLevels, maskNames, splitGraphemes } from "../src/mask.js";

test("no collision: reveals only first grapheme and fixed three-star mask to hide length", () => {
  assert.deepEqual(
    maskNames(["민수", "alice_01", "happy bear", "fox🐈‍⬛"]),
    ["민***", "a***", "h***", "f***"]
  );
});

test("only colliding names progressively reveal extra characters", () => {
  assert.deepEqual(
    maskNames(["siori", "sica_0553", "dana"]),
    ["si***i", "si***3", "d***"]
  );
});

test("same first two graphemes disambiguate via last character, then last two", () => {
  assert.deepEqual(maskNames(["abcdeX", "abcdeY"]), ["ab***X", "ab***Y"]);
  assert.deepEqual(maskNames(["abXYz", "abWYz", "abQz"]), ["ab***Yz", "ab***Yz", "ab***z"]);
});

test("never reveals a full name even when short names remain indistinguishable", () => {
  assert.deepEqual(maskNames(["민수", "민지"]), ["민***", "민***"]);
  assert.deepEqual(maskNames(["A"]), ["***"]);
  assert.deepEqual(maskNames(["바나나", "바나리"]), ["바나***", "바나***"]);
  assert.equal(maskName("A"), "***");
  assert.deepEqual(maskNameLevels("민수"), ["민***"]);
});

test("case-insensitive collision detection", () => {
  assert.deepEqual(maskNames(["Sora", "sumi"]), ["So***", "su***"]);
});

test("ZWJ emoji sequences are treated as a single grapheme cluster and never split", () => {
  assert.deepEqual(splitGraphemes("🦊🐈‍⬛abc"), ["🦊", "🐈‍⬛", "a", "b", "c"]);
  assert.deepEqual(maskNames(["🦊🐈‍⬛abc", "🦊🐈‍⬛abd"]), ["🦊🐈‍⬛***c", "🦊🐈‍⬛***d"]);
});

test("supports custom mask token", () => {
  assert.deepEqual(maskNames(["Alice", "Bob"], { mask: "•••" }), ["A•••", "B•••"]);
});

test("repeated occurrences of the same winner do not trigger false collisions", () => {
  assert.deepEqual(maskNames(["Alice", "Alice", "Bob"]), ["A***", "A***", "B***"]);
  assert.deepEqual(
    maskNames(["alice_01", "alex_99", "alex_99", "alice_01"]),
    ["al***1", "al***9", "al***9", "al***1"]
  );
});
