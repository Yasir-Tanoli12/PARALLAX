const { test } = require("node:test"),
  a = require("node:assert/strict"),
  S = require("../dist/stage"),
  { opening, decide } = require("../dist/show"),
  V = require("../scripts/verify.cjs");
const base = {
  title: "Test stage",
  home: [0, 2],
  blocked: [],
  seal: [9],
  haze: [0, 0, 0, 0],
  cues: [],
};
const init = (m = {}) => S.initial({ ...base, ...m }, S.model),
  cmd = (s, action, extra = {}) => ({
    key: "k-" + s.version,
    version: s.version,
    action,
    ...extra,
  });
test("cell numbering x+3y+9z", () => a.deepEqual(S.coord(14), [2, 1, 1]));
test("projection four exact formulas", () =>
  a.deepEqual(S.project([0, 2, 16]), [
    [0, 2, 4],
    [0, 5],
    [0, 2, 7],
    [0, 2, 8],
  ]));
test("occluded cube contributes same ray", () =>
  a.deepEqual(S.rayDetails([0, 3])[0][0], ["A", "B"]));
test("pixel order irrelevant", () => {
  const p = init({ cues: [{ tick: 1, masks: [[2, 0], [0], [2, 0]] }] });
  a.ok(S.inspect(p, p.cells));
});
test("extra dark pixel violates exact cue", () =>
  a.equal(
    S.inspect(init({ cues: [{ tick: 1, masks: [[0], [0], [0, 2]] }] }), [0, 2]),
    null,
  ));
test("duplicate cue pixel invalid", () =>
  a.match(
    S.validateScore({
      ...base,
      cues: [{ tick: 1, masks: [[0, 0], [], []] }],
    }).join(","),
    /Duplicate/,
  ));
test("unattainable but well-formed score allowed", () =>
  a.deepEqual(
    S.validateScore({
      ...base,
      cues: [{ tick: 1, masks: [[0, 1, 2, 3, 4, 5], [], []] }],
    }),
    [],
  ));
test("malformed opening blocked", () =>
  a.match(S.validateScore({ ...base, blocked: [0] }).join(","), /blocked/));
test("duplicate home invalid", () =>
  a.match(S.validateScore({ ...base, home: [0, 0] }).join(","), /Duplicate/));
test("haze range checked", () =>
  a.match(S.validateScore({ ...base, haze: [26, 0, 1, 2] }).join(","), /haze/));
test("reject row wrap 2 to 3", () =>
  a.match(S.motionError([2, 8], [3, 8], []), /coordinate/));
test("deny swap trajectories", () =>
  a.match(S.motionError([0, 1], [1, 0], []), /collision/));
test("allow vacated destination", () =>
  a.equal(S.motionError([0, 1], [1, 2], []), null));
test("stall of vacating cube causes collision", () =>
  a.equal(S.inspect(init({ home: [0, 1] }), [1, 2], 1), null));
test("duplicate requested destination denied even stall resolves", () =>
  a.equal(S.inspect(init(), [1, 1], 0), null));
test("more than two moving cubes", () =>
  a.match(S.motionError([0, 2, 6], [3, 5, 7], []), /two/));
test("vertical move energy two", () =>
  a.equal(S.preview(init(), [9, 2]).immediate[0], 2));
test("stalled motor charged requested cost and beat spent", () => {
  const r = S.inspect(init(), [9, 2], 0);
  a.equal(r.energy, 2);
  a.equal(r.tick, 1);
  a.deepEqual(r.cells, [0, 2]);
});
test("fault flag persists after later full execution", () => {
  const r = S.inspect(init(), [1, 2], 0);
  a.equal(S.inspect(r, [0, 2]).fault, true);
});
test("stationary cube cannot stall", () =>
  a.equal(S.inspect(init(), [0, 2], 0), null));
test("second stall forbidden", () =>
  a.equal(S.inspect({ ...init(), fault: true }, [1, 2], 0), null));
test("wait advances beat", () => a.equal(S.inspect(init(), [0, 2]).tick, 1));
test("caretaker fresh frame no seal but persistent exposure breaches", () => {
  const w = S.wall([0, 2, 16], [3, 2, 16], [0, 1, 2]);
  a.equal(w.breach, true);
  a.deepEqual(w.visible, [0, 1, 2, 8]);
  a.deepEqual(w.persistent, [0]);
});
test("caretaker stall photo no breach", () =>
  a.equal(S.wall([0, 2, 16], [0, 2, 16], [0, 1, 2]).breach, false));
test("wall breach occurs on noncue beat", () =>
  a.equal(
    S.inspect(init({ home: [0, 2, 16], seal: [0, 1, 2] }), [3, 2, 16]),
    null,
  ));
test("closing labels enforced without cue", () =>
  a.equal(S.inspect({ ...init(), tick: 3 }, [1, 2]), null));
test("focus uses actual movement not requested", () =>
  a.equal(S.preview(init(), [1, 2], 0).features.focus, 100));
test("energy primary before loss", () => a.ok(S.cmp([1, 1000], [2, 0]) < 0));
test("static occupied sets distinct from assignments", () => {
  const c = { tick: 1, masks: S.project(base.home).slice(0, 3) };
  const r = S.placements(base, c);
  a.equal(r.assignmentCount, 2 * r.occupiedCount);
});
test("options include wall/cue-losing geometry", () => {
  const p = init({ seal: [0, 1, 2] });
  a.ok(S.options(p).some((t) => S.equal(t, [3, 2])));
  a.equal(S.inspect(p, [3, 2]), null);
});
test("guarantee rejects collision on one permitted stall", () =>
  a.equal(S.admissible(init({ home: [0, 1] }), [1, 2]), false));
test("invalid action payload rejected", () =>
  a.throws(() =>
    decide(
      opening(),
      { action: "open", key: "a", version: 0, target: [0, 2] },
      "director",
    ),
  ));
test("operator may not open", () =>
  a.throws(() => decide(opening(), cmd(opening(), "open"), "operator")));
test("queue reserves but does not advance beat", () => {
  let s = opening();
  s = decide(s, cmd(s, "open"), "director");
  const t = S.recommend(s).plan.target;
  const p = decide(s, cmd(s, "queue", { target: t }), "director");
  a.equal(p.tick, 0);
  a.equal(p.phase, "Pending");
  a.deepEqual(p.pending, t);
});
test("pending target cannot be replaced", () => {
  let s = opening();
  s = decide(s, cmd(s, "open"), "director");
  s = decide(
    s,
    cmd(s, "queue", { target: S.recommend(s).plan.target }),
    "director",
  );
  a.throws(() => decide(s, cmd(s, "queue", { target: s.pending }), "director"));
});
test("stale version rejected", () => {
  const s = decide(opening(), cmd(opening(), "open"), "director");
  a.throws(() =>
    decide(
      s,
      { key: "old", version: 0, action: "queue", target: s.cells },
      "director",
    ),
  );
});
test("independent two-model optimum comparison", () => {
  const r = S.recommend(init()),
    ind = V.independent(base, S.model).root;
  a.deepEqual(r.plan.value, ind.pair);
  a.deepEqual(r.plan.target, ind.target);
});
test("certificate checker rejects absent stall", () => {
  const c = S.certificate();
  c.entries[c.root].branches.pop();
  a.throws(() => V.verify(S.score, S.model, c));
});
test("independent exact optimal certificate", () =>
  a.equal(V.verify(S.score, S.model, S.certificate()).optimal, true));
test("failure proof for impossible closing cue", () => {
  const bad = { ...base, cues: [{ tick: 4, masks: [[], [], []] }] };
  a.equal(V.verify(bad, S.model, S.certificate(bad)).valid, false);
});
test("seeded synthetic score independent cross-check", () => {
  let seed = 301,
    next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % 18;
    };
  for (let i = 0; i < 6; i++) {
    const first = next();
    let second = next();
    while (first === second) second = next();
    const data = {
      ...base,
      home: [first, second],
      seal: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    };
    const p = S.initial(data),
      q = V.independent(data, S.model).root;
    a.deepEqual(S.recommend(p).plan.value, q.pair);
    a.deepEqual(S.recommend(p).plan.target, q.target);
  }
});
