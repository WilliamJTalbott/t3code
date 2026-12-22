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

it.effect("asks for a fresh lane and reports the name it got", () =>
  Effect.gen(function* () {
    const lanes = yield* LaneCli.LaneCli;
    const lane = yield* lanes.create({ cwd: "/p/blog", name: "fix-nav", fresh: true });
    expect(lane.name).toBe("fix-nav-2");
    expect(lane.branch).toBe("fix-nav-2");
  }).pipe(
    withLane((args) => {
      expect(args).toEqual(["new", "fix-nav", "--fresh"]);
      return output(0, "/p/.lanes/blog/fix-nav-2\n");
    }),
  ),
);

it.effect("says when a fresh lane's name is taken", () =>
  Effect.gen(function* () {
    const lanes = yield* LaneCli.LaneCli;
    const taken = yield* Effect.flip(
      lanes.create({ cwd: "/p/blog", name: "fix-nav", fresh: true }),
    );
    expect(taken.failure).toBe("name_taken");
  }).pipe(withLane(() => output(7, "", "lane: there is already a branch called fix-nav\n"))),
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

it.effect("reports how a lane landed, and why landing stopped", () =>
  Effect.gen(function* () {
    const lanes = yield* LaneCli.LaneCli;
    const landed = yield* lanes.land({ cwd: "/p/blog", name: "done" });
    expect(landed).toEqual({
      outcome: "landed",
      prUrl: null,
      detail: "landed done in main (5df1f10, squash)\nremoved lane done and its branch",
    });
    const kept = yield* lanes.land({ cwd: "/p/blog", name: "kept" });
    expect(kept.outcome).toBe("landed");
    expect(kept.notice).toBe("kept main's edits to a.txt in its git stash");
    const pr = yield* lanes.land({ cwd: "/p/blog", name: "review", message: "Add review" });
    expect(pr.outcome).toBe("pr");
    expect(pr.prUrl).toBe("https://github.com/me/blog/pull/7");
    const conflicts = yield* Effect.flip(lanes.land({ cwd: "/p/blog", name: "clash" }));
    expect(conflicts.failure).toBe("conflicts");
    const check = yield* Effect.flip(lanes.land({ cwd: "/p/blog", name: "broken" }));
    expect(check.failure).toBe("check_failed");
  }).pipe(
    withLane((args) => {
      if (args[1] === "done")
        return output(
          0,
          "",
          "lane: landed done in main (5df1f10, squash)\nlane: removed lane done and its branch\n",
        );
      if (args[1] === "kept")
        return output(
          0,
          "",
          "lane: kept main's edits to a.txt in its git stash\nlane: landed kept in main (5df1f10, squash)\n",
        );
      if (args[1] === "review") {
        expect(args).toEqual(["land", "review", "-m", "Add review"]);
        return output(0, "https://github.com/me/blog/pull/7\n", "lane: pushed review\n");
      }
      if (args[1] === "clash") return output(4, "", "lane: stopped on conflicts in: a.txt\n");
      return output(5, "", "lane: verify failed in broken\n");
    }),
  ),
);
