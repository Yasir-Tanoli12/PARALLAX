import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import {
  IsString,
  Length,
  Matches,
  Min,
  IsOptional,
  IsInt,
  IsIn,
  IsArray,
  IsObject,
} from "class-validator";
import {
  Position,
  Score,
  Model,
  score,
  model,
  initial,
  analyse,
  inspect,
  admissible,
  solverFor,
  validateScore,
  digest,
  equal,
  motionError,
  outcomes,
} from "./stage";
export class Login {
  @IsIn(["director", "operator", "critic"]) name!: string;
  @IsString() @Length(8, 120) password!: string;
}
export class Command {
  @Matches(/^[A-Za-z0-9_-]{1,80}$/) key!: string;
  @IsInt() @Min(0) version!: number;
  @IsIn(["open", "queue", "record", "submit", "publish"]) action!: string;
  @IsOptional() @IsArray() @IsInt({ each: true }) target?: number[];
  @IsOptional() @IsInt() @Min(-1) stall?: number;
  @IsOptional() @IsObject() score?: Score;
  @IsOptional() @IsObject() parentScore?: Score;
  @IsOptional() @Matches(/^[a-z0-9-]{1,40}$/) parent?: string;
}
export class Check {
  @IsArray() @IsInt({ each: true }) target!: number[];
  @IsOptional() @IsInt() @Min(-1) stall?: number;
  @IsOptional() @IsInt() @Min(0) at?: number;
}
export class ScoreInput {
  @IsObject() score!: Score;
}
export type State = Position & {
  phase: string;
  version: number;
  pending: number[];
  parent?: string;
  parentScoreId?: string;
  preferred: boolean;
  scoreId: string;
  modelId: string;
  receipts: {
    tick: number;
    target: number[];
    outcome: number;
    cells: number[];
    energy: number;
    loss: number;
  }[];
};
export function opening(data: Score = score, m: Model = model): State {
  return {
    ...initial(data, m),
    phase: "Dark",
    version: 0,
    pending: [],
    preferred: true,
    scoreId: digest(data),
    modelId: digest(m),
    receipts: [],
  };
}
export function payload(c: Command) {
  const allowed: Record<string, string[]> = {
    open: ["score", "parent", "parentScore"],
    queue: ["target"],
    record: ["stall"],
    submit: [],
    publish: [],
  };
  for (const name of [
    "score",
    "parent",
    "parentScore",
    "target",
    "stall",
  ] as const)
    if (c[name] !== undefined && !allowed[c.action]?.includes(name))
      throw new BadRequestException("Unexpected payload: " + name);
  if (c.action === "queue" && !Array.isArray(c.target))
    throw new BadRequestException("Target required");
  if (c.action === "record" && !Number.isInteger(c.stall))
    throw new BadRequestException("Stall outcome required");
  if (c.parentScore !== undefined) {
    const e = validateScore(c.parentScore);
    if (e.length || !c.score || validateScore(c.score).length)
      throw new BadRequestException("Invalid parent score");
    const a = { ...c.parentScore, cues: c.parentScore.cues.map((x) => x.tick) },
      b = { ...c.score, cues: c.score.cues.map((x) => x.tick) };
    if (digest(a) !== digest(b))
      throw new BadRequestException("Concession may change cue pixels only");
  }
  if (c.score !== undefined) {
    const errors = validateScore(c.score);
    if (errors.length) throw new BadRequestException(errors);
  }
}
export function decide(before: State, c: Command, actor: string): State {
  payload(c);
  const role =
    c.action === "record"
      ? "operator"
      : c.action === "publish"
        ? "critic"
        : "director";
  if (role !== actor)
    throw new ForbiddenException("Desk cannot perform action");
  if (c.version !== before.version)
    throw new ConflictException("Version conflict");
  let s = structuredClone(before);
  if (s.phase === "Dark" && c.action === "open") {
    if (c.score) s = opening(c.score, s.modelData);
    if (c.parent) s.parent = c.parent;
    if (c.parentScore) s.parentScoreId = digest(c.parentScore);
    const errors = validateScore(s.scoreData);
    if (errors.length) throw new BadRequestException(errors);
    if (analyse(s).wall.breach || !solverFor(s).solve(s))
      throw new ConflictException("Score has no guaranteed policy");
    s.phase = "Live";
  } else if (s.phase === "Live" && c.action === "queue") {
    const geometry = c.target
      ? motionError(s.cells, c.target, s.scoreData!.blocked)
      : "Target missing";
    if (geometry) throw new BadRequestException(geometry);
    if (!c.target || !admissible(s, c.target))
      throw new ConflictException(
        "Target cannot guarantee every permitted outcome",
      );
    const preferred = solverFor(s).solve(s)?.target;
    s.preferred = s.preferred && !!preferred && equal(preferred, c.target);
    s.pending = [...c.target];
    s.phase = "Pending";
  } else if (s.phase === "Pending" && c.action === "record") {
    if (!outcomes(s, s.pending).includes(c.stall!))
      throw new BadRequestException("Outcome not permitted");
    const next = inspect(s, s.pending, c.stall);
    if (!next) throw new ConflictException("Invalid actual outcome");
    const receipt = {
      tick: next.tick,
      target: [...s.pending],
      outcome: c.stall!,
      cells: next.cells,
      energy: next.energy,
      loss: next.loss,
    };
    Object.assign(s, next);
    s.receipts.push(receipt);
    s.pending = [];
    s.phase = "Live";
  } else if (
    s.phase === "Live" &&
    c.action === "submit" &&
    s.tick === s.scoreData!.haze.length &&
    equal(s.cells, s.scoreData!.home) &&
    !analyse(s).wall.breach
  )
    s.phase = "Review";
  else if (s.phase === "Review" && c.action === "publish")
    s.phase = "Published";
  else throw new ConflictException("Action unavailable");
  s.version = before.version + 1;
  return s;
}
export function view(s: State) {
  return { ...s, ...analyse(s) };
}
