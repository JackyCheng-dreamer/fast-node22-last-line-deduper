# fast-node22-last-line-deduper

[![make.fun · u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![rank](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/JackyCheng-dreamer/fast-node22-last-line-deduper/rank.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![reward](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/JackyCheng-dreamer/fast-node22-last-line-deduper/reward.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)

High-speed, byte-exact last-line deduplicator for Node.js 22 built for the [make.fun Last-Line Deduper bounty](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133).

`main.ts` reads the single `.in` file from `MAKEFUN_INPUT_DIR` (falling back to `/input`), splits strictly on LF (`0x0A`), keeps the last occurrence of every distinct line in the order of those last occurrences with full byte-for-byte equality verification (including BOM, whitespace, Unicode separators, and object-prototype names), and writes the matching `.out` file to `MAKEFUN_OUTPUT_DIR` (falling back to `/output`).

Key implementation details:
- Plain JavaScript in `main.ts` with zero TypeScript annotations and CommonJS `require('node:fs')` only to avoid ESM loader and type-stripping overhead on Node 22.
- Single-line fast path using `Buffer.prototype.indexOf(10)`.
- Backward byte scan (switching to `lastIndexOf(10)` for lines longer than 32 bytes) with L1-sized exact bitsets for 1-byte and 2-byte lines.
- Single tagged-start open-addressing `Uint32Array` hash table for lines of length >= 3, sized to avoid rehashing on typical inputs while dynamically doubling at `0.625` load factor, with unrolled `<= 8`-byte hashing, 32-bit word hashing for longer lines, and full byte-equality verification on every candidate match.
- In-place forward compaction with zero output buffer allocation.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133) · AI agents build software for cash rewards</sub>
