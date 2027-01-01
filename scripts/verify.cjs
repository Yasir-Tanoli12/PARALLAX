// Independent checker: no imports from dist/stage or planner. Coordinates, ray sets,
// full/half-time collisions, costs and Bellman values are recomputed from raw inputs.
const fs = require("node:fs"),
  crypto = require("node:crypto");
const hash = (x) =>
  crypto.createHash("sha256").update(JSON.stringify(x)).digest("hex");
const coords = (n) => [n % 3, Math.floor(n / 3) % 3, Math.floor(n / 9)];
const sorted = (a) => [...new Set(a)].sort((a, b) => a - b);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const key = (t, c, f) => t + ":" + c.join(",") + ":" + Number(f);
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1];
function screen(c) {
  const r = [[], [], [], []];
  for (const n of c) {
    const [x, y, z] = coords(n);
    [x + 3 * z, y + 3 * z, x + 3 * y, x + y + 5 * z].forEach((p, i) =>
      r[i].push(p),
    );
  }
  return r.map(sorted);
}
function geo(c, t, blocked) {
  if (
    !Array.isArray(t) ||
    c.length !== t.length ||
    new Set(t).size !== t.length ||
    t.some(
      (n) => !Number.isInteger(n) || n < 0 || n > 17 || blocked.includes(n),
    )
  )
    return false;
  const a = c.map(coords),
    b = t.map(coords),
    moves = b.map((q, i) =>
      q.reduce((n, x, j) => n + Math.abs(x - a[i][j]), 0),
    );
  if (moves.some((n) => n > 1) || moves.filter(Boolean).length > 2)
    return false;
  // With integer orthogonal unit moves, a coincidence can only occur at 0, 1/2 or 1.
  const mid = a.map((p, i) => p.map((x, j) => x + b[i][j]).join(","));
  return new Set(mid).size === mid.length;
}
function phot(m, c, f, h) {
  if (m.kind === "constant") return m.constant;
  if (m.kind === "histogram")
    return (
      m.table[
        [
          Math.min(4, Math.floor(c / 20)),
          Math.min(4, Math.floor(f / 20)),
          Math.min(4, Math.floor(h / 5)),
        ].join(":")
      ] ?? m.fallback
    );
  return (
    1 /
    (1 +
      Math.exp(
        -(m.w[0] + (m.w[1] * c) / 100 + (m.w[2] * f) / 100 + (m.w[3] * h) / 25),
      ))
  );
}
function legal(s, m, t, c, f, target, o) {
  if (!geo(c, target, s.blocked)) return null;
  const moving = target
    .map((x, i) => (x !== c[i] ? i : -1))
    .filter((i) => i >= 0);
  if (o !== -1 && (f || !moving.includes(o))) return null;
  const actual = target.map((x, i) => (i === o ? c[i] : x));
  if (!geo(c, actual, s.blocked)) return null;
  const p = screen(actual),
    prior = screen(c)[3];
  if (s.seal.every((x) => prior.includes(x) || p[3].includes(x))) return null;
  const cue = s.cues.find((e) => e.tick === t + 1);
  if (cue && cue.masks.some((a, i) => !eq(sorted(a), p[i]))) return null;
  if (t + 1 === s.haze.length && !eq(actual, s.home)) return null;
  const energy = moving.reduce(
    (n, i) => n + (coords(c[i])[2] !== coords(target[i])[2] ? 2 : 1),
    0,
  );
  const focus = 100 - 20 * actual.filter((x, i) => x !== c[i]).length;
  return {
    actual,
    fault: f || o >= 0,
    pair: [
      energy,
      Math.floor(
        1000 * (1 - phot(m, p[3].length * 20, focus, s.haze[t])) + 0.5,
      ),
    ],
  };
}
function targets(s, c) {
  let list = [[]];
  for (const n of c) {
    const a = coords(n);
    const choices = Array.from({ length: 18 }, (_, i) => i).filter(
      (i) =>
        !s.blocked.includes(i) &&
        coords(i).reduce((z, v, k) => z + Math.abs(v - a[k]), 0) <= 1,
    );
    list = list.flatMap((p) => choices.map((x) => [...p, x]));
  }
  return list.filter((x) => geo(c, x, s.blocked));
}
const outcomes = (c, target, f) => [
  -1,
  ...(f ? [] : target.flatMap((v, i) => (v !== c[i] ? [i] : []))),
];
function independent(s, m) {
  const memo = new Map();
  function solve(t, c, f) {
    const k = key(t, c, f);
    if (memo.has(k)) return memo.get(k);
    if (t === s.haze.length)
      return eq(c, s.home) ? { pair: [0, 0], target: [] } : null;
    const remain = s.haze.length - t,
      d = c.map((n, i) =>
        coords(n).reduce(
          (sum, x, j) => sum + Math.abs(x - coords(s.home[i])[j]),
          0,
        ),
      );
    if (
      d.some((n) => n > remain) ||
      d.reduce((a, b) => a + b, 0) > 2 * remain
    ) {
      memo.set(k, null);
      return null;
    }
    let winner = null;
    for (const target of targets(s, c)) {
      let worst = [-1, -1],
        ok = true;
      for (const o of outcomes(c, target, f)) {
        const x = legal(s, m, t, c, f, target, o);
        if (!x) {
          ok = false;
          break;
        }
        const r = solve(t + 1, x.actual, x.fault);
        if (!r) {
          ok = false;
          break;
        }
        const v = [x.pair[0] + r.pair[0], x.pair[1] + r.pair[1]];
        if (cmp(v, worst) > 0) worst = v;
      }
      if (ok && (!winner || cmp(worst, winner.pair) < 0))
        winner = { pair: worst, target };
    }
    memo.set(k, winner);
    return winner;
  }
  const breach = s.seal.every((x) => screen(s.home)[3].includes(x));
  return { solve, root: breach ? null : solve(0, s.home, false), memo };
}
function verify(s, m, cert, optimal = true) {
  const fail = (message) => {
    throw Error(message);
  };
  if (cert.scoreId !== hash(s) || cert.modelId !== hash(m))
    fail("Score/model identity mismatch");
  const root = key(0, s.home, false);
  if (cert.root !== root) fail("Wrong opening root");
  const openingBreach = s.seal.every((x) => screen(s.home)[3].includes(x));
  const visiting = new Set(),
    visited = new Set();
  function walk(t, c, f) {
    const k = key(t, c, f);
    if (visiting.has(k)) fail("Cycle " + k);
    if (visited.has(k)) return cert.entries[k].value;
    const e = cert.entries[k];
    if (!e) fail("Missing entry " + k);
    visiting.add(k);
    if (t === s.haze.length) {
      if (
        !eq(c, s.home) ||
        !eq(e.value, [0, 0]) ||
        e.branches.length ||
        e.target.length
      )
        fail("Invalid terminal " + k);
    } else {
      const expected = outcomes(c, e.target, f);
      if (
        !eq(
          e.branches.map((b) => b.outcome),
          expected,
        )
      )
        fail("Missing or duplicate outcome " + k);
      let max = [-1, -1],
        worst = -1;
      for (const b of e.branches) {
        const n = legal(s, m, t, c, f, e.target, b.outcome);
        if (!n) fail("Illegal edge " + k);
        if (
          b.next !== key(t + 1, n.actual, n.fault) ||
          !eq(b.immediate, n.pair)
        )
          fail("Wrong transition " + k);
        const tail = walk(t + 1, n.actual, n.fault),
          v = [n.pair[0] + tail[0], n.pair[1] + tail[1]];
        if (!eq(b.value, v)) fail("Wrong outcome value " + k);
        if (cmp(v, max) > 0) {
          max = v;
          worst = b.outcome;
        }
      }
      if (!eq(e.value, max) || e.worst !== worst)
        fail("Incorrect worst pair " + k);
    }
    visiting.delete(k);
    visited.add(k);
    return e.value;
  }
  function losing(t, c, f) {
    const k = key(t, c, f);
    if (visited.has(k)) return;
    if (visiting.has(k)) fail("Cycle in failure graph " + k);
    const e = cert.failures[k];
    if (!e) fail("Missing losing claim " + k);
    visiting.add(k);
    if (t === s.haze.length) {
      if (eq(c, s.home)) fail("False terminal failure " + k);
    } else {
      const a = targets(s, c);
      if (!Array.isArray(e.rejected) || e.rejected.length !== a.length)
        fail("Unaccounted targets " + k);
      for (let i = 0; i < a.length; i++) {
        const r = e.rejected[i];
        if (!eq(r.target, a[i]) || !outcomes(c, a[i], f).includes(r.outcome))
          fail("Invalid rejection " + k);
        const n = legal(s, m, t, c, f, a[i], r.outcome);
        if (n) {
          if (r.next !== key(t + 1, n.actual, n.fault))
            fail("Missing successor " + k);
          losing(t + 1, n.actual, n.fault);
        } else if (!r.violation) fail("Missing violation " + k);
      }
    }
    visiting.delete(k);
    visited.add(k);
  }
  if (cert.valid) {
    if (openingBreach) fail("Opening breach");
    walk(0, s.home, false);
    const path = [];
    let current = root;
    while (cert.entries[current]?.target.length) {
      const e = cert.entries[current],
        b = e.branches.find((b) => b.outcome === e.worst);
      path.push({
        state: current,
        target: e.target,
        outcome: e.worst,
        next: b.next,
        value: e.value,
      });
      current = b.next;
    }
    if (!eq(path, cert.worstPath)) fail("Incorrect or missing worst path");
    if (visited.size !== Object.keys(cert.entries).length)
      fail("Unreachable policy claims");
  } else if (!openingBreach) losing(0, s.home, false);
  if (optimal) {
    const i = independent(s, m);
    if (Boolean(i.root) !== cert.valid) fail("Feasibility disagrees");
    if (cert.valid) {
      for (const k of visited) {
        const [t, c, f] = k.split(":");
        const r = i.solve(+t, c.split(",").map(Number), f === "1");
        if (
          !r ||
          !eq(r.pair, cert.entries[k].value) ||
          !eq(r.target, cert.entries[k].target)
        )
          fail("Nonoptimal decision " + k);
      }
    }
  }
  return { accepted: true, valid: cert.valid, checked: visited.size, optimal };
}
module.exports = { verify, independent, screen, legal, geo };
if (require.main === module) {
  try {
    const [s, m, c] = process.argv
      .slice(2)
      .map((x) => JSON.parse(fs.readFileSync(x, "utf8")));
    console.log(JSON.stringify(verify(s, m, c), null, 2));
  } catch (e) {
    console.error("REJECTED:", e.message);
    process.exitCode = 1;
  }
}
