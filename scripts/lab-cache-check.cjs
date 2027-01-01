// Real Docker-only verification; no preview mode. Use an isolated synthetic lab stack.
const a = require("node:assert/strict");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { login } = require("./rehearsal.cjs");
const base = process.env.BASE_URL || "http://127.0.0.1:8080";
const id = "cache-audit-" + Date.now();
const path = "/api/show/" + id;
const evidence = { storage: "postgresql", id, events: [] };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const docker = (...args) =>
  execFileSync("docker", ["compose", ...args], {
    encoding: "utf8",
    timeout: 180000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const redis = (...args) => docker("exec", "-T", "cache", "redis-cli", ...args);
const metric = () =>
  ["east", "west"].flatMap((node) =>
    docker(
      "exec",
      "-T",
      node,
      "node",
      "-e",
      "fetch('http://127.0.0.1:3000/metrics').then(r=>r.text()).then(console.log)",
    )
      .split("\n")
      .filter((line) => line.startsWith("parallax_cache_reads_total"))
      .map((value) => ({ node, value })),
  );
const stats = () =>
  docker(
    "exec",
    "-T",
    "db",
    "psql",
    "-U",
    "stage",
    "-d",
    "stage",
    "-Atc",
    "SELECT json_build_object('transactions',xact_commit+xact_rollback,'tuples_returned',tup_returned,'tuples_fetched',tup_fetched) FROM pg_stat_database WHERE datname=current_database()",
  );
async function call(endpoint, token, body, expected = 200) {
  const start = performance.now();
  const r = await fetch(base + endpoint, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(60000),
  });
  const raw = await r.text();
  a.ok(
    expected === 200 ? r.ok : r.status === expected,
    endpoint + " status " + r.status,
  );
  evidence.events.push({
    endpoint,
    status: r.status,
    node: r.headers.get("x-node"),
    request: r.headers.get("x-request-id"),
    ms: performance.now() - start,
  });
  return JSON.parse(raw);
}
async function ready(check, what) {
  let last;
  for (let i = 0; i < 60; i++) {
    try {
      if (await check()) return;
    } catch (e) {
      last = e;
    }
    await pause(1000);
  }
  throw Error("Timed out waiting for " + what + ": " + (last?.message || ""));
}
async function main() {
  a.equal((await call("/health")).storage, "postgresql");
  const d = await login("director"),
    o = await login("operator"),
    c = await login("critic");
  const open = { key: "open", action: "open", version: 0 };
  const opened = await call(path, d, open);
  const key = (v) => "parallax:v2:show:" + id + ":version:" + v;
  a.equal(redis("EXISTS", key(1)), "0");
  evidence.before = metric();
  evidence.dbBefore = stats();
  a.deepEqual(await call(path, c), opened);
  a.equal(redis("EXISTS", key(1)), "1");
  evidence.cold = metric();
  a.deepEqual(await call(path, c), opened);
  evidence.warm = metric();
  const target = (await call(path + "/plan", c)).plan.target;
  const queued = { key: "queue", action: "queue", version: 1, target };
  const pending = await call(path, d, queued);
  a.equal(redis("EXISTS", key(2)), "0");
  a.deepEqual(await call(path, c), pending);
  a.equal(redis("EXISTS", key(2)), "1");
  const pinnedNodes = new Set();
  for (let i = 0; i < 8; i++) {
    a.deepEqual(await call(path + "?at=1", c), opened);
    pinnedNodes.add(evidence.events.at(-1).node);
  }
  a.ok(pinnedNodes.has("east") && pinnedNodes.has("west"));
  evidence.pinnedNodes = [...pinnedNodes];
  evidence.afterCommit = metric();
  evidence.dbWarm = stats();
  try {
    docker("stop", "cache");
    const recorded = await call(path, o, {
      key: "record",
      action: "record",
      version: 2,
      stall: -1,
    });
    a.equal(recorded.version, 3);
    for (let i = 0; i < 8; i++) a.deepEqual(await call(path, c), recorded);
    evidence.cacheDown = metric();
    evidence.dbCacheDown = stats();
  } finally {
    docker("start", "cache");
  }
  await ready(async () => redis("PING") === "PONG", "Redis");
  await ready(async () => {
    await call(path, c);
    return redis("EXISTS", key(3)) === "1";
  }, "cache reconnect");
  evidence.cacheRecovered = metric();
  const ledger = await call(path + "/events", c);
  // Restart only a replica, retaining its authoritative database.
  docker("restart", "west");
  await ready(async () => {
    await call(path + "?at=2", c);
    return evidence.events.at(-1).node === "west";
  }, "restarted west");
  a.deepEqual(await call(path + "/events", c), ledger);
  a.deepEqual(await call(path + "?at=2", c), pending);
  a.deepEqual(await call(path, d, queued), pending);
  // This is a synthetic lab profile, not the approved examination release.
  try {
    docker("stop", "db");
    await call("/health", null, null, 503);
    await call(path, c, null, 503);
  } finally {
    docker("start", "db");
  }
  await ready(
    async () => (await call("/health")).storage === "postgresql",
    "database",
  );
  a.deepEqual(await call(path + "/events", c), ledger);
  evidence.result =
    "passed: immutable v1/v2/v3 keys, both replicas, cache fallback and recovery, restart, exact pending replay, database outage distinguished";
  console.log(
    JSON.stringify({
      id,
      result: evidence.result,
      pinnedNodes: evidence.pinnedNodes,
    }),
  );
}
main()
  .catch((err) => {
    evidence.error = err.message;
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.mkdirSync("exports", { recursive: true });
    fs.writeFileSync(
      "exports/" + id + ".json",
      JSON.stringify(evidence, null, 2),
    );
  });
