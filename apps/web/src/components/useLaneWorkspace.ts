/**
 * Lanes (Maker fork): the workspace menu's lanes, "New lane" and "Configure lanes…". A new thread's
 * lane is made on send (useComposerSend); a started thread moves only through this menu.
 */
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { LaneInfo } from "@t3tools/contracts/lanes";
import { useGT, useMessages } from "gt-react";
import { FolderIcon } from "lucide-react";

import {
  type DraftId,
  readComposerDraftPrompt,
  useComposerDraftStore,
} from "../composerDraftStore";
import { openLaneDialog } from "../laneDialogStore";
import { laneNameFromPrompt, laneOfProject, projectTakesLanes } from "../lanes";
import { setNewLaneName, useNewLaneName } from "../newLaneNameStore";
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
  /** The name given to the lane a new thread will start in. */
  readonly newName: string | null;
  /**
   * Asks for a name. A new thread then runs `startNew`, and its lane is made on send; a started
   * thread's lane is made at once.
   */
  readonly create: (startNew: () => void) => void;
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
  const newName = useNewLaneName(threadId);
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

  const create = (startNew: () => void) => {
    const project = { environmentId, cwd: workspaceRoot, projectId };
    if (isServerThread) {
      openLaneDialog({ kind: "create", ...project, moveThreadId: threadId });
      return;
    }
    const prompt = readComposerDraftPrompt(draftId ?? scopeThreadRef(environmentId, threadId));
    openLaneDialog({
      kind: "name",
      ...project,
      suggestion: newName ?? laneNameFromPrompt(prompt ?? ""),
      onDone: (name) => {
        if (name === null) return;
        setNewLaneName(threadId, name);
        startNew();
      },
    });
  };

  return {
    lanes: list.lanes,
    current,
    pick: (name) => void pick(name),
    newName,
    create,
    configure: () => void configureLanes(scopeProjectRef(environmentId, projectId), workspaceRoot),
  };
}
