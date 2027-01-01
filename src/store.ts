import {
  DataSource,
  Entity,
  Column,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  Index,
} from "typeorm";
import {
  Injectable,
  ConflictException,
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createClient } from "redis";
import { Command, State, decide, opening, view, payload } from "./show";
import { Counter } from "prom-client";
import { LedgerIntegrity1800000000000 } from "./migration";
@Entity()
export class Show {
  @PrimaryColumn() id!: string;
  @Column() version!: number;
  @Column("simple-json") state!: State;
}
@Entity()
@Index(["show", "version"], { unique: true })
@Index(["show", "key"], { unique: true })
export class Decision {
  @PrimaryGeneratedColumn() seq!: number;
  @Column() show!: string;
  @Column() version!: number;
  @Column() actor!: string;
  @Column() key!: string;
  @Column("simple-json") command!: Command;
  @Column("simple-json") snapshot!: State;
  @Column("simple-json", { nullable: true }) response?: ReturnType<typeof view>;
  @Column() at!: string;
  @Column({ name: "request_id" }) requestId!: string;
  @Column({ name: "score_id" }) scoreId!: string;
  @Column({ name: "model_id" }) modelId!: string;
}
@Entity({ name: "revoked_session" })
export class RevokedSession {
  @PrimaryColumn() id!: string;
  @Column({ type: "bigint" }) expiry!: string;
}
const url = process.env.DATABASE_URL;
const common = {
  entities: [Show, Decision, RevokedSession],
  migrations: [LedgerIntegrity1800000000000],
  synchronize: !url,
};
export const db = new DataSource(
  url
    ? { type: "postgres", url, ...common }
    : {
        type: "sqljs",
        location: process.env.DB_FILE || "parallax.sqlite",
        autoSave: true,
        ...common,
      },
);
const hits = new Counter({
  name: "parallax_cache_reads_total",
  help: "Read paths",
  labelNames: ["result"],
});
const commits = new Counter({
  name: "parallax_decisions_total",
  help: "New committed decisions",
  labelNames: ["action"],
});
const cache = process.env.REDIS_URL
  ? createClient({
      url: process.env.REDIS_URL,
      disableOfflineQueue: true,
      socket: {
        connectTimeout: 1500,
        reconnectStrategy: (retries) => Math.min(retries * 100, 2000),
      },
    })
  : null;
cache?.on("error", () =>
  console.warn(JSON.stringify({ event: "cache_unavailable" })),
);
export async function init() {
  await db.initialize();
  if (cache)
    void cache.connect().catch(() => console.warn("Cache unavailable"));
}
const canonical = (x: unknown): string => JSON.stringify(normalize(x));
function normalize(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(normalize);
  if (x && typeof x === "object")
    return Object.fromEntries(
      Object.entries(x)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, normalize(v)]),
    );
  return x;
}
export async function migrate() {
  await db.initialize();
  if (url) await db.runMigrations({ transaction: "all" });
  await db.destroy();
}
export async function isRevoked(id: string) {
  return !!(await db.getRepository(RevokedSession).findOneBy({ id }));
}
export async function revoke(id: string, expiry: number) {
  await db.getRepository(RevokedSession).save({ id, expiry: String(expiry) });
}
@Injectable()
export class Ledger {
  private tail = Promise.resolve();
  async events(id: string) {
    return db
      .getRepository(Decision)
      .find({ where: { show: id }, order: { version: "ASC" } });
  }
  async read(id: string, cut?: number) {
    // Fetch only current version first: authoritative PostgreSQL version prevents stale Redis after any commit, even across replicas.
    const head = await db
      .getRepository(Show)
      .findOne({ where: { id }, select: ["id", "version"] });
    const latest = head?.version ?? 0,
      v = cut ?? latest;
    if (!Number.isInteger(v) || v < 0 || v > latest)
      throw new BadRequestException("Unknown version");
    const k = "parallax:v2:show:" + id + ":version:" + v;
    if (v > 0 && cache?.isReady) {
      const cached = await cache.get(k).catch(() => null);
      if (cached) {
        hits.inc({ result: "hit" });
        return JSON.parse(cached);
      }
    }
    hits.inc({ result: cache?.isReady ? "miss" : "fallback" });
    const current = await db.getRepository(Show).findOneBy({ id });
    let state: State;
    if (v === 0)
      state = current?.state.scoreData
        ? opening(current.state.scoreData, current.state.modelData)
        : opening();
    else if (current?.version === v) state = current.state;
    else {
      const entry = await db
        .getRepository(Decision)
        .findOneBy({ show: id, version: v });
      if (!entry)
        throw new ServiceUnavailableException("Journal inconsistency");
      state = entry.snapshot;
    }
    const data = view(state);
    // Immutable versions: never cache default unopened/version zero (could later acquire an alternate score).
    if (v > 0 && cache?.isReady)
      await cache.set(k, JSON.stringify(data), { EX: 60 }).catch(() => null);
    return data;
  }
  async apply(id: string, c: Command, actor: string, requestId = "internal") {
    payload(c);
    const run = () =>
      db.transaction(async (manager) => {
        if (url) {
          await manager.query("SET LOCAL lock_timeout = '4000ms'");
          await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
            id,
          ]);
        }
        const repo = manager.getRepository(Show),
          journal = manager.getRepository(Decision);
        let show = await repo.findOne({
          where: { id },
          ...(url ? { lock: { mode: "pessimistic_write" as const } } : {}),
        });
        if (!show) show = repo.create({ id, version: 0, state: opening() });
        const prev = await journal.findOneBy({ show: id, key: c.key });
        if (prev) {
          if (prev.actor !== actor || canonical(prev.command) !== canonical(c))
            throw new ConflictException(
              "Command key reused with a different meaning",
            );
          return {
            state: prev.response ?? view(prev.snapshot),
            created: false,
          };
        }
        if (c.action === "open" && c.parent) {
          if (c.parent === id || !(await repo.findOneBy({ id: c.parent })))
            throw new BadRequestException("Parent show not found");
        }
        const prior = show.state;
        // Verify journal before publication, independently of the current snapshot's claimed phase.
        if (c.action === "publish") {
          const entries = await journal.find({
            where: { show: id },
            order: { version: "ASC" },
          });
          let replay = opening(
            entries[0]?.snapshot?.scoreData,
            entries[0]?.snapshot?.modelData,
          );
          for (const row of entries) {
            if (row.version !== replay.version + 1)
              throw new ConflictException("Journal version gap");
            replay = decide(replay, row.command, row.actor);
            if (canonical(replay) !== canonical(row.snapshot))
              throw new ConflictException(
                "Journal divergence at " + row.version,
              );
          }
          if (canonical(replay) !== canonical(prior))
            throw new ConflictException("State differs from journal");
        }
        show.state = decide(prior, c, actor);
        show.version = show.state.version;
        await repo.save(show);
        await journal.save(
          journal.create({
            show: id,
            version: show.version,
            key: c.key,
            actor,
            command: c,
            snapshot: show.state,
            response: view(show.state),
            at: new Date().toISOString(),
            requestId,
            scoreId: show.state.scoreId,
            modelId: show.state.modelId,
          }),
        );
        return { state: view(show.state), created: true };
      });
    const op = url ? run() : this.tail.then(run);
    if (!url)
      this.tail = op.then(
        () => {},
        () => {},
      );
    try {
      const result = await op;
      if (result.created) commits.inc({ action: c.action });
      return result.state;
    } catch (e) {
      if ((e as { code?: string }).code === "55P03")
        throw new ConflictException("Lock timeout; retry the same command key");
      throw e;
    }
  }
}
