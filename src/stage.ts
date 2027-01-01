import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
export type Cue = { tick: number; masks: number[][] };
export type Score = {
  title: string;
  home: number[];
  blocked: number[];
  seal: number[];
  haze: number[];
  cues: Cue[];
};
export type Model = {
  version: string;
  w?: number[];
  kind?: string;
  constant?: number;
  table?: Record<string, number>;
  fallback?: number;
  [key: string]: unknown;
};
const load = (name: string) =>
  JSON.parse(readFileSync("data/" + name + ".json", "utf8"));
export const score: Score = load(
  process.env.SCORE === "tide" ? "tide" : "orbit",
);
export const model: Model = load("model");
export const digest = (x: unknown) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
export type Position = {
  cells: number[];
  tick: number;
  energy: number;
  loss: number;
  fault: boolean;
  previous?: number[];
  scoreData?: Score;
  modelData?: Model;
};
export type Pair = [number, number];
export const unique = (a: number[]) =>
  Array.from(new Set(a)).sort((a, b) => a - b);
export const equal = (a: number[], b: number[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);
const sameSet = (a: number[], b: number[]) => equal(unique(a), unique(b));
const int = (n: unknown, min: number, max: number) =>
  Number.isInteger(n) && Number(n) >= min && Number(n) <= max;
export const coord = (i: number) => [
  i % 3,
  Math.floor(i / 3) % 3,
  Math.floor(i / 9),
];
const coords = Array.from({ length: 18 }, (_, i) => coord(i));
export const manhattan = (a: number, b: number) =>
  coords[a].reduce((n, v, i) => n + Math.abs(v - coords[b][i]), 0);
const rays = coords.map(([x, y, z]) => [
  x + 3 * z,
  y + 3 * z,
  x + 3 * y,
  x + y + 5 * z,
]);
export function project(a: number[]) {
  return [0, 1, 2, 3].map((k) => unique(a.map((p) => rays[p][k])));
}
export function rayDetails(a: number[]) {
  return Array.from({ length: 4 }, (_, screen) =>
    Array.from({ length: [6, 6, 9, 10][screen] }, (_, pixel) =>
      a.flatMap((cell, i) =>
        rays[cell][screen] === pixel ? [String.fromCharCode(65 + i)] : [],
      ),
    ),
  );
}
export function wall(previous: number[], current: number[], seal: number[]) {
  const prior = project(previous)[3],
    fresh = project(current)[3],
    visible = unique([...prior, ...fresh]);
  return {
    prior,
    fresh,
    visible,
    persistent: prior.filter((p) => !fresh.includes(p)),
    both: prior.filter((p) => fresh.includes(p)),
    newMarks: fresh.filter((p) => !prior.includes(p)),
    breach: seal.every((p) => visible.includes(p)),
    previousRays: rayDetails(previous)[3],
    currentRays: rayDetails(current)[3],
  };
}
export function validateScore(input: unknown): string[] {
  const e: string[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input))
    return ["Score must be an object"];
  const s = input as Score;
  const fields = ["title", "home", "blocked", "seal", "haze", "cues"];
  if (Object.keys(s).some((k) => !fields.includes(k)))
    e.push("Unknown score field");
  if (typeof s.title !== "string" || !s.title.trim() || s.title.length > 120)
    e.push("Invalid title");
  const arr = (
    name: string,
    a: unknown,
    min: number,
    max: number,
    lo: number,
    hi: number,
    distinct = true,
  ) => {
    if (
      !Array.isArray(a) ||
      a.length < min ||
      a.length > max ||
      !a.every((x) => int(x, lo, hi))
    ) {
      e.push("Invalid " + name);
      return false;
    }
    if (distinct && new Set(a).size !== a.length) {
      e.push("Duplicate " + name);
      return false;
    }
    return true;
  };
  const h = arr("home", s.home, 2, 4, 0, 17),
    b = arr("blocked", s.blocked, 0, 4, 0, 17);
  arr("seal", s.seal, 1, 10, 0, 9);
  const hz = arr("haze", s.haze, 4, 8, 0, 25, false);
  if (h && b && s.home.some((x) => s.blocked.includes(x)))
    e.push("Opening on blocked cell");
  if (!Array.isArray(s.cues)) {
    e.push("Invalid cues");
    return e;
  }
  let last = 0;
  for (const c of s.cues) {
    if (
      !c ||
      typeof c !== "object" ||
      Object.keys(c).some((k) => !["tick", "masks"].includes(k)) ||
      !hz ||
      !int(c.tick, 1, s.haze.length) ||
      c.tick <= last
    ) {
      e.push("Invalid or unordered cue beat");
      continue;
    }
    last = c.tick;
    if (!Array.isArray(c.masks) || c.masks.length !== 3) {
      e.push("Cue requires three masks");
      continue;
    }
    c.masks.forEach((m, i) =>
      arr(
        "cue " + c.tick + " screen " + i,
        m,
        0,
        [6, 6, 9][i],
        0,
        [5, 5, 8][i],
      ),
    );
  }
  return e;
}
export function probability(
  s: { contrast: number; focus: number; haze: number },
  m: Model = model,
) {
  if (m.kind === "constant") return Number(m.constant);
  if (m.kind === "histogram") {
    const key = [
      Math.min(4, Math.floor(s.contrast / 20)),
      Math.min(4, Math.floor(s.focus / 20)),
      Math.min(4, Math.floor(s.haze / 5)),
    ].join(":");
    return m.table?.[key] ?? Number(m.fallback);
  }
  const x = [1, s.contrast / 100, s.focus / 100, s.haze / 25];
  if (!m.w || m.w.length !== 4) throw Error("Invalid model weights");
  return 1 / (1 + Math.exp(-x.reduce((a, v, i) => a + v * m.w![i], 0)));
}
const sc = (s: Position) => s.scoreData ?? score,
  mo = (s: Position) => s.modelData ?? model;
export function analyse(s: Position) {
  const data = sc(s),
    masks = project(s.cells),
    cue = data.cues.find((c) => c.tick === s.tick);
  const differences =
    cue?.masks.map((m, i) => ({
      missing: m.filter((p) => !masks[i].includes(p)),
      extra: masks[i].filter((p) => !m.includes(p)),
    })) ?? [];
  const distance = differences.map((x) => x.missing.length + x.extra.length);
  const w = wall(s.previous ?? s.cells, s.cells, data.seal);
  return {
    masks,
    distance,
    differences,
    match: distance.every((n) => !n),
    next: data.cues.find((c) => c.tick > s.tick),
    wall: w,
    rays: rayDetails(s.cells),
  };
}
export function motionError(
  cells: number[],
  target: number[],
  blocked: number[],
): string | null {
  if (
    target.length !== cells.length ||
    !target.every((x) => int(x, 0, 17) && !blocked.includes(x))
  )
    return "Invalid, out-of-stage or blocked destination";
  if (new Set(target).size !== target.length) return "Duplicate destination";
  if (target.filter((x, i) => x !== cells[i]).length > 2)
    return "At most two moving cubes";
  if (target.some((x, i) => x !== cells[i] && manhattan(x, cells[i]) !== 1))
    return "Move must change one coordinate by one";
  for (let i = 0; i < cells.length; i++)
    for (let j = i + 1; j < cells.length; j++) {
      const a = coords[cells[i]],
        b = coords[cells[j]],
        c = coords[target[i]],
        d = coords[target[j]];
      let t: number | undefined,
        possible = true;
      for (let k = 0; k < 3; k++) {
        const start = a[k] - b[k],
          velocity = c[k] - a[k] - d[k] + b[k];
        if (!velocity) {
          if (start !== 0) {
            possible = false;
            break;
          }
        } else {
          const q = -start / velocity;
          if (t !== undefined && q !== t) {
            possible = false;
            break;
          }
          t = q;
        }
      }
      if (possible && (t === undefined || (t >= 0 && t <= 1)))
        return "Simultaneous trajectory collision: " + i + "," + j;
    }
  return null;
}
export function outcomes(s: Position, target: number[]) {
  return [
    -1,
    ...(s.fault ? [] : target.flatMap((x, i) => (x !== s.cells[i] ? [i] : []))),
  ];
}
export function preview(s: Position, target: number[], stall = -1) {
  const data = sc(s);
  const moving = Array.isArray(target)
    ? target.flatMap((x, i) => (x !== s.cells[i] ? [i] : []))
    : [];
  const geometry = Array.isArray(target)
    ? motionError(s.cells, target, data.blocked)
    : "Target must be an array";
  let reason = geometry;
  if (!reason && s.tick >= data.haze.length)
    reason = "Closing beat already reached";
  if (!reason && !outcomes(s, target).includes(stall))
    reason = "Stall is not permitted";
  const cells = Array.isArray(target)
    ? target.map((x, i) => (i === stall ? s.cells[i] : x))
    : [];
  if (!reason) reason = motionError(s.cells, cells, data.blocked);
  const validCells =
    cells.length === s.cells.length && cells.every((x) => int(x, 0, 17));
  if (!validCells)
    return {
      target,
      stall,
      moving,
      cells,
      reason: reason ?? "Invalid pose",
      frame: null,
    };
  const w = wall(s.cells, cells, data.seal),
    masks = project(cells);
  const cue = data.cues.find((c) => c.tick === s.tick + 1);
  const differences =
    cue?.masks.map((m, i) => ({
      missing: m.filter((p) => !masks[i].includes(p)),
      extra: masks[i].filter((p) => !m.includes(p)),
    })) ?? [];
  if (!reason && w.breach) reason = "Fourth-wall seal breached";
  if (!reason && differences.some((d) => d.missing.length || d.extra.length))
    reason = "Audience cue mismatch";
  if (!reason && s.tick + 1 === data.haze.length && !equal(cells, data.home))
    reason = "Labelled closing pose mismatch";
  const energy = moving.reduce(
    (n, i) =>
      n +
      (int(target[i], 0, 17) && Math.abs(target[i] - s.cells[i]) === 9 ? 2 : 1),
    0,
  );
  const features = {
    contrast: 20 * w.fresh.length,
    focus: 100 - 20 * cells.filter((x, i) => x !== s.cells[i]).length,
    haze: data.haze[s.tick] ?? 0,
  };
  const p = probability(features, mo(s)),
    loss = Math.round(1000 * (1 - p));
  const frame: Position = {
    ...s,
    cells,
    previous: [...s.cells],
    tick: s.tick + 1,
    energy: s.energy + energy,
    loss: s.loss + loss,
    fault: s.fault || stall >= 0,
  };
  return {
    target,
    stall,
    moving,
    cells,
    reason,
    frame: reason ? null : frame,
    projections: masks,
    wall: w,
    differences,
    features,
    probability: p,
    immediate: [energy, loss] as Pair,
  };
}
export function inspect(s: Position, target: number[], stall = -1) {
  return preview(s, target, stall).frame;
}
const neighbor = coords.map((_, i) =>
  Array.from({ length: 18 }, (_, j) => j).filter(
    (j) => j === i || manhattan(i, j) === 1,
  ),
);
export function options(s: Position) {
  if (s.tick >= sc(s).haze.length) return [];
  const out: number[][] = [],
    blocked = sc(s).blocked;
  function visit(a: number[], moves: number) {
    const i = a.length;
    if (i === s.cells.length) {
      if (!motionError(s.cells, a, blocked)) out.push(a);
      return;
    }
    for (const x of neighbor[s.cells[i]])
      if (
        !blocked.includes(x) &&
        !a.includes(x) &&
        (moves < 2 || x === s.cells[i])
      )
        visit([...a, x], moves + Number(x !== s.cells[i]));
  }
  visit([], 0);
  return out;
}
export const cmp = (a: Pair, b: Pair) => a[0] - b[0] || a[1] - b[1];
export const add = (a: Pair, b: Pair): Pair => [a[0] + b[0], a[1] + b[1]];
export const stateKey = (s: Position) =>
  s.tick + ":" + s.cells.join(",") + ":" + Number(s.fault);
type Entry = {
  value: Pair;
  target: number[];
  worst: number;
  branches: { outcome: number; next: string; immediate: Pair; value: Pair }[];
  before: number;
  after: number;
};
type Solver = {
  memo: Map<string, Entry | null>;
  solve: (p: Position) => Entry | null;
  counts: (p: Position) => { before: number; after: number };
  failures: Map<string, unknown>;
};
const zero: Entry = {
  value: [0, 0],
  target: [],
  worst: -1,
  branches: [],
  before: 0,
  after: 0,
};
const solverCache = new Map<string, Solver>();
export function makeSolver(
  data: Score,
  m: Model,
  allowStall = true,
  retainFailures = false,
): Solver {
  const memo = new Map<string, Entry | null>(),
    failures = new Map<string, unknown>();
  function solve(input: Position): Entry | null {
    const p = { ...input, scoreData: data, modelData: m, energy: 0, loss: 0 };
    const key = stateKey(p);
    if (memo.has(key)) return memo.get(key)!;
    const remaining = data.haze.length - p.tick;
    const direct = p.cells.map((x, i) => manhattan(x, data.home[i]));
    if (remaining === 0) {
      const q = equal(p.cells, data.home) ? zero : null;
      memo.set(key, q);
      if (!q && retainFailures)
        failures.set(key, { violation: "Closing labels mismatch" });
      return q;
    }
    if (
      !retainFailures &&
      (direct.some((d) => d > remaining) ||
        direct.reduce((a, b) => a + b, 0) > 2 * remaining)
    ) {
      memo.set(key, null);
      return null;
    }
    let best: Entry | null = null,
      after = 0;
    const targets = options(p);
    const rejected: unknown[] = [];
    for (const target of targets) {
      let max: Pair = [-1, -1],
        worst = -1,
        valid = true;
      const branches: Entry["branches"] = [];
      for (const o of allowStall ? outcomes(p, target) : [-1]) {
        const r = preview(p, target, o);
        if (!r.frame) {
          valid = false;
          if (retainFailures)
            rejected.push({ target, outcome: o, violation: r.reason });
          break;
        }
        const tail = solve(r.frame);
        if (!tail) {
          valid = false;
          if (retainFailures)
            rejected.push({ target, outcome: o, next: stateKey(r.frame) });
          break;
        }
        const value = add(r.immediate!, tail.value);
        branches.push({
          outcome: o,
          next: stateKey(r.frame),
          immediate: r.immediate!,
          value,
        });
        if (cmp(value, max) > 0) {
          max = value;
          worst = o;
        }
      }
      if (valid) {
        after++;
        if (!best || cmp(max, best.value) < 0)
          best = {
            value: max,
            target,
            worst,
            branches,
            before: targets.length,
            after: 0,
          };
      }
    }
    if (best) best.after = after;
    else if (retainFailures) failures.set(key, { rejected });
    memo.set(key, best);
    return best;
  }
  return {
    memo,
    solve,
    failures,
    counts(p) {
      const e = solve(p);
      return { before: options(p).length, after: e?.after ?? 0 };
    },
  };
}
export function solverFor(s: Position) {
  const k = digest(sc(s)) + digest(mo(s));
  let sol = solverCache.get(k);
  if (!sol) {
    if (solverCache.size >= 4)
      solverCache.delete(solverCache.keys().next().value!);
    sol = makeSolver(sc(s), mo(s));
    solverCache.set(k, sol);
  }
  return sol;
}
export function admissible(s: Position, target: number[]) {
  if (analyse(s).wall.breach) return false;
  const solver = solverFor(s);
  return outcomes(s, target).every((o) => {
    const next = inspect(s, target, o);
    return !!next && !!solver.solve(next);
  });
}
export function initial(data: Score = score, m: Model = model): Position {
  return {
    cells: [...data.home],
    previous: [...data.home],
    tick: 0,
    energy: 0,
    loss: 0,
    fault: false,
    scoreData: data,
    modelData: m,
  };
}
export function recommend(s: Position) {
  const start = performance.now(),
    sol = solverFor(s),
    result = analyse(s).wall.breach ? null : sol.solve(s);
  if (!result)
    return {
      plan: null,
      states: sol.memo.size,
      elapsedMs: performance.now() - start,
      peakRssBytes: process.resourceUsage().maxRSS * 1024,
      counts: sol.counts(s),
      scoreId: digest(sc(s)),
      modelId: digest(mo(s)),
    };
  function trace(worst: boolean) {
    let p = s,
      entry = sol.solve(p);
    const path: number[][] = [],
      receipts: unknown[] = [];
    while (entry && entry.target.length) {
      const o = worst ? entry.worst : -1;
      path.push(entry.target);
      const n = inspect(p, entry.target, o)!;
      const after = sol.solve(n);
      receipts.push({
        tick: n.tick,
        target: entry.target,
        outcome: o,
        cells: n.cells,
        pair: [n.energy, n.loss],
        next: after?.target,
      });
      p = n;
      entry = after;
    }
    return { path, receipts, pair: [p.energy - s.energy, p.loss - s.loss] };
  }
  return {
    plan: {
      target: result.target,
      value: result.value,
      cost: result.value[0],
      path: trace(false).path,
      branches: result.branches,
      worst: trace(true),
      uninterrupted: trace(false),
    },
    counts: { before: result.before, after: result.after },
    states: sol.memo.size,
    elapsedMs: performance.now() - start,
    peakRssBytes: process.resourceUsage().maxRSS * 1024,
    scoreId: digest(sc(s)),
    modelId: digest(mo(s)),
  };
}
export function certificate(data: Score = score, m: Model = model) {
  const s = initial(data, m),
    sol = makeSolver(data, m, true, true),
    root = stateKey(s),
    valid = !analyse(s).wall.breach && !!sol.solve(s);
  const entries: Record<string, Entry> = {};
  const seen = new Set<string>();
  function visit(key: string) {
    if (seen.has(key)) return;
    seen.add(key);
    const e = sol.memo.get(key);
    if (!e) return;
    entries[key] = e;
    e.branches.forEach((b) => visit(b.next));
  }
  if (valid) visit(root);
  const worstPath: unknown[] = [];
  if (valid) {
    let k = root;
    while (entries[k]?.target.length) {
      const e = entries[k],
        b = e.branches.find((x) => x.outcome === e.worst)!;
      worstPath.push({
        state: k,
        target: e.target,
        outcome: e.worst,
        next: b.next,
        value: e.value,
      });
      k = b.next;
    }
  }
  return {
    schema: 1,
    scoreId: digest(data),
    modelId: digest(m),
    root,
    valid,
    entries,
    worstPath,
    failures: valid ? {} : Object.fromEntries(sol.failures),
    openingViolation: analyse(s).wall.breach ? "Opening seal breach" : null,
    optimalValues: Object.fromEntries(
      Array.from(sol.memo, ([k, v]) => [k, v?.value ?? null]),
    ),
  };
}
export function placements(data: Score, cue: Cue) {
  const sets: number[][] = [],
    assignments: number[][] = [];
  const cells = Array.from({ length: 18 }, (_, i) => i).filter(
    (i) => !data.blocked.includes(i),
  );
  function perms(arr: number[], rest: number[]) {
    if (!rest.length) {
      assignments.push(arr);
      return;
    }
    rest.forEach((v, i) =>
      perms(
        [...arr, v],
        rest.filter((_, j) => j !== i),
      ),
    );
  }
  function visit(a: number[], i: number) {
    if (a.length === data.home.length) {
      if (
        project(a)
          .slice(0, 3)
          .every((p, k) => sameSet(p, cue.masks[k]))
      ) {
        sets.push(a);
        perms([], a);
      }
      return;
    }
    for (let j = i; j < cells.length; j++) visit([...a, cells[j]], j + 1);
  }
  visit([], 0);
  return {
    sets,
    assignments,
    occupiedCount: sets.length,
    assignmentCount: assignments.length,
  };
}
export function greedy(s: Position) {
  const data = sc(s),
    next = data.cues.find((c) => c.tick > s.tick),
    dest = next ? placements(data, next).assignments : [data.home];
  let best: number[] | null = null,
    distance = Infinity;
  for (const t of options(s)) {
    const d = Math.min(
      ...dest.map((a) => a.reduce((n, x, i) => n + manhattan(x, t[i]), 0)),
    );
    if (d < distance) {
      distance = d;
      best = t;
    }
  }
  return { target: best, distance };
}
export type Edit = [number, number, number];
const compareList = (a: Edit[], b: Edit[]) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const d = a[i][0] - b[i][0] || a[i][1] - b[i][1] || a[i][2] - b[i][2];
    if (d) return d;
  }
  return a.length - b.length;
};
export function minimumEdits(data: Score, m: Model = model) {
  const start = performance.now();
  if (analyse(initial(data, m)).wall.breach)
    return { proposal: null, reason: "Opening seal breach cannot be edited" };
  const candidates = data.cues.map((c) => {
    const masks = new Map<string, number[][]>();
    const blocked = data.blocked;
    function collect(a: number[], i: number) {
      if (a.length === data.home.length) {
        const p = project(a).slice(0, 3);
        masks.set(JSON.stringify(p), p);
        return;
      }
      for (let j = i; j < 18; j++)
        if (!blocked.includes(j)) collect([...a, j], j + 1);
    }
    if (c.tick === data.haze.length) {
      const p = project(data.home).slice(0, 3);
      masks.set(JSON.stringify(p), p);
    } else if (c.tick === 1) {
      const p = initial(data, m);
      for (const t of options(p)) {
        const all = outcomes(p, t).map((o) =>
          t.map((v, i) => (o === i ? p.cells[i] : v)),
        );
        if (
          all.some(
            (a) =>
              motionError(p.cells, a, data.blocked) ||
              wall(p.cells, a, data.seal).breach,
          )
        )
          continue;
        const q = project(all[0]).slice(0, 3);
        if (
          all.every((a) =>
            project(a)
              .slice(0, 3)
              .every((z, i) => equal(z, q[i])),
          )
        )
          masks.set(JSON.stringify(q), q);
      }
    } else collect([], 0);
    return [...masks.values()]
      .map((p) => ({
        masks: p,
        edits: p.flatMap((a, i) =>
          unique([...a, ...c.masks[i]])
            .filter((x) => a.includes(x) !== c.masks[i].includes(x))
            .map((x) => [c.tick, i, x] as Edit),
        ),
      }))
      .sort(
        (a, b) =>
          a.edits.length - b.edits.length || compareList(a.edits, b.edits),
      );
  });
  if (candidates.some((x) => !x.length))
    return { proposal: null, reason: "No static cue candidate" };
  type Node = { index: number[]; edits: Edit[] };
  const q: Node[] = [],
    seen = new Set<string>();
  const cmpNode = (a: Node, b: Node) =>
    a.edits.length - b.edits.length || compareList(a.edits, b.edits);
  function push(index: number[]) {
    const key = index.join(",");
    if (seen.has(key)) return;
    seen.add(key);
    const node = {
      index,
      edits: index.flatMap((v, i) => candidates[i][v].edits),
    };
    q.push(node);
    let j = q.length - 1;
    while (j) {
      const p = (j - 1) >> 1;
      if (cmpNode(q[p], q[j]) <= 0) break;
      [q[p], q[j]] = [q[j], q[p]];
      j = p;
    }
  }
  function pop() {
    const r = q[0],
      last = q.pop()!;
    if (q.length) {
      q[0] = last;
      let i = 0;
      for (;;) {
        let j = 2 * i + 1;
        if (j >= q.length) break;
        if (j + 1 < q.length && cmpNode(q[j + 1], q[j]) < 0) j++;
        if (cmpNode(q[i], q[j]) <= 0) break;
        [q[i], q[j]] = [q[j], q[i]];
        i = j;
      }
    }
    return r;
  }
  push(candidates.map(() => 0));
  let tested = 0;
  while (q.length) {
    const n = pop(),
      revision = {
        ...data,
        cues: data.cues.map((c, i) => ({
          ...c,
          masks: candidates[i][n.index[i]].masks,
        })),
      };
    const sol = makeSolver(revision, m);
    tested++;
    const result = sol.solve(initial(revision, m));
    if (result)
      return {
        proposal: revision,
        edits: n.edits,
        guarantee: result.value,
        tested,
        elapsedMs: performance.now() - start,
        parent: digest(data),
      };
    n.index.forEach((v, i) => {
      if (v + 1 < candidates[i].length) {
        const next = [...n.index];
        next[i]++;
        push(next);
      }
    });
  }
  return {
    proposal: null,
    tested,
    reason: "Exhausted all attainable cue masks",
    elapsedMs: performance.now() - start,
  };
}
