import { parentPort, workerData } from "node:worker_threads";
import {
  recommend,
  certificate,
  minimumEdits,
  placements,
  initial,
  makeSolver,
  model,
  validateScore,
  greedy,
} from "./stage";
const { action, state, score } = workerData;
try {
  let value;
  if (action === "plan") value = recommend(state);
  else if (action === "certificate")
    value = certificate(state.scoreData, state.modelData);
  else if (action === "greedy") value = greedy(state);
  else if (action === "edits") value = minimumEdits(score, model);
  else if (action === "score") {
    const errors = validateScore(score);
    if (errors.length) throw Error(errors.join("; "));
    const s = initial(score, model);
    value = {
      placements: score.cues.map((c: any) => ({
        tick: c.tick,
        ...placements(score, c),
      })),
      guaranteed: recommend(s),
      uninterrupted: makeSolver(score, model, false).solve(s),
    };
  } else throw Error("Unknown planning operation");
  parentPort!.postMessage({ value });
} catch (e) {
  parentPort!.postMessage({ error: (e as Error).message });
}
