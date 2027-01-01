const fs = require("node:fs"),
  { predict, summary, report } = require("./train.cjs");
const model = JSON.parse(fs.readFileSync("data/model.json", "utf8")),
  rows = require("../data/studio.json").filter((r) => r.batch >= 91);
console.log(
  JSON.stringify({ ...report, operational: summary(model, rows) }, null, 2),
);
