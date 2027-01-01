const fs = require("node:fs"),
  rows = require("../data/studio.json");
const x = (s) => [1, s.contrast / 100, s.focus / 100, s.haze / 25];
const mean = (a) => (a.length ? a.reduce((n, v) => n + v, 0) / a.length : null);
const bin = (s) =>
  [
    Math.min(4, Math.floor(s.contrast / 20)),
    Math.min(4, Math.floor(s.focus / 20)),
    Math.min(4, Math.floor(s.haze / 5)),
  ].join(":");
function fit(kind, a) {
  const base = mean(a.map((r) => r.visible));
  if (kind === "constant") return { kind, constant: base };
  if (kind === "histogram") {
    const groups = {};
    for (const r of a) (groups[bin(r)] ??= []).push(r.visible);
    return {
      kind,
      table: Object.fromEntries(
        Object.entries(groups).map(([k, v]) => [
          k,
          (v.reduce((n, y) => n + y, 0) + 2 * base) / (v.length + 2),
        ]),
      ),
      fallback: base,
    };
  }
  const w = [0, 0, 0, 0];
  for (let epoch = 0; epoch < 160; epoch++)
    for (const r of a) {
      const delta = r.visible - predict({ w }, r);
      x(r).forEach((v, i) => (w[i] += 0.025 * v * delta));
    }
  return { kind: "logistic", w };
}
function predict(m, r) {
  if (m.kind === "constant") return m.constant;
  if (m.kind === "histogram") return m.table[bin(r)] ?? m.fallback;
  return 1 / (1 + Math.exp(-x(r).reduce((a, v, i) => a + v * m.w[i], 0)));
}
function summary(m, a) {
  const bands = Array.from({ length: 5 }, () => []);
  const errors = a.map((r) => {
    const p = predict(m, r);
    bands[Math.min(4, Math.floor(p * 5))].push({ p, y: r.visible });
    return (p - r.visible) ** 2;
  });
  return {
    n: a.length,
    brier: mean(errors),
    bands: bands.map((b, i) => ({
      lower: i / 5,
      upper: (i + 1) / 5,
      upperInclusive: i === 4,
      n: b.length,
      predicted: mean(b.map((r) => r.p)),
      observed: mean(b.map((r) => r.y)),
      empty: b.length === 0,
    })),
  };
}
const train = rows.filter((r) => r.batch <= 75),
  select = rows.filter((r) => r.batch >= 76 && r.batch <= 90),
  test = rows.filter((r) => r.batch >= 91);
const kinds = ["constant", "logistic", "histogram"];
const selection = kinds
  .map((kind) => ({ kind, ...summary(fit(kind, train), select) }))
  .sort((a, b) => a.brier - b.brier);
const chosen = selection[0].kind,
  models = kinds.map((k) => ({
    ...fit(k, [...train, ...select]),
    version: k + "-v2",
    features: ["contrast/100", "focus/100", "haze/25"],
    trainingRows: train.length + select.length,
  }));
const selected = models.find((m) => m.kind === chosen);
const final = models.map((m) => ({ kind: m.kind, ...summary(m, test) }));
const poor = Array.from({ length: 50 }, (_, i) => i + 91)
  .map((batch) => ({
    batch,
    ...summary(
      selected,
      test.filter((r) => r.batch === batch),
    ),
  }))
  .sort((a, b) => b.brier - a.brier)[0];
const report = {
  version: "visibility-v2",
  split: { fit: train.length, selection: select.length, final: test.length },
  selection,
  chosen,
  final,
  poorSession: poor,
  transforms: {
    logistic:
      "intercept, contrast/100, focus/100, haze/25; deterministic SGD 160 epochs lr 0.025",
    histogram:
      "20-point contrast/focus and 5-point haze bins, shrink 2 pseudo-observations to training prevalence",
  },
  models,
};
if (require.main === module) {
  fs.writeFileSync(
    "data/model.json",
    JSON.stringify(
      {
        ...selected,
        calibrationVersion: report.version,
        brier: final.find((m) => m.kind === chosen).brier,
      },
      null,
      2,
    ) + "\n",
  );
  fs.writeFileSync(
    "data/visibility-report.json",
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report, null, 2));
}
module.exports = { fit, predict, summary, report };
