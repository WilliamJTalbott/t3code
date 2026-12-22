/**
 * Lanes (Maker fork): the workspace menu's lanes, "New lane" and "Configure lanes…". A new thread's
 * lane is made on send (useComposerSend); a started thread moves only through this menu.
 */
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, LaneInfo, ProjectId, ThreadId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { FolderIcon } from "lucide-react";

import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { openLaneDialog } from "../laneDialogStore";
import { laneOfProject, projectTakesLanes } from "../lanes";
import { useProjectLanes } from "../state/lanes";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { toastManager } from "./ui/toast";
import { useConfigureLanes } from "../hooks/useConfigureLanes";

/** A lane is a folder of its own. */
export const LaneIcon = FolderIcon;

/** A workspace menu value that picks the lane `name`. */
export const laneMenuValue = (name: string) => `lane:${name}`;
export const NEW_LANE_MENU_VALUE = "worktree";
export const CONFIGURE_LANES_MENU_VALUE = "configure-lanes";
export const laneOfMenuValue = (value: string) =>
  value.startsWith("lane:") ? value.slice("lane:".length) : null;

export interface LaneWorkspace {
  readonly lanes: readonly LaneInfo[];
  /** The lane the thread is in; null for main (the project root). */
  readonly current: string | null;
  readonly pick: (name: string | null) => void;
  /** Null for a new thread, whose lane is made on send. */
  readonly create: (() => void) | null;
  readonly configure: () => void;
}

/** Null where lanes can't be made (no git, no `lane`), or when the thread is in another worktree. */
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
  const configureLanes = useConfigureLanes();
  const setDraftThreadContext = useComposerDraftStore((store) => store.setDraftThreadContext);
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });

  if (!workspaceRoot || !projectTakesLanes(list, workspaceRoot)) return null;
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
      projectId,
      moveThreadId: threadId,
    });

  return {
    lanes: list.lanes,
    current,
    pick: (name) => void pick(name),
    create: isServerThread ? create : null,
    configure: () => void configureLanes(scopeProjectRef(environmentId, projectId), workspaceRoot),
  };
}
