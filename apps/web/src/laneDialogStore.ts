/**
 * Lanes (Maker fork): what opens the lane dialogs, kept apart from the dialogs themselves so menus
 * can offer lane actions without loading the dialog UI.
 */
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, LaneCreateResult, LaneInfo, ThreadId } from "@t3tools/contracts";
import { create } from "zustand";

import { isLanePath } from "./lanes";
import { randomUUID } from "./lib/utils";
import { readProject } from "./state/entities";
import { readProjectLanes } from "./state/lanes";

export type LaneDialogRequest =
  | {
      readonly kind: "create";
      readonly environmentId: EnvironmentId;
      /** The project's main checkout. */
      readonly cwd: string;
      readonly suggestion?: string;
      /** A started thread to move into the new lane. */
      readonly moveThreadId?: ThreadId;
      /** Runs once the lane exists; a message it returns is shown as the failure. */
      readonly onCreated?: (lane: LaneCreateResult) => Promise<string | null> | string | null;
    }
  | {
      readonly kind: "retire" | "land";
      readonly environmentId: EnvironmentId;
      readonly cwd: string;
      readonly lane: LaneInfo;
      /** How `lane land` lands in this project: squash, rebase or pr. */
      readonly landMode: string;
      readonly threads: readonly EnvironmentThreadShell[];
    };

type Open = LaneDialogRequest & { readonly key: string };

export const useLaneDialogRequest = create<{ request: Open | null }>(() => ({ request: null }));

export function openLaneDialog(request: LaneDialogRequest) {
  useLaneDialogRequest.setState({ request: { ...request, key: randomUUID() } });
}

export function closeLaneDialog(request: Open) {
  if (useLaneDialogRequest.getState().request === request)
    useLaneDialogRequest.setState({ request: null });
}

type LaneMoveCandidate = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "projectId" | "title" | "worktreePath" | "lineage"
>;

/** The project root a started thread could make a lane from, or null when it can't. */
export function laneProjectRootForThread(thread: LaneMoveCandidate): string | null {
  if (thread.lineage.relationshipToParent === "subagent") return null;
  if (isLanePath(thread.worktreePath)) return null;
  const project = readProject(scopeProjectRef(thread.environmentId, thread.projectId));
  if (!project || project.isScratch || !project.workspaceRoot) return null;
  // Only once the project's machine has said it runs `lane` and the project has a recipe:
  // opening the thread or a lane group reads that.
  const known = readProjectLanes(thread.environmentId, project.workspaceRoot);
  if (!known?.available || !known.recipe) return null;
  return project.workspaceRoot;
}

/** "Create lane…" in a thread's menu: makes a lane and moves the thread into it. */
export function openCreateLaneForThread(thread: LaneMoveCandidate) {
  const cwd = laneProjectRootForThread(thread);
  if (!cwd) return;
  openLaneDialog({
    kind: "create",
    environmentId: thread.environmentId,
    cwd,
    suggestion: thread.title,
    moveThreadId: thread.id,
  });
}
