import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProcessRunner from "../processRunner.ts";
import * as LaneCli from "./LaneCli.ts";

const output = (code: number, stdout: string, stderr = ""): ProcessRunner.ProcessRunOutput => ({
  stdout,
  stderr,
  code: ChildProcessSpawner.ExitCode(code),
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
});

const withLane = (reply: (args: ReadonlyArray<string>) => ProcessRunner.ProcessRunOutput) =>
  Effect.provide(
    LaneCli.layer.pipe(
      Layer.provide(
        Layer.succeed(ProcessRunner.ProcessRunner, {
          run: (input) => Effect.succeed(reply(input.args)),
        }),
      ),
    ),
  );

const LIST = {
  repo: "devlog-site",
  main: "/p/devlog-site",
  lanesDir: "/p/.lanes/devlog-site",
  recipe: true,
  policy: "manual",
  mainUrl: "http://localhost:4321",
  lanes: [
    {
      name: "new-header",
      path: "/p/.lanes/devlog-site/new-header",
      branch: "new-header",
      changes: 2,
      ahead: 1,
      behind: 0,
      pr: null,
      idleDays: 0,
      url: "http://localhost:5112",
      ready: false,
      retire: "kept:changes",
    },
  ],
};

it.effect("reads `lane ls --json`", () =>
  Effect.gen(function* () {
    const lanes = yield* LaneCli.LaneCli;
    const list = yield* lanes.list({ cwd: "/p/devlog-site" });
    expect(list.available).toBe(true);
    expect(list.lanes[0]?.url).toBe("http://localhost:5112");
  }).pipe(withLane(() => output(0, JSON.stringify(LIST)))),
);

it.effect("takes the new lane's path from stdout and its URL from stderr", () =>
  Effect.gen(function* () {
    const lanes = yield* LaneCli.LaneCli;
    const lane = yield* lanes.create({ cwd: "/p/devlog-site", name: "new-header" });
    expect(lane).toEqual({
      name: "new-header",
      path: "/p/.lanes/devlog-site/new-header",
      branch: "new-header",
      url: "http://localhost:5112",
    });
  }).pipe(
    withLane(() =>
      output(
        0,
        "setup says hi\n/p/.lanes/devlog-site/new-header\n",
        "lane: url: http://localhost:5112\n",
      ),
    ),
  ),
);

it.effect("tells a missing recipe and a dirty lane apart from other failures", () =>
  Effect.gen(function* () {
    const lanes = yield* LaneCli.LaneCli;
    const noRecipe = yield* Effect.flip(lanes.create({ cwd: "/p/blog", name: "x" }));
    expect(noRecipe.failure).toBe("no_recipe");
    const dirty = yield* Effect.flip(lanes.remove({ cwd: "/p/blog", name: "dirty" }));
    expect(dirty.failure).toBe("has_changes");
    expect(dirty.detail).toBe("dirty has uncommitted changes (use --force)");
  }).pipe(
    withLane((args) =>
      args[0] === "new"
        ? output(3, "", "lane: no lane recipe\n")
        : output(1, "", "lane: dirty has uncommitted changes (use --force)\n"),
    ),
  ),
);
