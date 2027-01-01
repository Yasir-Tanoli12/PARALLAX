const fs = require("node:fs"),
  a = require("node:assert/strict"),
  { login, request } = require("./rehearsal.cjs"),
  { opening, decide } = require("../dist/show");
async function main() {
  const [id, file] = process.argv.slice(2),
    original = JSON.parse(fs.readFileSync(file)),
    token = await login("critic"),
    path = "api/show/" + id,
    restored = await request(path + "/events", token);
  a.deepEqual(restored, original);
  let state = opening(
    restored[0].snapshot.scoreData,
    restored[0].snapshot.modelData,
  );
  for (const e of restored) {
    state = decide(state, e.command, e.actor);
    a.deepEqual(state, e.snapshot);
  }
  const live = await request(path, token),
    pending = await request(path + "?at=2", token);
  a.equal(live.phase, state.phase);
  a.equal(live.version, state.version);
  a.deepEqual(live.cells, state.cells);
  a.equal(live.energy, state.energy);
  a.equal(live.loss, state.loss);
  a.equal(pending.phase, "Pending");
  console.log(
    JSON.stringify(
      {
        show: id,
        versions: restored.length,
        state: live.phase,
        pose: live.cells,
        pair: [live.energy, live.loss],
        pending: {
          version: pending.version,
          target: pending.pending,
          wall: pending.wall,
          stallAvailable: !pending.fault,
        },
        identicalJournal: true,
        replayAgrees: true,
      },
      null,
      2,
    ),
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
