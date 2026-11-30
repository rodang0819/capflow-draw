/**
 * Collision-aware Unicode grapheme privacy masking for public winner lists.
 *
 * Properties:
 * 1. Fixed mask token ("***" by default) hides the true length of handles/names.
 * 2. Splits by Unicode grapheme clusters (`Intl.Segmenter`) so multi-codepoint
 *    characters (Hangul, accented Latin, ZWJ emoji like 🐈‍⬛) are never torn in half.
 * 3. Starts with minimal exposure (first grapheme + "***").
 * 4. Reveals additional characters ONLY for names whose current masks collide
 *    (case-insensitively) within the same list.
 * 5. Never exposes a complete name, even if two short names remain indistinguishable.
 */

const segmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("und", { granularity: "grapheme" })
    : null;

/**
 * Split a string into user-perceived Unicode grapheme clusters.
 * @param {string} value
 * @returns {string[]}
 */
export function splitGraphemes(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return [];
  if (segmenter) {
    return Array.from(segmenter.segment(trimmed), (part) => part.segment);
  }
  return Array.from(trimmed);
}

/**
 * Compute progressive masking levels for a single name.
 * Every level strictly hides at least one grapheme cluster.
 * @param {string} value
 * @param {{ mask?: string }} [opts]
 * @returns {string[]}
 */
export function maskNameLevels(value, opts = {}) {
  const mask = typeof opts.mask === "string" ? opts.mask : "***";
  const chars = splitGraphemes(value);
  if (chars.length <= 1) return [mask];
  const levels = [
    `${chars[0]}${mask}`,
    `${chars[0]}${chars[1]}${mask}`,
    `${chars[0]}${chars[1]}${mask}${chars[chars.length - 1]}`,
    `${chars[0]}${chars[1]}${mask}${chars[chars.length - 2]}${chars[chars.length - 1]}`,
  ];
  return levels.slice(0, Math.min(4, chars.length - 1));
}

/**
 * Return the minimal (level-0) privacy mask for a single name.
 * @param {string} value
 * @param {{ mask?: string }} [opts]
 * @returns {string}
 */
export function maskName(value, opts = {}) {
  return maskNameLevels(value, opts)[0];
}

/**
 * Mask a list of names together, revealing extra characters only for colliding masks.
 * @param {string[]} names
 * @param {{ mask?: string }} [opts]
 * @returns {string[]}
 */
export function maskNames(names, opts = {}) {
  if (!Array.isArray(names)) {
    throw new TypeError("names must be an array of strings.");
  }
  const normalized = names.map((name) => String(name ?? "").trim().toLowerCase());
  const options = names.map((name) => maskNameLevels(name, opts));
  const levels = names.map(() => 0);

  for (let changed = true; changed; ) {
    changed = false;
    const groups = new Map();
    for (let i = 0; i < names.length; i++) {
      const key = options[i][levels[i]].toLowerCase();
      const bucket = groups.get(key);
      if (bucket) bucket.push(i);
      else groups.set(key, [i]);
    }
    for (const group of groups.values()) {
      if (group.length > 1) {
        // Only escalate when two or more DISTINCT names collide under the same mask.
        const distinct = new Set(group.map((idx) => normalized[idx]));
        if (distinct.size <= 1) continue;
        for (const idx of group) {
          if (levels[idx] < options[idx].length - 1) {
            levels[idx]++;
            changed = true;
          }
        }
      }
    }
  }

  return names.map((_, idx) => options[idx][levels[idx]]);
}
