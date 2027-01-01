// Creates a dedicated test database with the starter schema; never modifies the assessed database.
const { Client } = require("pg"),
  { spawnSync } = require("node:child_process"),
  a = require("node:assert/strict");
async function main() {
  const u = new URL(process.env.DATABASE_URL),
    name = "upgrade_" + Date.now(),
    root = new Client({ connectionString: u.href });
  await root.connect();
  await root.query("CREATE DATABASE " + name);
  await root.end();
  u.pathname = "/" + name;
  const db = new Client({ connectionString: u.href });
  await db.connect();
  const state = {
    phase: "Live",
    version: 1,
    pending: [],
    tick: 0,
    cells: [0, 2, 16],
    energy: 0,
    loss: 0,
    fault: false,
  };
  await db.query(
    "CREATE TABLE show(id varchar PRIMARY KEY,state text NOT NULL)",
  );
  await db.query(
    'CREATE TABLE decision(seq serial PRIMARY KEY,show varchar NOT NULL REFERENCES show(id),version integer NOT NULL,actor varchar NOT NULL,key varchar NOT NULL,command text NOT NULL,snapshot text NOT NULL,"at" varchar NOT NULL,UNIQUE(show,version),UNIQUE(show,key))',
  );
  await db.query("INSERT INTO show VALUES($1,$2)", [
    "legacy",
    JSON.stringify(state),
  ]);
  await db.query(
    'INSERT INTO decision(show,version,actor,key,command,snapshot,"at") VALUES($1,1,$2,$3,$4,$5,$6)',
    [
      "legacy",
      "director",
      "legacy-open",
      JSON.stringify({ key: "legacy-open", version: 0, action: "open" }),
      JSON.stringify(state),
      new Date().toISOString(),
    ],
  );
  const before = await db.query("SELECT state FROM show WHERE id='legacy'");
  const p = spawnSync(process.execPath, ["dist/migrate.js"], {
    env: { ...process.env, DATABASE_URL: u.href },
    encoding: "utf8",
  });
  if (p.status !== 0) throw Error(p.stderr || p.stdout);
  const after = await db.query(
      "SELECT version,state FROM show WHERE id='legacy'",
    ),
    journal = await db.query("SELECT * FROM decision WHERE show='legacy'");
  a.equal(after.rows[0].version, 1);
  a.deepEqual(before.rows[0].state, after.rows[0].state);
  a.equal(journal.rowCount, 1);
  let blocked = false;
  try {
    await db.query("DELETE FROM decision WHERE show='legacy'");
  } catch {
    blocked = true;
  }
  a.ok(blocked);
  console.log(
    JSON.stringify({
      database: name,
      existingShowPreserved: true,
      existingDecisionPreserved: true,
      versionBackfilled: 1,
      appendOnlyTrigger: blocked,
      legacyNote:
        "Preserved historical data is not automatically certified under corrected rules.",
    }),
  );
  await db.end();
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
