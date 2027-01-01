import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import {
  Body,
  Controller,
  Get,
  Post,
  UseGuards,
  Module,
  Param,
  Query,
  Req,
  Injectable,
  ExecutionContext,
  BadRequestException,
  UnauthorizedException,
  ValidationPipe,
  Header,
  ServiceUnavailableException,
} from "@nestjs/common";
import { static as files, Request, Response, NextFunction } from "express";
import { compare, hashSync } from "bcryptjs";
import jwt, { JwtPayload } from "jsonwebtoken";
import { randomUUID, randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import {
  collectDefaultMetrics,
  register,
  Histogram,
  Counter,
} from "prom-client";
import { init, db, Ledger, isRevoked, revoke } from "./store";
import { Command, Login, Check, ScoreInput } from "./show";
import {
  score,
  model,
  analyse,
  preview,
  options,
  probability,
  validateScore,
  initial,
  wall,
  digest,
} from "./stage";
const instance = process.env.INSTANCE_ID || hostname(),
  release = process.env.RELEASE_ID || "local-unversioned";
const secret = process.env.JWT_SECRET || randomBytes(48).toString("hex");
if (
  process.env.DATABASE_URL &&
  (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
)
  throw Error("Set shared signing key");
const credentials = new Map(
  ["director", "operator", "critic"].map((role) => {
    const pass = process.env[role.toUpperCase() + "_PASSWORD"];
    if (process.env.DATABASE_URL && !pass)
      throw Error("Configure role passwords");
    return [role, hashSync(pass || role + "-local", 10)];
  }),
);
const auth = { issuer: "parallax", audience: "console" };
const latency = new Histogram({
  name: "parallax_http_seconds",
  help: "HTTP latency",
  labelNames: ["method", "status", "replica"],
  buckets: [0.005, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
});
const requests = new Counter({
  name: "parallax_http_requests_total",
  help: "HTTP requests",
  labelNames: ["method", "status_class", "replica"],
});
collectDefaultMetrics();
type ActorRequest = Request & {
  actor: string;
  session: JwtPayload;
  requestId: string;
};
@Injectable()
class Session {
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<ActorRequest>();
    try {
      const bearer = req.headers.authorization;
      if (!bearer?.startsWith("Bearer ")) throw Error("Missing token");
      const payload = jwt.verify(bearer.slice(7), secret, {
        ...auth,
        algorithms: ["HS256"],
      }) as JwtPayload;
      if (
        !payload.jti ||
        !["director", "operator", "critic"].includes(payload.sub ?? "")
      )
        throw Error("Invalid claims");

      req.actor = payload.sub!;
      req.session = payload;
    } catch (e) {
      if ((e as Error).name === "QueryFailedError")
        throw new ServiceUnavailableException("Database unavailable");
      throw new UnauthorizedException("Session expired or invalid");
    }
    let revoked: boolean;
    try {
      revoked = await isRevoked(req.session.jti!);
    } catch {
      throw new ServiceUnavailableException(
        "Authoritative database unavailable",
      );
    }
    if (revoked) throw new UnauthorizedException("Session signed out");
    if (req.params.id && !/^[a-z0-9-]{1,40}$/.test(String(req.params.id)))
      throw new BadRequestException("Invalid show");
    return true;
  }
}
let activeWorkers = 0;
function calculate(action: string, data: Record<string, unknown>) {
  if (activeWorkers >= 4)
    throw new ServiceUnavailableException("Planner busy; retry");
  activeWorkers++;
  return new Promise<any>((resolve, reject) => {
    const worker = new Worker(join(__dirname, "planner-worker.js"), {
      workerData: { action, ...data },
    });
    let done = false;
    const finish = (err: any, result?: any) => {
      if (done) return;
      done = true;
      activeWorkers--;
      clearTimeout(timeout);
      void worker.terminate();
      err ? reject(err) : resolve(result);
    };
    const timeout = setTimeout(
      () =>
        finish(
          new ServiceUnavailableException("Calculation exceeded five minutes"),
        ),
      300000,
    );
    worker.once("message", (m) =>
      m.error
        ? finish(new BadRequestException(m.error))
        : finish(null, m.value),
    );
    worker.once("error", (e) =>
      finish(new ServiceUnavailableException(e.message)),
    );
    worker.once("exit", (c) => {
      if (c && !done) finish(new ServiceUnavailableException("Planner exited"));
    });
  });
}
@Controller()
class Public {
  @Get("health") async health() {
    try {
      await db.query("SELECT 1");
      return {
        ok: true,
        node: instance,
        release,
        storage: process.env.DATABASE_URL ? "postgresql" : "preview-sqljs",
      };
    } catch {
      throw new ServiceUnavailableException(
        "Authoritative database unavailable",
      );
    }
  }
  @Get("metrics")
  @Header("Content-Type", "text/plain; version=0.0.4")
  metrics() {
    return register.metrics();
  }
  @Post("login") async login(@Body() input: Login) {
    const hash = credentials.get(input.name);
    if (!hash || !(await compare(input.password, hash)))
      throw new UnauthorizedException();
    return {
      role: input.name,
      token: jwt.sign({}, secret, {
        ...auth,
        subject: input.name,
        jwtid: randomUUID(),
        expiresIn: Number(process.env.SESSION_SECONDS || 2700),
      }),
    };
  }
}
@Controller("api")
@UseGuards(Session)
class ConsoleApi {
  constructor(private readonly ledger: Ledger) {}
  @Post("logout") async logout(@Req() req: ActorRequest) {
    await revoke(req.session.jti!, req.session.exp!);
    return { ok: true };
  }
  @Get("score") score() {
    return { ...score, model, scoreId: digest(score), modelId: digest(model) };
  }
  @Post("score/analyse") async scoreAnalysis(@Body() input: ScoreInput) {
    const e = validateScore(input.score);
    if (e.length) throw new BadRequestException(e);
    return calculate("score", { score: input.score });
  }
  @Post("score/edits") edits(@Body() input: ScoreInput) {
    const e = validateScore(input.score);
    if (e.length) throw new BadRequestException(e);
    return calculate("edits", { score: input.score });
  }
  @Get("experiment") experiment() {
    const home = [0, 2, 16],
      target = [3, 2, 16],
      seal = [0, 1, 2];
    return {
      home,
      target,
      seal,
      full: { cells: target, wall: wall(home, target, seal) },
      stallA: { cells: home, wall: wall(home, home, seal) },
    };
  }
  @Get("visibility") visible(
    @Query("contrast") c: string,
    @Query("focus") f: string,
    @Query("haze") h: string,
  ) {
    const features = { contrast: Number(c), focus: Number(f), haze: Number(h) };
    if (
      !Object.values(features).every(Number.isFinite) ||
      features.contrast < 0 ||
      features.contrast > 100 ||
      features.focus < 0 ||
      features.focus > 100 ||
      features.haze < 0 ||
      features.haze > 25
    )
      throw new BadRequestException("Invalid features");
    return { features, p: probability(features), modelId: digest(model) };
  }
  @Get("show/:id/plan") async plan(
    @Param("id") id: string,
    @Query("at") at?: string,
  ) {
    const s = await this.ledger.read(
      id,
      at === undefined ? undefined : Number(at),
    );
    return { ...(await calculate("plan", { state: s })), version: s.version };
  }
  @Post("show/:id/branch") async branch(
    @Param("id") id: string,
    @Body() input: Check,
  ) {
    const s = await this.ledger.read(id, input.at);
    const p = preview(s, input.target, input.stall);
    if (!p.frame) return p;
    return { ...p, continuation: await calculate("plan", { state: p.frame }) };
  }
  @Get("show/:id/certificate") async cert(@Param("id") id: string) {
    const s = await this.ledger.read(id);
    return calculate("certificate", { state: s });
  }
  @Get("show/:id/analysis") async analysis(
    @Param("id") id: string,
    @Query("at") at?: string,
  ) {
    const s = await this.ledger.read(
      id,
      at === undefined ? undefined : Number(at),
    );
    const plan = await calculate("plan", { state: s });
    return {
      ...analyse(s),
      targets: options(s),
      counts: plan.counts,
      greedy: await calculate("greedy", { state: s }),
      version: s.version,
    };
  }
  @Post("show/:id/check") async check(
    @Param("id") id: string,
    @Body() input: Check,
  ) {
    const s = await this.ledger.read(id, input.at);
    return preview(s, input.target, input.stall);
  }
  @Get("show/:id") state(@Param("id") id: string, @Query("at") at?: string) {
    return this.ledger.read(id, at === undefined ? undefined : Number(at));
  }
  @Get("show/:id/events") events(@Param("id") id: string) {
    return this.ledger.events(id);
  }
  @Post("show/:id") command(
    @Param("id") id: string,
    @Body() c: Command,
    @Req() req: ActorRequest,
  ) {
    return this.ledger.apply(id, c, req.actor, req.requestId);
  }
}
@Module({ controllers: [Public, ConsoleApi], providers: [Session, Ledger] })
class App {}
async function main() {
  await init();
  const app = await NestFactory.create(App);
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.use((req: ActorRequest, res: Response, next: NextFunction) => {
    const request = randomUUID(),
      stop = latency.startTimer();
    req.requestId = request;
    res.setHeader("X-Request-Id", request);
    res.setHeader("X-Node", instance);
    res.setHeader("X-Release", release);
    res.on("finish", () => {
      const seconds = stop({
        method: req.method,
        status: String(res.statusCode),
        replica: instance,
      });
      requests.inc({
        method: req.method,
        status_class: Math.floor(res.statusCode / 100) + "xx",
        replica: instance,
      });
      console.log(
        JSON.stringify({
          request,
          node: instance,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          seconds,
        }),
      );
    });
    next();
  });
  app.use(files("public"));
  await app.listen(
    Number(process.env.PORT || 3000),
    process.env.HOST || "127.0.0.1",
  );
}
void main();
