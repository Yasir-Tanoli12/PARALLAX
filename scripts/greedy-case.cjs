const fs = require("fs"),
  S = require("../dist/stage"),
  data = require("../data/orbit.json"),
  certificate = S.certificate(data, S.model);
const state = "6:3,5,16:1";
let history;
function walk(k, trace) {
  if (k === state) {
    history = trace;
    return true;
  }
  return (
    certificate.entries[k]?.branches.some((b) =>
      walk(b.next, [
        ...trace,
        {
          state: k,
          target: certificate.entries[k].target,
          outcome: b.outcome,
          next: b.next,
        },
      ]),
    ) ?? false
  );
}
walk(certificate.root, []);
let p = S.initial(data);
for (const r of history) p = S.inspect(p, r.target, r.outcome);
const greedy = S.greedy(p),
  preferred = S.recommend(p).plan,
  g = S.inspect(p, greedy.target),
  tail = S.recommend(g).plan;
const report = {
  history,
  state,
  pose: p.cells,
  stallUsed: p.fault,
  greedyTarget: greedy.target,
  greedyDistance: greedy.distance,
  greedyTotal: [
    g.energy - p.energy + tail.value[0],
    g.loss - p.loss + tail.value[1],
  ],
  preferredTarget: preferred.target,
  preferredPair: preferred.value,
};
fs.writeFileSync(
  "evidence/offline/greedy-case.json",
  JSON.stringify(report, null, 2),
);
console.log(report);
