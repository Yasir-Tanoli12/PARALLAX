import { MigrationInterface, QueryRunner } from "typeorm";
export class LedgerIntegrity1800000000000 implements MigrationInterface {
  name = "LedgerIntegrity1800000000000";
  async up(q: QueryRunner) {
    await q.query(
      "CREATE TABLE IF NOT EXISTS show (id varchar PRIMARY KEY, state text NOT NULL)",
    );
    await q.query(
      'CREATE TABLE IF NOT EXISTS decision (seq serial PRIMARY KEY, show varchar NOT NULL REFERENCES show(id), version integer NOT NULL, actor varchar NOT NULL, key varchar NOT NULL, command text NOT NULL, snapshot text NOT NULL, "at" varchar NOT NULL, UNIQUE(show,version), UNIQUE(show,key))',
    );
    await q.query(
      "ALTER TABLE show ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 0",
    );
    await q.query(
      "UPDATE show SET version=COALESCE((state::jsonb->>'version')::integer,0)",
    );
    await q.query(
      "ALTER TABLE decision ADD COLUMN IF NOT EXISTS request_id varchar NOT NULL DEFAULT 'legacy'",
    );
    await q.query(
      "ALTER TABLE decision ADD COLUMN IF NOT EXISTS score_id varchar NOT NULL DEFAULT 'legacy'",
    );
    await q.query(
      "ALTER TABLE decision ADD COLUMN IF NOT EXISTS model_id varchar NOT NULL DEFAULT 'legacy'",
    );
    await q.query(
      "ALTER TABLE decision ADD COLUMN IF NOT EXISTS response text",
    );
    await q.query(
      "CREATE INDEX IF NOT EXISTS decision_history_idx ON decision(show,version DESC)",
    );
    await q.query(
      "CREATE TABLE IF NOT EXISTS revoked_session (id varchar PRIMARY KEY, expiry bigint NOT NULL)",
    );
    await q.query(
      "CREATE OR REPLACE FUNCTION protect_decision() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Journal is append-only'; END; $$",
    );
    await q.query("DROP TRIGGER IF EXISTS immutable_journal ON decision");
    await q.query(
      "CREATE TRIGGER immutable_journal BEFORE UPDATE OR DELETE ON decision FOR EACH ROW EXECUTE FUNCTION protect_decision()",
    );
  }
  async down() {
    throw new Error(
      "Forward-only migration: rollback the application image, not the journal",
    );
  }
}
