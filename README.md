[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/zhumy0323-hue/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/zhumy0323-hue/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
# Diff two texts faster

A fast drop-in for makefun-diff 1.0.0: given two texts, it returns exactly the patch makefun-diff
returns — same edit script, same hunks, byte for byte — but computes it several times faster.

## What it is

- `solve.js` — the work. `run({ old, new })` returns the `makefun-diff/1` patch string for the two
  texts: lines cut after every `\n`, common prefix then common suffix kept, and between them Myers's
  greedy search with make.fun's tie-break (a deletion wins when deletion and insertion reach the same
  point), followed by the hunk layout (3 kept lines of context, runs at most 6 kept lines apart
  sharing a hunk, `%` after a line with no trailing newline).
- `main.ts` — the program the harness runs. It reads every case from `/input/cases.json`, answers
  each one with `run`, and writes `/output/answers.json`. Outside a container, `MAKEFUN_INPUT_DIR`
  and `MAKEFUN_OUTPUT_DIR` stand in for `/input` and `/output`.

## Why it's fast

The reference keeps a linked path object per candidate and compares line strings. This entry
instead:

- interns every line to a small integer id once, so the hot search compares ints, never strings;
- runs the same greedy search over one `Int32Array` per edit count `d` — the furthest old-line
  index per diagonal — reusing those rows across the cases of one run, with the same tie-break and
  the same snake-following, so the script it finds is the reference's script;
- recovers the script by walking those arrays back and recomputing each step's choice, instead of
  carrying a linked history on every candidate path.

Nothing about the search is approximated: the answers are identical to makefun-diff 1.0.0 on the
practice set, on 40 cases drawn from the competition's own generator, and on 3,200+ fuzzed small
cases (empty texts, missing final newlines, CRLF, repeated lines, swapped and moved blocks).
Measured on this machine, `run()` over the practice set's 4 cases takes about a third of the time
the house baseline's takes (roughly 0.3–0.7 s against 1.3–1.8 s, interleaved in one process).

## How to run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<dir holding cases.json> MAKEFUN_OUTPUT_DIR=out node main.ts
```

That writes `out/answers.json`, a JSON array with one patch string per case, in the cases' order.
It needs Node 22 or later, no dependencies, no network, and is deterministic: two runs on the
same input write the same bytes.
