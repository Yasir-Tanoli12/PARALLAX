// Real deployment integration checks. Preview must be explicitly labelled and cannot count as deployment.
const a = require("node:assert/strict"),
  fs = require("node:fs"),
  S = require("../dist/stage"),
  base = process.env.BASE_URL || "http://127.0.0.1:8080",
  id = "verify-" + Date.now();
const outcomes = [],
  nodes = new Set();
async function call(path, token, body, expected = 200) {
  const r = await fetch(base + "/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    }),
    data = await r.json();
  const accepted =
    expected === 200
      ? r.status === 200 || r.status === 201
      : r.status === expected;
  a.ok(
    accepted,
    `${path} expected ${expected}, got ${r.status}: ${JSON.stringify(data).slice(0, 300)}`,
  );
  nodes.add(r.headers.get("x-node"));
  outcomes.push({
    path,
    status: r.status,
    node: r.headers.get("x-node"),
    request: r.headers.get("x-request-id"),
  });
  return data;
}
async function login(name) {
  return (
    await call("login", null, {
      name,
      password:
        process.env[name.toUpperCase() + "_PASSWORD"] || name + "-local",
    })
  ).token;
}
async function main() {
  const health = await call("health");
  if (health.storage !== "postgresql" && process.env.ALLOW_PREVIEW !== "1")
    throw Error("Expected real PostgreSQL profile");
  const d = await login("director"),
    o = await login("operator"),
    c = await login("critic"),
    path = "api/show/" + id;
  await call(path, null, undefined, 401);
  await call(path, c, { key: "forbidden", version: 0, action: "open" }, 403);
  await call(
    path,
    d,
    { key: "malformed", version: 0, action: "open", foo: "x" },
    400,
  );
  await call(
    path,
    d,
    { key: "bad-payload", version: 0, action: "open", target: [0, 2] },
    400,
  );
  const zero = await call(path, c);
  a.equal(zero.version, 0);
  const open = { key: "open", version: 0, action: "open" },
    opened = await call(path, d, open);
  a.equal(opened.version, 1);
  const plan = await call(path + "/plan", c),
    target = plan.plan.target;
  const queue = { key: "queue", version: 1, action: "queue", target };
  let p = await call(path, d, queue);
  a.equal(p.phase, "Pending");
  a.equal(p.version, 2);
  const duplicate = await call(path, d, open);
  a.deepEqual(duplicate, opened);
  await call(path, d, { ...queue, target: zero.cells }, 409);
  const pinned = await call(path + "?at=2", c);
  a.deepEqual(pinned, p);
  const record = { key: "record", version: 2, action: "record", stall: -1 };
  const reached = await call(path, o, record);
  a.equal(reached.tick, 1);
  a.equal(reached.version, 3);
  a.deepEqual(await call(path + "?at=2", c), pinned);
  a.equal((await call(path, c)).version, 3);
  await call(path + "?at=9", c, undefined, 400);
  // Concurrent open on previously absent row: one wins; equal stable key replay succeeds.
  const newer = path + "-race",
    bodies = ["race-a", "race-b"].map((key) => ({
      key,
      version: 0,
      action: "open",
    }));
  const rs = await Promise.all(
    bodies.map((body) =>
      fetch(base + "/" + newer, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + d,
        },
        body: JSON.stringify(body),
      }),
    ),
  );
  a.deepEqual(rs.map((r) => r.status).sort(), [201, 409]);
  if (health.storage === "postgresql")
    a.equal(
      new Set(rs.map((r) => r.headers.get("x-node"))).size,
      2,
      "Race must cross replicas",
    );
  const winner = rs.findIndex((r) => r.ok),
    result = await rs[winner].json();
  a.equal(result.version, 1);
  a.equal((await call(newer + "/events", c)).length, 1);
  a.deepEqual(await call(newer, d, bodies[winner]), result);
  const rows = await call(path + "/events", c);
  a.deepEqual(
    rows.map((e) => e.version),
    [1, 2, 3],
  );
  a.ok(rows.every((e) => e.requestId && e.scoreId && e.modelId));
  const records = require("../data/studio.json")
    .filter((r) => r.batch >= 91)
    .slice(0, 10);
  for (const x of records) {
    const y = await call(
      "api/visibility?contrast=" +
        x.contrast +
        "&focus=" +
        x.focus +
        "&haze=" +
        x.haze,
      c,
    );
    a.ok(Math.abs(y.p - S.probability(x)) < 1e-12);
  }
  for (let i = 0; i < 12; i++) {
    a.deepEqual(await call(path + "?at=2", c), pinned);
    a.equal((await call(path, c)).version, 3);
  }
  await call("api/logout", c, {});
  await call(path, c, undefined, 401);
  if (health.storage === "postgresql")
    a.ok(nodes.has("east") && nodes.has("west"), "Both replicas must answer");
  const summary = {
    storage: health.storage,
    release: health.release,
    show: id,
    assertions: "passed",
    requests: outcomes.length,
    replicas: [...nodes],
    concurrentStatuses: rs.map((r) => r.status),
    concurrentReplicas: rs.map((r) => r.headers.get("x-node")),
    concurrentRequestIds: rs.map((r) => r.headers.get("x-request-id")),
    journal: rows,
  };
  fs.mkdirSync("exports", { recursive: true });
  fs.writeFileSync(
    "exports/" + id + "-integration.json",
    JSON.stringify({ summary, outcomes }, null, 2),
  );
  console.log(
    JSON.stringify(
      {
        ...summary,
        journal: rows.map((e) => ({
          version: e.version,
          action: e.command.action,
          requestId: e.requestId,
        })),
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
