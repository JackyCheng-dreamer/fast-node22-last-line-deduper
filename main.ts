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
  // Int32Array avoids unsigned-32 boxing; each slot packs (hashTag | (writePos + 1)),
  // where writePos points to the line's compacted position inside [writePos, bufLen).
  // Empty slots are 0; writePos + 1 is always >= 1 so occupied slots are never 0.
  const startBits = bufLen <= 0x800000 ? 23 : bufLen <= 0x1000000 ? 24 : 26;
  const startMask = (1 << startBits) - 1;
  const tagMask = ~startMask;

  let tSize = 256;
  const tInit = Math.min(1 << 20, Math.max(256, bufLen >> 2));
  while (tSize < tInit) tSize <<= 1;
  let mask = tSize - 1;
  let table = new Int32Array(tSize);
  let tCount = 0;
  let tGrow = (tSize * 5) >>> 3; // 0.625 load factor avoids rehashing up to ~655k unique lines

  // Backward in-place compaction: [writePos, bufLen) holds kept lines densely packed;
  // [0, end] holds unread input. Because writePos >= end + 1 always holds, moving a
  // kept line backward to writePos - lineBytes never overwrites unread input or kept lines.
  let writePos = bufLen;
  let end = bufLen - 1;

  while (end >= 0) {
    // Fused single-pass backward scan and hash for lines shorter than 64 bytes;
    // falls back to SIMD lastIndexOf + 32-bit word hash for longer lines.
    let start = end - 1;
    const stop = end >= 64 ? end - 64 : -1;
    let h = 0x9e3779b1 | 0;
    while (start > stop) {
      const b = buf[start];
      if (b === 10) break;
      h = Math.imul(h ^ b, 0x27d4eb2d);
      start--;
    }

    let longLine = false;
    if (start >= 0 && buf[start] !== 10) {
      start = start > 0 ? buf.lastIndexOf(10, start - 1) : -1;
      longLine = true;
    }
    const lineStart = start + 1;
    const len = end - lineStart;

    if (len <= 2) {
      if (len === 2) {
        const b0 = buf[lineStart];
        const b1 = buf[lineStart + 1];
        const key = (b0 << 8) | b1;
        const wi = key >>> 5;
        const bit = 1 << (key & 31);
        if ((seen2[wi] & bit) === 0) {
          seen2[wi] |= bit;
          writePos -= 3;
          if (writePos !== lineStart) {
            buf[writePos] = b0;
            buf[writePos + 1] = b1;
            buf[writePos + 2] = 10;
          }
        }
      } else {
        const b0 = buf[lineStart];
        const wi = b0 >>> 5;
        const bit = 1 << (b0 & 31);
        if ((seen1[wi] & bit) === 0) {
          seen1[wi] |= bit;
          writePos -= 2;
          if (writePos !== lineStart) {
            buf[writePos] = b0;
            buf[writePos + 1] = 10;
          }
        }
      }
      end = start;
      continue;
    }

    if (longLine) {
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
    } else {
      h ^= len;
    }
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 16;

    const tag = h & tagMask;
    let slot = h & mask;
    let found = false;

    while (true) {
      const entry = table[slot];
      if (entry === 0) break;
      if ((entry & tagMask) === tag) {
        const s2 = (entry & startMask) - 1;
        if (
          s2 + len < bufLen &&
          buf[s2 + len] === 10 &&
          buf[s2] === buf[lineStart] &&
          buf[s2 + len - 1] === buf[end - 1]
        ) {
          let eq = true;
          if (len <= 64) {
            for (let j = len - 2; j >= 1; j--) {
              if (buf[lineStart + j] !== buf[s2 + j]) {
                eq = false;
                break;
              }
            }
          } else if (buf[s2 + (len >>> 1)] !== buf[lineStart + (len >>> 1)]) {
            eq = false;
          } else {
            eq = buf.compare(buf, lineStart, end, s2, s2 + len) === 0;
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
      const lineBytes = len + 1;
      const newWp = writePos - lineBytes;
      if (newWp !== lineStart) {
        if (lineBytes <= 48) {
          for (let p = end, q = writePos - 1; p >= lineStart; ) {
            buf[q--] = buf[p--];
          }
        } else {
          buf.copyWithin(newWp, lineStart, end + 1);
        }
      }
      writePos = newWp;

      if (tCount >= tGrow) {
        const old = table;
        const oldSize = tSize;
        tSize <<= 1;
        mask = tSize - 1;
        tGrow = (tSize * 5) >>> 3;
        table = new Int32Array(tSize);
        for (let t = 0; t < oldSize; t++) {
          const oe = old[t];
          if (oe === 0) continue;
          const os = (oe & startMask) - 1;
          let oend = os;
          while (buf[oend] !== 10) oend++;
          const olen = oend - os;
          let oh;
          if (olen < 64) {
            oh = 0x9e3779b1 | 0;
            for (let oi = oend - 1; oi >= os; oi--) {
              oh = Math.imul(oh ^ buf[oi], 0x27d4eb2d);
            }
            oh ^= olen;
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
          }
          oh ^= oh >>> 15;
          oh = Math.imul(oh, 0x2c1b3c6d);
          oh ^= oh >>> 16;
          let ns = oh & mask;
          while (table[ns] !== 0) ns = (ns + 1) & mask;
          table[ns] = oe;
        }
        slot = h & mask;
        while (table[slot] !== 0) slot = (slot + 1) & mask;
      }
      table[slot] = tag | (writePos + 1);
      tCount++;
    }

    end = start;
  }

  writeFileSync(outPath, writePos === 0 ? buf : buf.subarray(writePos));
}
