// Run inside a deployed API via docker compose exec -T east node scripts/db-check.cjs.
const { Client } = require("pg"),
  assert = require("node:assert/strict");
async function run() {
  const a = new Client({ connectionString: process.env.DATABASE_URL }),
    b = new Client({ connectionString: process.env.DATABASE_URL });
  await a.connect();
  await b.connect();
  try {
    await a.query("BEGIN");
    await a.query("SELECT pg_advisory_xact_lock(hashtext('lock-demo'))");
    await b.query("BEGIN");
    await b.query("SET LOCAL lock_timeout='500ms'");
    let blocked = false,
      start = Date.now();
    try {
      await b.query("SELECT pg_advisory_xact_lock(hashtext('lock-demo'))");
    } catch (e) {
      assert.equal(e.code, "55P03");
      blocked = true;
    }
    assert.ok(blocked);
    console.log(
      JSON.stringify({
        sameShowBlocked: true,
        boundedWaitMs: Date.now() - start,
      }),
    );
    await b.query("ROLLBACK");
    await b.query("BEGIN");
    await b.query("SELECT pg_advisory_xact_lock(hashtext('different-show'))");
    await b.query("COMMIT");
    console.log("Unrelated show lock acquired while first held");
    await a.query("COMMIT");
    await b.query(
      "CREATE TEMP TABLE history_samples (LIKE decision INCLUDING ALL)",
    );
    await b.query(
      "INSERT INTO history_samples(seq,show,version,actor,key,command,snapshot,at,request_id,score_id,model_id) SELECT g,'q-'||(g%500),g/500+1,'director','k-'||g,'{}','{}',now()::text,'sample','sample','sample' FROM generate_series(1,100000) g",
    );
    await b.query("ANALYZE history_samples");
    let q = await b.query(
      "EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT snapshot FROM history_samples WHERE show='q-7' AND version=120",
    );
    console.log(
      JSON.stringify(
        { rows: 100000, indexedQuery: q.rows[0]["QUERY PLAN"] },
        null,
        2,
      ),
    );
    await b.query("SET enable_indexscan=off");
    await b.query("SET enable_bitmapscan=off");
    q = await b.query(
      "EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT snapshot FROM history_samples WHERE show='q-7' AND version=120",
    );
    console.log(
      JSON.stringify({ forcedSequential: q.rows[0]["QUERY PLAN"] }, null, 2),
    );
  } finally {
    await a.end();
    await b.end();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
