// A fast drop-in for makefun-diff 1.0.0: run({ old, new }) returns make.fun's own patch of the two texts,
// byte for byte what makefun-diff 1.0.0 returns, but computed with a typed-array Myers search instead of
// jsdiff's linked path objects.
//
// The rule, as the competition states it: a text is cut into lines after every "\n" (a "\r" is part of its
// line; a last line with no "\n" is a line too) and two lines are equal only as the same code units. The
// common prefix is kept, then the common suffix of what is left. Between them Myers's greedy search runs
// from the first lines: on each diagonal the furthest point a path of d edits reaches, the deletion winning
// when deletion and insertion reach the same point, never past either text's end, no edge diagonal pruned,
// every run of equal lines followed as far as it goes; the first path to reach both ends is the script.
// The patch is "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then each hunk "@ os ol ns nl"
// with "=", "-" and "+" lines, deletions before insertions in each change run, up to 3 kept lines before
// and after a run, runs at most 6 kept lines apart sharing a hunk, a line with no trailing newline written
// with one and followed by "%", identical texts the first line alone.
//
// Speed comes from three choices, none of which changes the script:
//   - lines are interned to small integer ids once (a Map from the line string), so the hot search compares
//     ints, never strings;
//   - the search keeps one Int32Array per edit count d (reused across the cases of one run), holding the
//     furthest old-line index per diagonal, and replays the same tie-break the reference states;
//   - the script is recovered by walking those arrays back, recomputing each step's choice, instead of
//     carrying a linked history on every candidate path.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** Internal run kinds: kept, deleted, inserted. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Stored in a trace row where a diagonal holds no path. No real position is -2: positions are last
 *  consumed line indexes, -1 for none. */
const NONE = -2;

/** One trace row per edit count, reused across the cases of one process run: row d holds, at index k + d,
 *  the furthest old-line index the search reached on diagonal k with d edits. Every entry of a row is
 *  written on every use, so reuse never leaks a previous case's values. */
const traceRows = [];

/** The trace row for edit count d, allocating (or growing) it to its 2d + 1 diagonals. */
function rowFor(d) {
  let row = traceRows[d];
  if (row === undefined || row.length !== 2 * d + 1) {
    row = new Int32Array(2 * d + 1);
    traceRows[d] = row;
  }
  return row;
}

/** Cut a text into lines (each with its "\n", the last one without when the text does not end in one) and
 *  intern every line to a small integer id, shared between the two texts so equal lines share an id. */
function tokenize(text, intern, lines) {
  const ids = [];
  let start = 0;
  const len = text.length;
  while (start < len) {
    const nl = text.indexOf('\n', start);
    let line;
    if (nl === -1) {
      line = text.slice(start);
      start = len;
    } else {
      line = text.slice(start, nl + 1);
      start = nl + 1;
    }
    let id = intern.get(line);
    if (id === undefined) {
      id = lines.length;
      intern.set(line, id);
      lines.push(line);
    }
    ids.push(id);
  }
  return Int32Array.from(ids);
}

/** The runs of the edit script of a into b, two id arrays with no common prefix left: [{ kind, count }]. */
function myers(a, b, n, m) {
  if (n === 0 && m === 0) return [];
  // d = 0: the snake from before both texts' first lines.
  let row = rowFor(0);
  let x = -1;
  let y = -1;
  while (x + 1 < n && y + 1 < m && a[x + 1] === b[y + 1]) {
    x++;
    y++;
  }
  row[0] = x;
  if (x === n - 1 && y === m - 1) return [{ kind: KEEP, count: n }];
  let D = 0;
  let kf = 0;
  let found = false;
  for (let d = 1; d <= n + m && !found; d++) {
    const prev = rowFor(d - 1);
    row = rowFor(d);
    const top = 2 * d;
    // k = -d: only the insertion from diagonal k + 1 can reach here.
    let pd = prev[0];
    if (pd === NONE || pd + d >= m) {
      row[0] = NONE;
    } else {
      let xx = pd;
      let yy = pd + d;
      while (xx + 1 < n && yy + 1 < m && a[xx + 1] === b[yy + 1]) {
        xx++;
        yy++;
      }
      row[0] = xx;
      if (xx === n - 1 && yy === m - 1) {
        D = d;
        kf = -d;
        found = true;
        break;
      }
    }
    // Interior diagonals: pd carries prev[ki - 2] from the last step, so each row entry is read once.
    for (let ki = 2; ki <= top - 2; ki += 2) {
      const k = ki - d;
      const pi = prev[ki];
      // The candidate further into the old text, the deletion when both reach one point.
      const byDel = pd !== NONE && pd + 1 < n ? pd + 1 : -2;
      const byIns = pi !== NONE && pi - k < m ? pi : -2;
      pd = pi;
      if (byDel === -2 && byIns === -2) {
        row[ki] = NONE;
        continue;
      }
      let xx = byDel >= byIns ? byDel : byIns;
      let yy = xx - k;
      while (xx + 1 < n && yy + 1 < m && a[xx + 1] === b[yy + 1]) {
        xx++;
        yy++;
      }
      row[ki] = xx;
      if (xx === n - 1 && yy === m - 1) {
        D = d;
        kf = k;
        found = true;
        break;
      }
    }
    if (found) break;
    // k = d: only the deletion from diagonal k - 1 can reach here; pd carries prev[top - 2].
    if (pd === NONE || pd + 1 >= n) {
      row[top] = NONE;
    } else {
      let xx = pd + 1;
      let yy = xx - d;
      while (xx + 1 < n && yy + 1 < m && a[xx + 1] === b[yy + 1]) {
        xx++;
        yy++;
      }
      row[top] = xx;
      if (xx === n - 1 && yy === m - 1) {
        D = d;
        kf = d;
        found = true;
      }
    }
  }
  if (!found) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the trace back: at each step recompute the same choice the forward search made, so the script
  // is the one it found. Collected last-first, then reversed with same-kind neighbours merged.
  const rev = [];
  x = rowFor(D)[kf + D];
  let k = kf;
  for (let d = D; d >= 1; d--) {
    const prev = rowFor(d - 1);
    const ki = k + d;
    if (k === -d) {
      const pi = prev[ki];
      const keep = x - pi;
      if (keep > 0) rev.push(KEEP, keep);
      rev.push(INSERT, 1);
      x = pi;
      k = k + 1;
    } else if (k === d) {
      const pd = prev[ki - 2];
      const keep = x - (pd + 1);
      if (keep > 0) rev.push(KEEP, keep);
      rev.push(DELETE, 1);
      x = pd;
      k = k - 1;
    } else {
      const pd = prev[ki - 2];
      const pi = prev[ki];
      const byDel = pd !== NONE && pd + 1 < n ? pd + 1 : -2;
      const byIns = pi !== NONE && pi - k < m ? pi : -2;
      if (byDel >= byIns) {
        const keep = x - byDel;
        if (keep > 0) rev.push(KEEP, keep);
        rev.push(DELETE, 1);
        x = pd;
        k = k - 1;
      } else {
        const keep = x - byIns;
        if (keep > 0) rev.push(KEEP, keep);
        rev.push(INSERT, 1);
        x = pi;
        k = k + 1;
      }
    }
  }
  if (x + 1 > 0) rev.push(KEEP, x + 1);
  const runs = [];
  for (let i = rev.length - 2; i >= 0; i -= 2) {
    const kind = rev[i];
    const count = rev[i + 1];
    const last = runs.length === 0 ? undefined : runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when the line
 *  had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** The patch of the full texts from their id arrays and the runs over them. */
function buildPatch(a, b, lines, n, m, runs) {
  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and
  // new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.length === 0 ? undefined : changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length === 0 ? undefined : hunks[hunks.length - 1];
    const prev = h === undefined ? undefined : h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', lines[a[at]]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', lines[a[c.o + i]]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', lines[b[c.p + i]]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', lines[a[at]]));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input: the patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const intern = new Map();
  const lines = [];
  const a = tokenize(input.old, intern, lines);
  const b = tokenize(input.new, intern, lines);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  if (prefix < n - suffix || prefix < m - suffix) {
    runs.push(...myers(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix), n - suffix - prefix, m - suffix - prefix));
  }
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });
  return buildPatch(a, b, lines, n, m, runs);
}
