// Maker fork: a retired lane settles its threads, whoever retired it: T3's own buttons, an agent
// running `lane land`, the terminal or `lane gc`. The lane's folder going away is the only signal
// `lane` leaves, so this watches for that.
import { CommandId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as Cause from "effect/Cause";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";

const LANE_PATH = /^(.*)\/\.lanes\/([^/]+)\/[a-z0-9][a-z0-9-]{0,39}$/;
/** How soon a lane retired outside any thread, such as in a terminal, is noticed. */
const SWEEP_INTERVAL = "30 seconds";

/** The main checkout of the project a lane path belongs to, or null when it isn't a lane. */
function laneMainCheckout(worktreePath: string): string | null {
  const match = LANE_PATH.exec(worktreePath);
  return match ? `${match[1]}/${match[2]}` : null;
}

/**
 * What to do with a thread whose lane is gone. "wait" is for one still busy: a later sweep settles
 * it. "keep" is for one the user reopened after its lane was already gone.
 */
function goneLaneThreadAction(
  thread: Pick<
    OrchestrationV2ThreadShell,
    "settledOverride" | "activeRunId" | "pendingRuntimeRequest" | "lineage"
  >,
  laneSeenLive: boolean,
): "settle" | "wait" | "keep" {
  if (thread.settledOverride === "settled") return "keep";
  // Subagents settle with their parent.
  if (thread.lineage.relationshipToParent === "subagent") return "keep";
  if (thread.settledOverride === "active" && !laneSeenLive) return "keep";
  if (thread.activeRunId !== null || thread.pendingRuntimeRequest !== null) return "wait";
  return "settle";
}

const endsRun = (event: OrchestrationV2DomainEvent) =>
  event.type === "run.updated" &&
  ["completed", "interrupted", "failed", "cancelled"].includes(event.payload.status);

export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const fileSystem = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const seenLive = new Set<string>();
  // Settled once per retirement, so a thread the user reopens to read stays open.
  const handled = new Set<ThreadId>();

  const exists = (path: string) =>
    // An unreadable folder may still be there.
    fileSystem.exists(path).pipe(Effect.orElseSucceed(() => true));

  const settle = Effect.fn("LaneSettlement.settle")(function* (thread: OrchestrationV2ThreadShell) {
    const uuid = yield* random.uuidV4();
    yield* orchestrator.dispatch({
      type: "thread.settle",
      commandId: CommandId.make(`server:lane-settle:${thread.id}:${uuid}`),
      threadId: thread.id,
      ...(thread.latestRunId === null ? {} : { expectedLatestRunId: thread.latestRunId }),
    });
    handled.add(thread.id);
  });

  const sweep = Effect.fn("LaneSettlement.sweep")(
    function* () {
      const lanes = Map.groupBy(
        (yield* projections.getThreadWorktreePaths()).filter(
          (row) => laneMainCheckout(row.worktreePath) !== null,
        ),
        (row) => row.worktreePath,
      );
      for (const [worktreePath, rows] of lanes) {
        if (yield* exists(worktreePath)) {
          seenLive.add(worktreePath);
          for (const row of rows) handled.delete(row.threadId);
          continue;
        }
        if (rows.every((row) => handled.has(row.threadId))) continue;
        // The whole project missing is a moved folder or an unmounted disk, not a retired lane.
        const main = laneMainCheckout(worktreePath);
        if (main === null || !(yield* exists(main))) continue;
        const { threads } = yield* projections.getShellSnapshot({ worktreePath });
        for (const thread of threads) {
          if (handled.has(thread.id)) continue;
          const action = goneLaneThreadAction(thread, seenLive.has(worktreePath));
          if (action === "keep") handled.add(thread.id);
          if (action !== "settle") continue;
          yield* settle(thread).pipe(
            // It got a new message meanwhile; the next sweep looks again.
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterruptsOnly(cause),
              (cause) =>
                Effect.logDebug("settling a retired lane's thread skipped", {
                  threadId: thread.id,
                  cause: Cause.pretty(cause),
                }),
            ),
          );
        }
      }
    },
    Effect.catchCauseIf(
      (cause) => !Cause.hasInterruptsOnly(cause),
      (cause) => Effect.logWarning("lane settlement failed", { cause: Cause.pretty(cause) }),
    ),
  );

  const start = Effect.fn("LaneSettlement.start")(function* () {
    // An agent that retires its own lane is still running then: its thread settles as the run ends.
    const wake = yield* Queue.sliding<void>(1);
    yield* forkParked(
      sweep().pipe(
        Effect.andThen(Queue.take(wake).pipe(Effect.timeoutOption(SWEEP_INTERVAL))),
        Effect.forever,
      ),
    );
    yield* forkParked(
      orchestrator.streamDomainEvents.pipe(
        Stream.filter(endsRun),
        Stream.runForEach(() => Queue.offer(wake, undefined)),
        Effect.catchCause((cause) =>
          Effect.logWarning("lane settlement event stream failed", { cause }),
        ),
      ),
    );
  });

  return { start, sweep };
});
