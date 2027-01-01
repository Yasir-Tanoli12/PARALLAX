const fs = require("node:fs"),
  assert = require("node:assert/strict"),
  S = require("../dist/stage"),
  V = require("./verify.cjs");
const data = (name) => require("../data/" + name + ".json");
const files = { orbit: "premiere", tide: "encore" };
function trace(score, model, commands, respect) {
  let p = S.initial(score, model),
    rows = [],
    pending;
  for (const c of commands) {
    if (c.action === "queue") pending = c.target;
    if (c.action === "record") {
      const outcome = respect ? c.stall : -1,
        q = S.preview(p, pending, outcome);
      rows.push({
        tick: p.tick + 1,
        target: pending,
        outcome,
        pose: q.cells,
        reason: q.reason,
        guarantee: S.admissible(p, pending),
        visible: q.wall?.visible,
      });
      if (!q.frame) return { rows, completed: false, reason: q.reason };
      p = q.frame;
    }
  }
  return {
    rows,
    completed: S.equal(p.cells, score.home),
    energy: p.energy,
    loss: p.loss,
    fault: p.fault,
  };
}
function comparison(score, model) {
  let p = S.initial(score, model),
    greedyRows = [],
    firstGreedyDifference = null;
  while (p.tick < score.haze.length) {
    const g = S.greedy(p),
      a = S.recommend(p).plan;
    const row = {
      tick: p.tick + 1,
      greedy: g,
      preferred: a?.target,
      greedyAdmissible: g.target ? S.admissible(p, g.target) : false,
    };
    if (!firstGreedyDifference && (!a || !S.equal(g.target, a.target)))
      firstGreedyDifference = row;
    greedyRows.push(row);
    if (!g.target) break;
    const n = S.inspect(p, g.target);
    if (!n) break;
    p = n;
  }
  return {
    greedyRows,
    firstGreedyDifference,
    completed: p.tick === score.haze.length && S.equal(p.cells, score.home),
  };
}
const results = {};
for (const [name, file] of Object.entries(files)) {
  const sc = data(name),
    m = S.model,
    p = S.initial(sc, m),
    certificate = S.certificate(sc, m),
    recorded = trace(sc, m, data(file), true),
    full = trace(sc, m, data(file), false),
    start = S.recommend(p);
  let firstDivergence = null,
    firstReturn = null;
  for (let i = 0; i < Math.min(recorded.rows.length, full.rows.length); i++) {
    const same = S.equal(recorded.rows[i].pose, full.rows[i].pose);
    if (!same && !firstDivergence) firstDivergence = i + 1;
    if (same && firstDivergence && !firstReturn) firstReturn = i + 1;
  }
  let fixed = S.initial(sc, m),
    adaptiveDifference = null;
  for (const r of start.plan.uninterrupted.receipts) {
    const o = r.tick === 1 && r.target[0] !== fixed.cells[0] ? 0 : -1;
    const n = S.inspect(fixed, r.target, o);
    if (!n) {
      adaptiveDifference = {
        tick: r.tick,
        reason: "Fixed target invalid following stall",
      };
      break;
    }
    fixed = n;
    const nextFixed = start.plan.uninterrupted.path[r.tick],
      adaptive = S.recommend(fixed).plan?.target;
    if (nextFixed && adaptive && !S.equal(nextFixed, adaptive)) {
      adaptiveDifference = { tick: r.tick + 1, fixed: nextFixed, adaptive };
      break;
    }
  }
  const certResult = V.verify(sc, m, certificate);
  const alternate = data("visibility-report").models.find(
    (x) => x.kind === "histogram",
  );
  results[name] = {
    score: sc.title,
    placementCounts: sc.cues.map((c) => ({
      tick: c.tick,
      sets: S.placements(sc, c).occupiedCount,
      assignments: S.placements(sc, c).assignmentCount,
    })),
    preferred: start,
    greedy: comparison(sc, m),
    recorded,
    uninterrupted: full,
    firstDivergence,
    firstReturn,
    availableContinuationsEqual: firstReturn ? false : null,
    fixedVersusAdaptive: adaptiveDifference,
    certificateVerification: certResult,
    alternateModel: {
      version: alternate.version,
      plan: S.recommend(S.initial(sc, alternate)).plan,
    },
  };
  fs.mkdirSync("evidence/offline", { recursive: true });
  fs.writeFileSync(
    "evidence/offline/" + name + "-certificate.json",
    JSON.stringify(certificate, null, 2),
  );
  const altered = structuredClone(certificate);
  altered.entries[altered.root].branches.pop();
  try {
    V.verify(sc, m, altered);
    throw Error("Tampered certificate accepted");
  } catch (e) {
    results[name].tamperedCertificate = e.message;
    assert.notEqual(e.message, "Tampered certificate accepted");
  }
}
const twins = data("orbit");
twins.cues[0].tick = 1;
const matinee = S.minimumEdits(twins),
  failed = S.certificate(twins);
results.matinee = {
  staticPlacements: twins.cues.map((c) => ({
    tick: c.tick,
    ...S.placements(twins, c),
  })),
  uninterrupted: S.makeSolver(twins, S.model, false).solve(S.initial(twins)),
  guaranteed: S.recommend(S.initial(twins)),
  concession: matinee,
  failureVerification: V.verify(twins, S.model, failed),
};
fs.writeFileSync(
  "evidence/offline/matinee-score.json",
  JSON.stringify(twins, null, 2),
);
fs.writeFileSync(
  "evidence/offline/matinee-certificate.json",
  JSON.stringify(failed, null, 2),
);
const ferryman = data("tide");
ferryman.cues[0].masks[0] = ferryman.cues[0].masks[0].filter((n) => n !== 1);
const cf = S.certificate(ferryman);
results.ferrymanChallenge = {
  changedScore: ferryman,
  certificateVerification: V.verify(ferryman, S.model, cf),
  originalVerification: results.tide.certificateVerification,
};
fs.writeFileSync(
  "evidence/offline/ferryman-challenge-score.json",
  JSON.stringify(ferryman, null, 2),
);
fs.writeFileSync(
  "evidence/offline/ferryman-challenge-certificate.json",
  JSON.stringify(cf, null, 2),
);
fs.writeFileSync(
  "evidence/offline/policy-comparison.json",
  JSON.stringify(results, null, 2),
);
console.log(
  JSON.stringify(
    {
      orbit: results.orbit.preferred.plan.value,
      tide: results.tide.preferred.plan.value,
      matineeEdits: matinee.edits,
      matineeProof: results.matinee.failureVerification,
      tideChallenge: results.ferrymanChallenge.certificateVerification,
      firstDivergence: results.tide.firstDivergence,
      firstReturn: results.tide.firstReturn,
      greedy: results.orbit.greedy.firstGreedyDifference,
    },
    null,
    2,
  ),
);
