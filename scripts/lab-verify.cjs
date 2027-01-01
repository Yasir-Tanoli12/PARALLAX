// Windows/Linux real-only lab verification orchestrator, no extra services installed.
// Existing source and preview tests are not rerun. Run from the extracted project with .env.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const a = require("node:assert/strict");
const root = process.cwd();
const out = path.join(root, "exports");
fs.mkdirSync(out, { recursive: true });
const mode = process.argv[2] || "all";
const sessionFile = path.join(out, "lab-session.json");
const session = fs.existsSync(sessionFile)
  ? JSON.parse(fs.readFileSync(sessionFile))
  : {
      id: String(Date.now()).slice(-10),
      phases: {},
      source: "real Docker Compose only",
    };
const save = () =>
  fs.writeFileSync(sessionFile, JSON.stringify(session, null, 2));
const core = {
  ...process.env,
  COMPOSE_PROJECT_NAME: "parallax-exam",
  IMAGE: "parallax:local",
  RELEASE_ID: process.env.RELEASE_ID || "lab-local",
  SCORE: "orbit",
  EDGE_PORT: "8080",
  PROMETHEUS_PORT: "9090",
  GRAFANA_PORT: "3100",
  BASE_URL: "http://127.0.0.1:8080",
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
function run(label, executable, args, env = core, allowFail = false) {
  console.log("\n--- " + label + " ---");
  const r = spawnSync(executable, args, {
    cwd: root,
    env,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  const output = (r.stdout || "") + (r.stderr || "");
  fs.writeFileSync(path.join(out, session.id + "-" + label + ".txt"), output);
  if (output) console.log(output.slice(-2500));
  if (r.error || r.status !== 0) {
    if (!allowFail)
      throw Error(label + " failed: " + (r.error?.message || r.status));
  }
  return r;
}
const docker = (label, args, env, allowFail) =>
  run(label, "docker", ["compose", ...args], env, allowFail);
const node = (label, args, env, allowFail) =>
  run(label, process.execPath, args, env, allowFail);
const profile = (suffix, offset, extra = {}) => ({
  ...core,
  COMPOSE_PROJECT_NAME: "parallax-" + suffix + "-" + session.id,
  EDGE_PORT: String(8080 + offset),
  PROMETHEUS_PORT: String(9090 + offset),
  GRAFANA_PORT: String(3100 + offset),
  BASE_URL: "http://127.0.0.1:" + (8080 + offset),
  ...extra,
});
const up = (label, env, wait = "180", allowFail = false) =>
  docker(
    label,
    ["up", "--no-build", "-d", "--wait", "--wait-timeout", wait],
    env,
    allowFail,
  );
async function get(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw Error(url + ": HTTP " + r.status);
  return r.json();
}
async function health(env) {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await get(env.BASE_URL + "/health");
      if (r.storage === "postgresql" && r.release === env.RELEASE_ID) return r;
    } catch {}
    await pause(1000);
  }
  throw Error(
    "Expected healthy PostgreSQL release " +
      env.RELEASE_ID +
      " at " +
      env.BASE_URL,
  );
}
function record(name, x) {
  fs.writeFileSync(
    path.join(out, session.id + "-" + name + ".json"),
    JSON.stringify(x, null, 2),
  );
}
async function collectCore() {
  record("health", await health(core));
  docker("compose-status", ["ps", "-a"], core);
  docker("container-node-version", ["exec", "-T", "east", "node", "-v"], core);
  node("real-network", ["scripts/network-verify.cjs"]);
  docker("db-lock-query-plan", [
    "exec",
    "-T",
    "east",
    "node",
    "scripts/db-check.cjs",
  ]);
  docker("migration-upgrade", [
    "exec",
    "-T",
    "east",
    "node",
    "scripts/upgrade-check.cjs",
  ]);
  const browser = [
    process.env.CHROMIUM_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  ].find((x) => x && fs.existsSync(x));
  if (!browser && process.platform === "win32") {
    node("browser-install", [
      "node_modules/@playwright/test/cli.js",
      "install",
      "chromium",
    ]);
  }
  node("real-browser", ["node_modules/@playwright/test/cli.js", "test"], {
    ...core,
    ...(browser ? { CHROMIUM_PATH: browser } : {}),
  });
}
async function rehearsals() {
  const t = "twins-public-" + session.id,
    p = "twins-preferred-" + session.id;
  session.twins = t;
  save();
  if (!fs.existsSync(path.join(out, t + ".json")))
    node("twins-public", ["scripts/field.cjs", "data/premiere.json", t]);
  node("twins-pending-replay", [
    "scripts/replay.cjs",
    "exports/" + t + ".json",
    "2",
  ]);
  node("twins-published-replay", [
    "scripts/replay.cjs",
    "exports/" + t + ".json",
  ]);
  if (!fs.existsSync(path.join(out, p + "-journal.json")))
    node("twins-preferred", ["scripts/preferred.cjs", p, "1", "0"]);
  node("twins-proof", [
    "scripts/verify.cjs",
    "data/orbit.json",
    "data/model.json",
    "exports/" + p + "-certificate.json",
  ]);
  const tide = profile("tide", 2, { SCORE: "tide" });
  const f = "ferryman-encore-" + session.id,
    q = "ferryman-preferred-" + session.id;
  try {
    up("ferryman-compose", tide);
    record("ferryman-health", await health(tide));
    if (!fs.existsSync(path.join(out, f + ".json")))
      node(
        "ferryman-encore",
        ["scripts/field.cjs", "data/encore.json", f],
        tide,
      );
    node(
      "ferryman-replay",
      ["scripts/replay.cjs", "exports/" + f + ".json"],
      tide,
    );
    if (!fs.existsSync(path.join(out, q + "-journal.json")))
      node("ferryman-preferred", ["scripts/preferred.cjs", q, "1", "1"], tide);
    node(
      "ferryman-proof",
      [
        "scripts/verify.cjs",
        "data/tide.json",
        "data/model.json",
        "exports/" + q + "-certificate.json",
      ],
      tide,
    );
  } finally {
    docker("ferryman-down", ["down"], tide);
  }
}
async function operations() {
  const start = Math.floor(Date.now() / 1000);
  const attempt = String(Date.now()).slice(-10);
  const h = "healthy-" + attempt,
    i = "interrupted-" + attempt;
  const healthy = node(
    "healthy-workload",
    ["scripts/load.cjs"],
    { ...core, MODE: "healthy", SEED: "301", RUN_PREFIX: h },
    true,
  );
  const interrupted = node(
    "interrupted-workload",
    ["scripts/load.cjs"],
    { ...core, MODE: "interrupted", SEED: "301", RUN_PREFIX: i },
    true,
  );
  // Always restore replica before other checks.
  docker("ensure-west", ["start", "west"]);
  await health(core);
  node("redis-db-recovery", ["scripts/lab-cache-check.cjs"]);
  try {
    docker("alert-stop-west", ["stop", "west"]);
    let alerts;
    for (let n = 0; n < 25; n++) {
      alerts = await get("http://127.0.0.1:9090/api/v1/alerts");
      if (
        alerts.data.alerts.some(
          (x) => x.labels.alertname === "LostReplica" && x.state === "firing",
        )
      )
        break;
      await pause(2000);
    }
    record("lost-replica-alert", alerts);
    a.ok(
      alerts?.data.alerts.some(
        (x) => x.labels.alertname === "LostReplica" && x.state === "firing",
      ),
      "Expected LostReplica firing",
    );
  } finally {
    docker("alert-start-west", ["start", "west"]);
  }
  let alerts;
  for (let n = 0; n < 25; n++) {
    alerts = await get("http://127.0.0.1:9090/api/v1/alerts");
    if (!alerts.data.alerts.some((x) => x.labels.alertname === "LostReplica"))
      break;
    await pause(2000);
  }
  record("recovered-alert", alerts);
  a.ok(!alerts.data.alerts.some((x) => x.labels.alertname === "LostReplica"));
  const end = Math.floor(Date.now() / 1000);
  const expressions = {
    traffic: "sum by (replica) (rate(parallax_http_requests_total[2m]))",
    p95: "histogram_quantile(0.95,sum by(le)(rate(parallax_http_seconds_bucket[2m])))",
    failures: 'sum(rate(parallax_http_requests_total{status_class="5xx"}[2m]))',
    cache: "sum by(result)(rate(parallax_cache_reads_total[2m]))",
    decisions: "sum(rate(parallax_decisions_total[2m]))",
    availability: 'up{job="parallax"}',
  };
  const series = {};
  for (const [key, query] of Object.entries(expressions)) {
    const u = new URL("http://127.0.0.1:9090/api/v1/query_range");
    u.search = new URLSearchParams({
      query,
      start: String(start),
      end: String(end),
      step: "5",
    });
    series[key] = await get(u);
  }
  record("prometheus-series", { start, end, series });
  docker("replica-logs", [
    "logs",
    "--no-color",
    "east",
    "west",
    "edge",
    "prometheus",
  ]);
  const summary = (prefix, kind) => {
    const f = path.join(out, prefix + "-" + kind + ".json");
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f)).summary : null;
  };
  record("incident-report", {
    healthy: summary(h, "healthy"),
    interrupted: summary(i, "interrupted"),
    healthyExit: healthy.status,
    interruptedExit: interrupted.status,
    actions:
      "Stop west during identical seeded workload; restore west; test actual Redis loss, DB 503, and LostReplica alert/recovery. See metrics window and request IDs in exports.",
    note: "Do not claim SLO or zero errors unless measurements support it.",
  });
  if (healthy.status !== 0 || interrupted.status !== 0)
    throw Error(
      "A workload gate failed; inspect actual exports and retain the failure evidence.",
    );
}
async function restore() {
  if (!session.twins) throw Error("Run rehearsals first.");
  const env = profile("restore-" + String(Date.now()).slice(-5), 3);
  docker("backup", [
    "exec",
    "-T",
    "db",
    "sh",
    "-c",
    "pg_dump -U stage -d stage -Fc -f /tmp/parallax.dump",
  ]);
  docker("copy-backup", [
    "cp",
    "db:/tmp/parallax.dump",
    "exports/parallax.dump",
  ]);
  try {
    docker(
      "restore-db-start",
      ["up", "-d", "--wait", "--wait-timeout", "120", "db"],
      env,
    );
    docker(
      "restore-copy",
      ["cp", "exports/parallax.dump", "db:/tmp/parallax.dump"],
      env,
    );
    docker(
      "restore-create",
      ["exec", "-T", "db", "createdb", "-U", "stage", "stage_restore"],
      env,
    );
    docker(
      "restore-import",
      [
        "exec",
        "-T",
        "db",
        "pg_restore",
        "-U",
        "stage",
        "-d",
        "stage_restore",
        "/tmp/parallax.dump",
      ],
      env,
    );
    const restored = { ...env, DB_NAME: "stage_restore" };
    up("restore-launch", restored);
    node(
      "restore-replay",
      [
        "scripts/restore-verify.cjs",
        session.twins,
        "exports/" + session.twins + ".json",
      ],
      restored,
    );
  } finally {
    docker("restore-down", ["down"], env);
  }
}
async function rollback() {
  const short = { ...core, SESSION_SECONDS: "3" };
  try {
    docker(
      "expiry-recreate",
      [
        "up",
        "-d",
        "--no-build",
        "--no-deps",
        "--force-recreate",
        "--wait",
        "east",
        "west",
      ],
      short,
    );
    await health(short);
    node("expiry", ["scripts/expiry.cjs"], short);
  } finally {
    docker("expiry-normal", [
      "up",
      "-d",
      "--no-build",
      "--no-deps",
      "--force-recreate",
      "--wait",
      "east",
      "west",
    ]);
  }
  const good = profile("rollback-" + String(Date.now()).slice(-5), 4, {
    RELEASE_ID: "rollback-good",
  });
  const bad = {
    ...good,
    IMAGE: "parallax:failure",
    RELEASE_ID: "intentional-failure",
  };
  const show = "rollback-baseline-" + session.id;
  run("failure-image", "docker", [
    "build",
    "-f",
    "ops/Dockerfile.failure",
    "-t",
    "parallax:failure",
    ".",
  ]);
  try {
    up("rollback-good", good);
    record("rollback-good-health", await health(good));
    node(
      "rollback-baseline",
      ["scripts/field.cjs", "data/premiere.json", show],
      good,
    );
    const failed = up("rollback-intentional-failure", bad, "45", true);
    a.notEqual(failed.status, 0, "Failure image must not pass gate");
    up("rollback-restore-good", good);
    record("rollback-recovered-health", await health(good));
    node(
      "rollback-existing-journal",
      ["scripts/restore-verify.cjs", show, "exports/" + show + ".json"],
      good,
    );
  } finally {
    docker("rollback-down", ["down"], good);
  }
}
const phases = { core: collectCore, rehearsals, operations, restore, rollback };
async function main() {
  if (!fs.existsSync(".env"))
    throw Error("Run node scripts/setup.cjs before verification");
  const names = mode === "all" ? Object.keys(phases) : [mode];
  let failed = false;
  for (const name of names) {
    if (!phases[name])
      throw Error(
        "Choose all, core, rehearsals, operations, restore, or rollback",
      );
    if (session.phases[name]?.status === "passed") {
      console.log("Skipping completed phase " + name);
      continue;
    }
    try {
      await health(core);
      await phases[name]();
      session.phases[name] = { status: "passed", at: new Date().toISOString() };
    } catch (e) {
      failed = true;
      session.phases[name] = {
        status: "failed",
        at: new Date().toISOString(),
        message: e.message,
      };
      console.error(e.message);
    }
    save();
  }
  console.log(JSON.stringify(session, null, 2));
  if (failed) process.exitCode = 1;
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
