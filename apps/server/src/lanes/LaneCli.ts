// Maker fork: lanes. The server only runs the user's `lane` command (dotfiles,
// ~/.local/bin/lane); it never makes, cleans up or deletes a lane's worktree
// itself, so the terminal and T3 can't drift apart.
import {
  LaneCommandError,
  LaneCreateResult,
  LanesListResult,
  type LaneCreateInput,
  type LaneLandInput,
  type LaneLandResult,
  type LaneRemoveInput,
  type LanesListInput,
} from "@t3tools/contracts/lanes";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";

const LANE_COMMAND = "lane";
/** Exit status `lane` uses when the project has no recipe yet. */
const NO_RECIPE_EXIT = 3;
/** Other exit statuses of `lane` with a meaning: 4 to 6 from `land`, 7 from `new --fresh`. */
const EXIT_FAILURES: Partial<Record<number, LaneCommandError["failure"]>> = {
  4: "conflicts",
  5: "check_failed",
  6: "main_busy",
  7: "name_taken",
};
const LIST_TIMEOUT: Duration.Input = "60 seconds";
// Setup may install dependencies.
const CHANGE_TIMEOUT: Duration.Input = "15 minutes";

const NOT_INSTALLED: LanesListResult = {
  available: false,
  recipe: false,
  policy: "manual",
  lanesDir: null,
  mainUrl: null,
  lanes: [],
};

const decodeList = Schema.decodeUnknownEffect(
  Schema.fromJsonString(LanesListResult.mapFields(({ available: _, ...fields }) => fields)),
);

export class LaneCli extends Context.Service<
  LaneCli,
  {
    readonly list: (input: LanesListInput) => Effect.Effect<LanesListResult, LaneCommandError>;
    readonly create: (input: LaneCreateInput) => Effect.Effect<LaneCreateResult, LaneCommandError>;
    readonly remove: (input: LaneRemoveInput) => Effect.Effect<void, LaneCommandError>;
    readonly land: (input: LaneLandInput) => Effect.Effect<LaneLandResult, LaneCommandError>;
  }
>()("t3/lanes/LaneCli") {}

const lastLine = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .at(-1) ?? "";

/** `lane` prefixes its messages with "lane: "; the UI shows them without it. */
const laneMessage = (stderr: string) =>
  stderr
    .split("\n")
    .map((line) => line.replace(/^lane: /, "").trim())
    .filter((line) => line.length > 0)
    .join("\n");

const make = Effect.gen(function* () {
  const runner = yield* ProcessRunner.ProcessRunner;

  const run = (cwd: string, args: ReadonlyArray<string>, timeout: Duration.Input) =>
    HostProcess.Environment.pipe(
      Effect.flatMap((hostEnv) =>
        runner.run({
          command: LANE_COMMAND,
          args,
          cwd,
          timeout,
          maxOutputBytes: 1024 * 1024,
          outputMode: "truncate",
          env: { ...hostEnv, NO_COLOR: "1" },
        }),
      ),
      Effect.mapError((cause) =>
        cause._tag === "ProcessSpawnError"
          ? new LaneCommandError({
              failure: "not_installed",
              detail: "The `lane` command isn't installed on this machine.",
              cause,
            })
          : new LaneCommandError({ failure: "failed", detail: cause.message, cause }),
      ),
      Effect.flatMap((output) => {
        if (output.code === 0) return Effect.succeed(output);
        const detail = laneMessage(output.stderr) || `lane ${args[0]} failed`;
        const exitFailure = output.code === null ? undefined : EXIT_FAILURES[output.code];
        return Effect.fail(
          new LaneCommandError({
            failure:
              output.code === NO_RECIPE_EXIT
                ? "no_recipe"
                : (exitFailure ?? (/uncommitted changes/.test(detail) ? "has_changes" : "failed")),
            detail,
          }),
        );
      }),
    );

  const list: LaneCli["Service"]["list"] = Effect.fn("LaneCli.list")(function* (input) {
    const output = yield* run(input.cwd, ["ls", "--json"], LIST_TIMEOUT).pipe(
      Effect.map((result) => ({ installed: true as const, result })),
      Effect.catchIf(
        (error) => error.failure === "not_installed",
        () => Effect.succeed({ installed: false as const }),
      ),
    );
    if (!output.installed) return NOT_INSTALLED;
    const parsed = yield* decodeList(output.result.stdout).pipe(
      Effect.mapError(
        (cause) =>
          new LaneCommandError({
            failure: "failed",
            detail: "`lane ls --json` gave no JSON.",
            cause,
          }),
      ),
    );
    return { available: true, ...parsed };
  });

  const create: LaneCli["Service"]["create"] = Effect.fn("LaneCli.create")(function* (input) {
    const output = yield* run(
      input.cwd,
      ["new", input.name, ...(input.fresh === true ? ["--fresh"] : [])],
      CHANGE_TIMEOUT,
    );
    const path = lastLine(output.stdout);
    const url = /url: (\S+)/.exec(output.stderr)?.[1] ?? null;
    if (path.length === 0)
      return yield* new LaneCommandError({ failure: "failed", detail: "`lane new` gave no path." });
    // An older `lane` numbers a taken name; the folder is the lane's name.
    const name = path.slice(path.lastIndexOf("/") + 1);
    return { name, path, branch: name, url };
  });

  const remove: LaneCli["Service"]["remove"] = Effect.fn("LaneCli.remove")(function* (input) {
    yield* run(
      input.cwd,
      ["rm", ...(input.force === true ? ["--force"] : []), input.name],
      CHANGE_TIMEOUT,
    );
  });

  const land: LaneCli["Service"]["land"] = Effect.fn("LaneCli.land")(function* (input) {
    const output = yield* run(
      input.cwd,
      ["land", input.name, ...(input.message ? ["-m", input.message] : [])],
      // Landing runs the project's verify.
      CHANGE_TIMEOUT,
    );
    const detail = laneMessage(output.stderr);
    const prUrl = /^https?:\/\/\S+$/.exec(lastLine(output.stdout))?.[0] ?? null;
    const notice = detail
      .split("\n")
      .filter((line) => /^(kept main's edits|landed in local) /.test(line))
      .join("\n");
    return {
      outcome: prUrl ? "pr" : /^landed /m.test(detail) ? "landed" : "nothing",
      prUrl,
      detail,
      ...(notice ? { notice } : {}),
    } as const;
  });

  return LaneCli.of({ list, create, remove, land });
});

export const layer = Layer.effect(LaneCli, make);
