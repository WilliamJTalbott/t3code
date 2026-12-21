/**
 * Lanes (Maker fork): lanes as workspaces. The composer's workspace menu lists a project's lanes
 * beside its current checkout (the main lane) and offers "Create lane…", for projects the `lane`
 * command knows. A new thread can start in any lane; a started thread moves to a lane only
 * through a lane picked there or an explicit "Create lane…".
 */
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type {
  EnvironmentId,
  LaneCreateResult,
  LaneInfo,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { TrainTrackIcon } from "lucide-react";

import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { openLaneDialog } from "../laneDialogStore";
import { laneOfProject } from "../lanes";
import { useProjectLanes } from "../state/lanes";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { toastManager } from "./ui/toast";

/** Lanes run side by side, like tracks. */
export const LaneIcon = TrainTrackIcon;

/** A workspace menu value that picks the lane `name`. */
export const laneMenuValue = (name: string) => `lane:${name}`;
export const CREATE_LANE_MENU_VALUE = "create-lane";
export const laneOfMenuValue = (value: string) =>
  value.startsWith("lane:") ? value.slice("lane:".length) : null;

export interface LaneWorkspace {
  readonly lanes: readonly LaneInfo[];
  /** The lane the thread is in; null for main (the project root). */
  readonly current: string | null;
  readonly pick: (name: string | null) => void;
  readonly create: () => void;
}

/** Null when the project has no lane recipe and no lanes, or the thread is in another worktree. */
export function useLaneWorkspace({
  environmentId,
  threadId,
  draftId,
  projectId,
  workspaceRoot,
  worktreePath,
  isServerThread,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  draftId?: DraftId | undefined;
  projectId: ProjectId;
  workspaceRoot: string | null;
  worktreePath: string | null;
  isServerThread: boolean;
}): LaneWorkspace | null {
  const gt = useGT();
  const m = useMessages();
  const { list } = useProjectLanes(environmentId, workspaceRoot);
  const setDraftThreadContext = useComposerDraftStore((store) => store.setDraftThreadContext);
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });

  if (!workspaceRoot || !list?.available || (!list.recipe && list.lanes.length === 0)) return null;
  const current = laneOfProject(worktreePath, workspaceRoot);
  // A thread in an ordinary worktree keeps the menu it had.
  if (worktreePath !== null && current === null) return null;

  /** Points this thread at a lane (or main); null on success, else why it failed. */
  const moveTo = async (lane: { path: string; branch: string } | null): Promise<string | null> => {
    if (!isServerThread) {
      setDraftThreadContext(draftId ?? scopeThreadRef(environmentId, threadId), {
        branch: lane?.branch ?? null,
        worktreePath: lane?.path ?? null,
        envMode: lane ? "worktree" : "local",
        workspaceExplicit: true,
        projectRef: scopeProjectRef(environmentId, projectId),
      });
      return null;
    }
    const result = await updateThreadMetadata({
      environmentId,
      input: { threadId, worktreePath: lane?.path ?? null, branch: lane?.branch ?? null },
    });
    if (result._tag === "Success") return null;
    return (
      thrownErrorMessage(squashAtomCommandFailure(result), m) ??
      gt`The thread could not move. It can't while a turn is running.`
    );
  };

  const pick = async (name: string | null) => {
    if (name === current) return;
    const lane = name === null ? null : list.lanes.find((l) => l.name === name);
    if (lane === undefined) return;
    const failure = await moveTo(lane);
    if (failure)
      toastManager.add({ type: "error", title: gt`Could not move`, description: failure });
  };

  const create = () =>
    openLaneDialog({
      kind: "create",
      environmentId,
      cwd: workspaceRoot,
      ...(isServerThread
        ? { moveThreadId: threadId }
        : { onCreated: (lane: LaneCreateResult) => moveTo(lane) }),
    });

  return {
    lanes: list.lanes,
    current,
    pick: (name) => void pick(name),
    create,
  };
}
