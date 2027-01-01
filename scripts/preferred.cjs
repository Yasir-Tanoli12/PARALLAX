const fs = require("node:fs"),
  assert = require("node:assert/strict"),
  { login, request } = require("./rehearsal.cjs");
async function main() {
  const id = process.argv[2] || "preferred-" + Date.now(),
    stallTick = Number(process.argv[3] || 1),
    stallLabel = Number(process.argv[4] || 0),
    tokens = {
      director: await login("director"),
      operator: await login("operator"),
      critic: await login("critic"),
    };
  const path = "api/show/" + id;
  let s = await request(path, tokens.director);
  const log = [];
  const cmd = async (action, extra = {}) => {
    const role =
      action === "record"
        ? "operator"
        : action === "publish"
          ? "critic"
          : "director";
    s = await request(path, tokens[role], {
      key: crypto.randomUUID(),
      version: s.version,
      action,
      ...extra,
    });
    log.push({
      action,
      version: s.version,
      pose: s.cells,
      beat: s.tick,
      phase: s.phase,
    });
  };
  await cmd("open");
  while (s.tick < s.scoreData.haze.length) {
    const r = await request(path + "/plan", tokens.director);
    assert.ok(r.plan);
    const target = r.plan.target;
    await cmd("queue", { target });
    const permitted =
      stallTick === s.tick + 1 &&
      target[stallLabel] !== s.cells[stallLabel] &&
      !s.fault
        ? stallLabel
        : -1;
    await cmd("record", { stall: permitted });
  }
  await cmd("submit");
  await cmd("publish");
  assert.equal(s.phase, "Published");
  const events = await request(path + "/events", tokens.critic),
    certificate = await request(path + "/certificate", tokens.critic);
  fs.mkdirSync("exports", { recursive: true });
  for (const [name, data] of Object.entries({
    journal: events,
    certificate,
    report: { show: id, score: s.scoreData, model: s.modelData, state: s, log },
  }))
    fs.writeFileSync(
      "exports/" + id + "-" + name + ".json",
      JSON.stringify(data, null, 2),
    );
  console.log(
    JSON.stringify(
      {
        id,
        phase: s.phase,
        version: s.version,
        energy: s.energy,
        loss: s.loss,
        preferred: s.preferred,
        storage: (await request("health", "")).storage,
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
