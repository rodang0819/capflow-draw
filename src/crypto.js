/**
 * Deterministic PRNG, cryptographic seed generation, and SHA-256 hashing.
 * Uses Web Crypto API when available, with a pure-JS FIPS 180-4 fallback so
 * hashes remain identical across Node.js, browsers, and restricted runtimes.
 */

/**
 * 32-bit string hash seed generator (xmur3).
 * @param {string} str
 * @returns {() => number}
 */
export function xmur3(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return function nextSeed() {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

/**
 * Small Fast Counter 32-bit PRNG (sfc32), returning floats in [0, 1).
 * @param {number} a
 * @param {number} b
 * @param {number} c
 * @param {number} d
 * @returns {() => number}
 */
export function sfc32(a, b, c, d) {
  return function nextFloat() {
    a >>>= 0;
    b >>>= 0;
    c >>>= 0;
    d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

/**
 * Build a deterministic PRNG from a seed string.
 * @param {string} seed
 * @returns {() => number}
 */
export function makeRng(seed) {
  const s = xmur3(String(seed));
  return sfc32(s(), s(), s(), s());
}

/**
 * Generate a 128-bit cryptographically random seed formatted as four 8-hex-char groups.
 * Throws if Web Crypto CSPRNG is unavailable rather than falling back to weak entropy.
 * @returns {string}
 */
export function cryptoSeed() {
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === "function") {
    const words = new Uint32Array(4);
    globalThis.crypto.getRandomValues(words);
    return Array.from(words, (n) => n.toString(16).padStart(8, "0")).join("-");
  }
  throw new Error("Cryptographically secure random generator (crypto.getRandomValues) is unavailable.");
}

function utf8Bytes(str) {
  if (typeof TextEncoder !== "undefined") {
    return Array.from(new TextEncoder().encode(str));
  }
  const encoded = encodeURIComponent(str);
  const bytes = [];
  for (let i = 0; i < encoded.length; i++) {
    if (encoded[i] === "%") {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(encoded.charCodeAt(i));
    }
  }
  return bytes;
}

const SHA256_K = [
  1116352408, 1899447441, 3049323471, 3921009573, 961987163, 1508970993, 2453635748, 2870763221,
  3624381080, 310598401, 607225278, 1426881987, 1925078388, 2162078206, 2614888103, 3248222580,
  3835390401, 4022224774, 264347078, 604807628, 770255983, 1249150122, 1555081692, 1996064986,
  2554220882, 2821834349, 2952996808, 3210313671, 3336571891, 3584528711, 113926993, 338241895,
  666307205, 773529912, 1294757372, 1396182291, 1695183700, 1986661051, 2177026350, 2456956037,
  2730485921, 2820302411, 3259730800, 3345764771, 3516065817, 3600352804, 4094571909, 275423344,
  430227734, 506948616, 659060556, 883997877, 958139571, 1322822218, 1537002063, 1747873779,
  1955562222, 2024104815, 2227730452, 2361852424, 2428436474, 2756734187, 3204031479, 3329325298,
];

/**
 * Pure-JS FIPS 180-4 SHA-256 over UTF-8 text, returning lowercase 64-char hex.
 * @param {string} text
 * @returns {string}
 */
export function sha256Pure(text) {
  const bytes = utf8Bytes(String(text));
  const words = [];
  const bitLength = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push(Math.floor(bitLength / 2 ** (i * 8)) & 255);
  for (let i = 0; i < bytes.length; i += 4) {
    words.push((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]);
  }
  let H = [
    1779033703, 3144134277, 1013904242, 2773480762,
    1359893119, 2600822924, 528734635, 1541459225,
  ];
  const rotr = (n, x) => (x >>> n) | (x << (32 - n));
  for (let i = 0; i < words.length; i += 16) {
    const w = words.slice(i, i + 16);
    for (let j = 16; j < 64; j++) {
      const s0 = rotr(7, w[j - 15]) ^ rotr(18, w[j - 15]) ^ (w[j - 15] >>> 3);
      const s1 = rotr(17, w[j - 2]) ^ rotr(19, w[j - 2]) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let j = 0; j < 64; j++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[j] + w[j]) | 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) | 0;
    }
    H = [
      (H[0] + a) | 0, (H[1] + b) | 0, (H[2] + c) | 0, (H[3] + d) | 0,
      (H[4] + e) | 0, (H[5] + f) | 0, (H[6] + g) | 0, (H[7] + h) | 0,
    ];
  }
  return H.map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}

/**
 * Compute lowercase hex SHA-256 of UTF-8 text (Web Crypto with pure-JS fallback).
 * @param {string} text
 * @returns {Promise<string>}
 */
export async function sha256(text) {
  const str = String(text);
  if (globalThis.crypto?.subtle && typeof TextEncoder !== "undefined") {
    const buf = new TextEncoder().encode(str);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return sha256Pure(str);
}
