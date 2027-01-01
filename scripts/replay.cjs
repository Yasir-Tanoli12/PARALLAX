const assert = require("node:assert/strict"),
  { opening, view, decide } = require("../dist/show");
const events = JSON.parse(require("node:fs").readFileSync(process.argv[2]));
const at = Number(process.argv[3] ?? events.length);
if (!Number.isInteger(at) || at < 0 || at > events.length)
  throw Error("Unknown decision");
let state = opening(events[0]?.snapshot?.scoreData);
if (events[0]?.snapshot?.modelData) {
  state.modelData = events[0].snapshot.modelData;
  state.modelId = events[0].modelId;
}
for (const e of events.slice(0, at)) {
  if (e.version !== state.version + 1)
    throw Error("Unexpected version " + e.version);
  state = decide(state, e.command, e.actor);
  try {
    assert.deepEqual(state, e.snapshot);
  } catch {
    throw Error("Earliest journal divergence at version " + e.version);
  }
}
console.log(JSON.stringify(view(state), null, 2));
