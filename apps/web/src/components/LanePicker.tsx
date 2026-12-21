/**
 * Lanes (Maker fork): the composer's lane picker. It shows only for a project the `lane` command
 * knows (a lane recipe, or lanes already made). A new thread can start in main or any lane; a
 * started thread moves to a lane only through an explicit "Create lane…" or a lane picked here.
 */
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, LaneCreateResult, ProjectId, ThreadId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { GitBranchIcon, GitBranchPlusIcon } from "lucide-react";
import { memo } from "react";

import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { laneOfProject } from "../lanes";
import { useProjectLanes } from "../state/lanes";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { ComposerControl } from "./chat/ComposerControl";
import { useComposerMenuProps } from "./chat/composerEventScope";
import { ComposerContextLabel } from "./ComposerContextLabel";
import { openLaneDialog } from "../laneDialogStore";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "./ui/menu";
import { toastManager } from "./ui/toast";

const MAIN = "\u0000main";

export const LanePicker = memo(function LanePicker({
  environmentId,
  threadId,
  draftId,
  projectId,
  workspaceRoot,
  worktreePath,
  isServerThread,
  locked,
  threadTitle,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  draftId?: DraftId | undefined;
  projectId: ProjectId;
  workspaceRoot: string;
  worktreePath: string | null;
  isServerThread: boolean;
  locked: boolean;
  threadTitle?: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const composerFloatingLayerProps = useComposerMenuProps();
  const { list } = useProjectLanes(environmentId, workspaceRoot);
  const setDraftThreadContext = useComposerDraftStore((store) => store.setDraftThreadContext);
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });

  if (!list?.available || (!list.recipe && list.lanes.length === 0)) return null;
  const current = laneOfProject(worktreePath, workspaceRoot);
  // A thread elsewhere (an ordinary worktree) keeps its own picker; this one only reads it.
  const elsewhere = worktreePath !== null && current === null;
  if (elsewhere && isServerThread) return null;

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

  const pick = async (value: string) => {
    if (value === (current ?? MAIN)) return;
    const lane = value === MAIN ? null : list.lanes.find((l) => l.name === value);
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
      ...(threadTitle ? { suggestion: threadTitle } : {}),
      ...(isServerThread
        ? { moveThreadId: threadId }
        : { onCreated: (lane: LaneCreateResult) => moveTo(lane) }),
    });

  const label = current ?? (elsewhere ? gt`Other worktree` : gt`main`);

  return (
    <Menu>
      <MenuTrigger
        render={<ComposerControl size="xs" />}
        className="min-w-0 max-w-[30%] flex-initial justify-start"
        aria-label={gt`Lane`}
        disabled={locked}
        data-composer-context-control
      >
        <GitBranchIcon className="size-3" />
        <ComposerContextLabel>{label}</ComposerContextLabel>
      </MenuTrigger>
      <MenuPopup align="start" side="top" {...composerFloatingLayerProps}>
        <MenuGroup>
          <MenuGroupLabel>
            <T>Lane</T>
          </MenuGroupLabel>
          <MenuRadioGroup
            value={current ?? (elsewhere ? "" : MAIN)}
            onValueChange={(value) => void pick(String(value))}
          >
            <MenuRadioItem value={MAIN} closeOnClick>
              <span className="min-w-0 truncate">
                <T>main</T>
              </span>
            </MenuRadioItem>
            {list.lanes.map((lane) => (
              <MenuRadioItem key={lane.name} value={lane.name} closeOnClick>
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="min-w-0 truncate">{lane.name}</span>
                  {lane.changes > 0 ? (
                    <span className="text-muted-foreground text-xs">±{lane.changes}</span>
                  ) : null}
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuItem onClick={create}>
          <span className="flex min-w-0 items-center gap-1.5">
            <GitBranchPlusIcon className="size-3" />
            <T>Create lane…</T>
          </span>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
});
