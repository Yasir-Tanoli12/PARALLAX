// Seeded identical request mix. Separate unique show prefix for each run.
const fs = require("node:fs"),
  os = require("node:os"),
  { spawn } = require("node:child_process"),
  { login } = require("./rehearsal.cjs");
const base = process.env.BASE_URL || "http://127.0.0.1:3000",
  mode = process.env.MODE || "healthy",
  prefix = process.env.RUN_PREFIX || "load-" + Date.now(),
  seed = Number(process.env.SEED || 301),
  pace = Number(process.env.PACE_MS || 120);
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
let rng = seed,
  issued = 0;
const random = () => {
  rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
  return rng / 2 ** 32;
};
const ops = Array.from({ length: 20 }, (_, client) =>
  Array.from({ length: 50 }, (_, j) => ({
    client,
    j,
    show: prefix + "-" + client + "-" + Math.floor(j / 10),
    kind: j % 10 < 3 ? ["open", "queue", "record"][j % 10] : "read",
    stall: random() < 0.25 ? 0 : -1,
  })),
);
const docker = async (...args) =>
  new Promise((resolve, reject) => {
    let output = "";
    const p = spawn("docker", ["compose", ...args], { shell: false });
    p.stdout.on("data", (v) => (output += v));
    p.stderr.on("data", (v) => (output += v));
    p.on("error", reject);
    p.on("close", (code) => (code ? reject(Error(output)) : resolve(output)));
  });
async function main() {
  const health = await fetch(base + "/health").then((r) => r.json());
  if (health.storage !== "postgresql" && process.env.ALLOW_PREVIEW !== "1")
    throw Error("Requires deployed PostgreSQL, not preview");
  const director = await login("director"),
    operator = await login("operator"),
    critic = await login("critic");
  const headers = (t) => ({
    "Content-Type": "application/json",
    Authorization: "Bearer " + t,
  });
  const score = await fetch(base + "/api/score", {
    headers: headers(critic),
  }).then((r) => r.json());
  const plan = await fetch(base + "/api/show/" + prefix + "-planning/plan", {
    headers: headers(critic),
  }).then((r) => r.json());
  const target = plan.plan.target;
  const warm = await fetch(base + "/api/show/" + prefix + "-warm", {
    method: "POST",
    headers: headers(director),
    body: JSON.stringify({ action: "open", version: 0, key: "warm" }),
  });
  if (!warm.ok) throw Error("Warm open failed");
  for (let i = 0; i < 100; i++)
    await fetch(base + "/api/show/" + prefix + "-warm", {
      headers: headers(critic),
    }).then((r) => r.text());
  const rows = [],
    incidents = [],
    versions = new Map(),
    started = Date.now();
  let outage, restored;
  async function request(op) {
    const started = performance.now(),
      url = base + "/api/show/" + op.show,
      action = op.kind,
      key = prefix + "-" + op.client + "-" + op.j;
    const command =
      action === "read"
        ? null
        : {
            action,
            key,
            version: versions.get(op.show) || 0,
            ...(action === "queue"
              ? { target }
              : action === "record"
                ? { stall: target[0] !== score.home[0] ? op.stall : -1 }
                : {}),
          };
    let row = { ...op, key, command, started: new Date().toISOString() };
    try {
      const r = await fetch(url, {
          method: command ? "POST" : "GET",
          headers: headers(
            action === "record" ? operator : command ? director : critic,
          ),
          body: command ? JSON.stringify(command) : undefined,
          signal: AbortSignal.timeout(10000),
        }),
        body = await r.json();
      row = {
        ...row,
        status: r.status,
        node: r.headers.get("x-node"),
        request: r.headers.get("x-request-id"),
        observedVersion: body.version,
        ms: performance.now() - started,
      };
      if (r.ok && command) versions.set(op.show, body.version);
    } catch (e) {
      row = {
        ...row,
        status: 0,
        error: e.message,
        ms: performance.now() - started,
      };
    }
    rows.push(row);
  }
  await Promise.all(
    ops.map(async (list) => {
      for (const op of list) {
        issued++;
        if (mode === "interrupted" && issued === 201) {
          outage = (async () => {
            incidents.push({
              event: "stop_requested",
              at: new Date().toISOString(),
            });
            await docker("stop", "west");
            incidents.push({
              event: "west_stopped",
              at: new Date().toISOString(),
            });
          })();
          outage.catch(() => {});
        }
        if (mode === "interrupted" && issued === 701) {
          restored = (async () => {
            if (outage) await outage;
            await delay(20000);
            incidents.push({
              event: "restore_requested",
              at: new Date().toISOString(),
            });
            await docker("start", "west");
            await delay(6000);
            incidents.push({
              event: "west_started",
              at: new Date().toISOString(),
            });
          })();
          restored.catch(() => {});
        }
        if (mode === "interrupted" && issued >= 701 && restored) await restored;
        await request(op);
        await delay(pace);
      }
    }),
  );
  if (outage) await outage;
  if (restored) await restored;
  const elapsed = (Date.now() - started) / 1000,
    acceptedKeys = new Set(),
    journals = [];
  for (const id of new Set(rows.map((r) => r.show))) {
    const r = await fetch(base + "/api/show/" + id + "/events", {
      headers: headers(critic),
    });
    if (!r.ok) throw Error("Unable to reconcile " + id);
    const j = await r.json();
    journals.push({ id, versions: j.length });
    j.forEach((e) => acceptedKeys.add(e.key));
  }
  const ack = rows.filter(
      (r) => r.command && r.status >= 200 && r.status < 300,
    ),
    unack = rows.filter(
      (r) => r.command && !(r.status >= 200 && r.status < 300),
    );
  const reconciled = {
    acknowledged: ack.length,
    missingAcknowledged: ack
      .filter((r) => !acceptedKeys.has(r.key))
      .map((r) => r.key),
    acceptedUnacknowledged: unack
      .filter((r) => acceptedKeys.has(r.key))
      .map((r) => r.key),
    notAccepted: unack
      .filter((r) => !acceptedKeys.has(r.key))
      .map((r) => r.key),
    uniqueAccepted: acceptedKeys.size,
  };
  const successful = rows
      .filter((r) => r.status >= 200 && r.status < 300 && r.kind === "read")
      .map((r) => r.ms)
      .sort((a, b) => a - b),
    rank = (p) => successful[Math.ceil(p * successful.length) - 1];
  const counts = rows.reduce(
      (a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a),
      {},
    ),
    replicas = rows.reduce(
      (a, r) => (
        (a[r.node || "unknown"] = (a[r.node || "unknown"] || 0) + 1),
        a
      ),
      {},
    );
  const summary = {
    mode,
    seed,
    prefix,
    storage: health.storage,
    cpu: os.cpus()[0]?.model,
    cores: os.cpus().length,
    memoryBytes: os.totalmem(),
    mix: {
      read: 700,
      decisions: 300,
      clients: 20,
      warmups: 100,
      shows: journals.length,
    },
    durationSeconds: elapsed,
    throughput: rows.length / elapsed,
    p50ms: rank(0.5),
    p95ms: rank(0.95),
    counts,
    replicas,
    unexpectedFailures: rows.filter((r) => r.status < 200 || r.status >= 300)
      .length,
    conflicts: counts[409] || 0,
    reconciled,
    incidents,
  };
  fs.mkdirSync("exports", { recursive: true });
  fs.writeFileSync(
    "exports/" + prefix + "-" + mode + ".json",
    JSON.stringify({ summary, rows, journals }, null, 2),
  );
  console.log(JSON.stringify(summary, null, 2));
  if (
    reconciled.missingAcknowledged.length ||
    (mode === "healthy" &&
      (summary.p95ms >= 500 ||
        summary.unexpectedFailures >= 10 ||
        summary.conflicts > 0))
  )
    process.exitCode = 1;
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
