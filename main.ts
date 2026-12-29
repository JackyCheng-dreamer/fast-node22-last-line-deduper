const { readdirSync, readFileSync, writeFileSync } = require('node:fs');

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const files = readdirSync(inDir);
let inName = files[0];
if (files.length > 1) {
  for (let i = 0; i < files.length; i++) {
    if (files[i].endsWith('.in')) {
      inName = files[i];
      break;
    }
  }
}
const stem = inName.endsWith('.in') ? inName.slice(0, -3) : inName;
const inPath = inDir + '/' + inName;
const outPath = outDir + '/' + stem + '.out';

const buf = readFileSync(inPath);
const bufLen = buf.length;
// Fast single-line path: only one LF at the very end of the file.
if (bufLen === 0 || buf.indexOf(10) === bufLen - 1) {
  writeFileSync(outPath, buf);
} else {
  // Exact L1-cache bitsets for all 1-byte (256) and 2-byte (65,536) lines.
  const seen1 = new Uint32Array(8);
  const seen2 = new Uint32Array(2048);

  // Unified tagged-start open-addressing hash table for lines of length >= 3.
  // Each slot packs (hashTag | (lineStart + 1)); 0 marks an empty slot.
  const use24 = bufLen <= 0x1000000;
  const startMask = use24 ? 0x00ffffff : 0x03ffffff;
  const tagMask = use24 ? 0xff000000 : 0xfc000000;

  let tSize = 256;
  const tInit = Math.min(1 << 20, Math.max(256, bufLen >> 2));
  while (tSize < tInit) tSize <<= 1;
  let mask = tSize - 1;
  let table = new Uint32Array(tSize);
  let tCount = 0;
  let tGrow = (tSize * 5) >>> 3; // 0.625 load factor avoids rehashing up to ~655k unique lines

  let cap = Math.min(1048576, Math.max(128, bufLen >> 3));
  let keptStart = new Int32Array(cap);
  let keptCount = 0;
  let hadDup = false;

  let end = bufLen - 1;
  while (end >= 0) {
    // Scan backward inline for short lines; switch to SIMD lastIndexOf for long lines.
    let start = end - 1;
    const stop = end - 32;
    while (start >= 0 && start > stop && buf[start] !== 10) {
      start--;
    }
    if (start >= 0 && buf[start] !== 10) {
      start = start > 0 ? buf.lastIndexOf(10, start - 1) : -1;
    }
    const lineStart = start + 1;
    const len = end - lineStart;

    if (len <= 2) {
      if (len === 2) {
        const key = (buf[lineStart] << 8) | buf[lineStart + 1];
        const wi = key >>> 5;
        const bit = 1 << (key & 31);
        if ((seen2[wi] & bit) === 0) {
          seen2[wi] |= bit;
          if (keptCount === cap) {
            cap <<= 1;
            const ns = new Int32Array(cap);
            ns.set(keptStart);
            keptStart = ns;
          }
          keptStart[keptCount++] = lineStart;
        } else {
          hadDup = true;
        }
      } else {
        const b0 = buf[lineStart];
        const wi = b0 >>> 5;
        const bit = 1 << (b0 & 31);
        if ((seen1[wi] & bit) === 0) {
          seen1[wi] |= bit;
          if (keptCount === cap) {
            cap <<= 1;
            const ns = new Int32Array(cap);
            ns.set(keptStart);
            keptStart = ns;
          }
          keptStart[keptCount++] = lineStart;
        } else {
          hadDup = true;
        }
      }
      end = start;
      continue;
    }

    let h;
    if (len <= 8) {
      const a =
        buf[lineStart] |
        (buf[lineStart + 1] << 8) |
        (buf[lineStart + 2] << 16) |
        (len > 3 ? buf[lineStart + 3] << 24 : 0);
      const b =
        len <= 4
          ? 0
          : buf[lineStart + 4] |
            (len > 5 ? buf[lineStart + 5] << 8 : 0) |
            (len > 6 ? buf[lineStart + 6] << 16 : 0) |
            (len > 7 ? buf[lineStart + 7] << 24 : 0);
      h = Math.imul(a ^ 0x9e3779b1, 0x85ebca6b) ^ Math.imul(b ^ len, 0xc2b2ae35);
      h ^= h >>> 15;
    } else {
      h = (0x9e3779b1 ^ len) | 0;
      let i = lineStart;
      while (i + 3 < end) {
        const w = buf[i] | (buf[i + 1] << 8) | (buf[i + 2] << 16) | (buf[i + 3] << 24);
        h = Math.imul(h ^ w, 0x85ebca6b);
        h = (h << 13) | (h >>> 19);
        i += 4;
      }
      while (i < end) {
        h = Math.imul(h ^ buf[i++], 0xc2b2ae35);
      }
      h ^= h >>> 16;
      h = Math.imul(h, 0x7feb352d);
      h ^= h >>> 15;
    }

    const tag = (h & tagMask) >>> 0;
    let slot = h & mask;
    let found = false;

    while (true) {
      const entry = table[slot];
      if (entry === 0) break;
      if (((entry & tagMask) >>> 0) === tag) {
        const s2 = (entry & startMask) - 1;
        if (
          s2 + len < bufLen &&
          buf[s2 + len] === 10 &&
          buf[s2] === buf[lineStart] &&
          buf[s2 + len - 1] === buf[end - 1]
        ) {
          let eq = true;
          if (len <= 32) {
            for (let j = len - 2; j >= 1; j--) {
              if (buf[lineStart + j] !== buf[s2 + j]) {
                eq = false;
                break;
              }
            }
          } else if (buf[s2 + (len >>> 1)] !== buf[lineStart + (len >>> 1)]) {
            eq = false;
          } else {
            eq = buf.compare(buf, s2, s2 + len, lineStart, end) === 0;
          }
          if (eq) {
            found = true;
            break;
          }
        }
      }
      slot = (slot + 1) & mask;
    }

    if (!found) {
      if (tCount >= tGrow) {
        const old = table;
        const oldSize = tSize;
        tSize <<= 1;
        mask = tSize - 1;
        tGrow = (tSize * 5) >>> 3;
        table = new Uint32Array(tSize);
        for (let t = 0; t < oldSize; t++) {
          const oe = old[t];
          if (oe === 0) continue;
          const os = (oe & startMask) - 1;
          let oend = os;
          while (buf[oend] !== 10) oend++;
          const olen = oend - os;
          let oh;
          if (olen <= 8) {
            const a =
              buf[os] |
              (buf[os + 1] << 8) |
              (buf[os + 2] << 16) |
              (olen > 3 ? buf[os + 3] << 24 : 0);
            const b =
              olen <= 4
                ? 0
                : buf[os + 4] |
                  (olen > 5 ? buf[os + 5] << 8 : 0) |
                  (olen > 6 ? buf[os + 6] << 16 : 0) |
                  (olen > 7 ? buf[os + 7] << 24 : 0);
            oh = Math.imul(a ^ 0x9e3779b1, 0x85ebca6b) ^ Math.imul(b ^ olen, 0xc2b2ae35);
            oh ^= oh >>> 15;
          } else {
            oh = (0x9e3779b1 ^ olen) | 0;
            let oi = os;
            while (oi + 3 < oend) {
              const w = buf[oi] | (buf[oi + 1] << 8) | (buf[oi + 2] << 16) | (buf[oi + 3] << 24);
              oh = Math.imul(oh ^ w, 0x85ebca6b);
              oh = (oh << 13) | (oh >>> 19);
              oi += 4;
            }
            while (oi < oend) {
              oh = Math.imul(oh ^ buf[oi++], 0xc2b2ae35);
            }
            oh ^= oh >>> 16;
            oh = Math.imul(oh, 0x7feb352d);
            oh ^= oh >>> 15;
          }
          let ns = oh & mask;
          while (table[ns] !== 0) ns = (ns + 1) & mask;
          table[ns] = oe;
        }
        slot = h & mask;
        while (table[slot] !== 0) slot = (slot + 1) & mask;
      }
      table[slot] = (tag | (lineStart + 1)) >>> 0;
      tCount++;
      if (keptCount === cap) {
        cap <<= 1;
        const ns = new Int32Array(cap);
        ns.set(keptStart);
        keptStart = ns;
      }
      keptStart[keptCount++] = lineStart;
    } else {
      hadDup = true;
    }

    end = start;
  }

  if (!hadDup) {
    writeFileSync(outPath, buf);
  } else {
    // In-place forward compaction: outPos <= s always holds because kept lines
    // are disjoint and written strictly in ascending offset order.
    let outPos = 0;
    for (let k = keptCount - 1; k >= 0; k--) {
      let s = keptStart[k];
      if (s === outPos) {
        while (buf[outPos] !== 10) outPos++;
        outPos++;
      } else {
        let b;
        do {
          b = buf[s++];
          buf[outPos++] = b;
        } while (b !== 10);
      }
    }
    writeFileSync(outPath, buf.subarray(0, outPos));
  }
}
