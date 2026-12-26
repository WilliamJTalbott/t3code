import { expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as LaneSettlement from "./LaneSettlement.ts";

const LANE = "/p/.lanes/blog/nav";
const AT = DateTime.makeUnsafe("2026-06-10T12:00:00.000Z");

function shell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  return {
    id: ThreadId.make(id),
    projectId: ProjectId.make("blog"),
    title: id,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    worktreePath: LANE,
    activeProviderThreadId: null,
    lineage: {
      rootThreadId: ThreadId.make(id),
      parentThreadId: null,
      relationshipToParent: null,
    },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    activeRunId: null,
    latestVisibleMessage: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    lastVisitedAt: null,
    deletedAt: null,
    branch: "nav",
    linkedPullRequest: null,
    status: "idle",
    activityRunStatus: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    latestRunId: null,
    latestUserMessageAt: null,
    createdAt: AT,
    updatedAt: AT,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    ...overrides,
  };
}

/** The service over threads and folders the test changes between sweeps. */
function world(initial: ReadonlyArray<OrchestrationV2ThreadShell>) {
  const state = {
    folders: new Set(["/p/blog", LANE]),
    threads: new Map(initial.map((thread) => [thread.id, thread])),
    settled: [] as string[],
  };
  const change = (id: string, overrides: Partial<OrchestrationV2ThreadShell>) => {
    const threadId = ThreadId.make(id);
    state.threads.set(threadId, { ...state.threads.get(threadId)!, ...overrides });
  };
  const layer = Layer.mergeAll(
    NodeCrypto.layer,
    FileSystem.layerNoop({ exists: (path) => Effect.succeed(state.folders.has(path)) }),
    // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- only the thread list and settling matter here; T3's own tests cover both
    Layer.mock(ProjectionStore.ProjectionStoreV2)({
      getThreadWorktreePaths: () =>
        Effect.succeed(
          [...state.threads.values()].flatMap(({ id, worktreePath }) =>
            worktreePath === null ? [] : [{ threadId: id, worktreePath }],
          ),
        ),
      getShellSnapshot: (options) =>
        Effect.succeed({
          threads: [...state.threads.values()].filter(
            (thread) => thread.worktreePath === options?.worktreePath,
          ),
        } as never),
    }),
    // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- only the thread list and settling matter here; T3's own tests cover both
    Layer.mock(Orchestrator.OrchestratorV2)({
      dispatch: (command) =>
        Effect.sync(() => {
          if (command.type !== "thread.settle") throw new Error(command.type);
          state.settled.push(command.threadId);
          change(command.threadId, { settledOverride: "settled", settledAt: AT });
          return { sequence: 1 } as never;
        }),
    }),
  );
  return { state, change, layer };
}

it.effect("settles every thread of a retired lane, a busy one once it stops", () => {
  const { state, change, layer } = world([
    shell("idle"),
    // The user once took it out of Settled, while the lane still existed.
    shell("reopened-earlier", { settledOverride: "active" }),
    shell("landing", { activeRunId: RunId.make("run"), latestRunId: RunId.make("run") }),
    shell("main", { worktreePath: null }),
    shell("t3-worktree", { worktreePath: "/home/me/.t3/worktrees/blog/x" }),
  ]);
  return Effect.gen(function* () {
    const { sweep } = yield* LaneSettlement.make;
    yield* sweep();
    expect(state.settled).toEqual([]);
    state.folders.delete(LANE);
    yield* sweep();
    expect(state.settled).toEqual(["idle", "reopened-earlier"]);
    change("landing", { activeRunId: null });
    yield* sweep();
    expect(state.settled).toEqual(["idle", "reopened-earlier", "landing"]);
    // Reopened to read or go on: it stays open.
    change("idle", { settledOverride: "active", settledAt: null });
    change("landing", { settledOverride: null, settledAt: null });
    yield* sweep();
    expect(state.settled).toHaveLength(3);
  }).pipe(Effect.provide(layer));
});

it.effect("after a restart, leaves threads reopened from a retired lane alone", () => {
  const { state, layer } = world([shell("reopened", { settledOverride: "active" }), shell("open")]);
  state.folders.delete(LANE);
  return Effect.gen(function* () {
    const { sweep } = yield* LaneSettlement.make;
    yield* sweep();
    expect(state.settled).toEqual(["open"]);
  }).pipe(Effect.provide(layer));
});

it.effect("a missing project folder isn't a retired lane", () => {
  const { state, layer } = world([shell("open")]);
  state.folders.clear();
  return Effect.gen(function* () {
    const { sweep } = yield* LaneSettlement.make;
    yield* sweep();
    expect(state.settled).toEqual([]);
  }).pipe(Effect.provide(layer));
});
