import { ComposerSelectControl } from "./chat/ComposerControl";
import { ComposerContextLabel } from "./ComposerContextLabel";
import {
  FolderGit2Icon,
  FolderGitIcon,
  FolderIcon,
  PlusIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { memo, type MouseEvent as ReactMouseEvent } from "react";
import { T, useGT, useMessages } from "gt-react";

import {
  resolveCurrentWorkspaceLabel,
  resolveEnvModeLabel,
  resolveLockedWorkspaceLabel,
  type EnvMode,
} from "./BranchToolbar.logic";
import { useComposerMenuProps } from "./chat/composerEventScope";
import { PreviousWorktreeItemContent } from "./PreviousWorktreeItemContent";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectSeparator,
  SelectValue,
} from "./ui/select";
import { useAtomValue } from "@effect/atom-react";
import { shortcutLabelForCommand } from "../keybindings";
import { primaryServerKeybindingsAtom } from "../state/server";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import {
  CONFIGURE_LANES_MENU_VALUE,
  LaneIcon,
  type LaneWorkspace,
  laneMenuValue,
  laneOfMenuValue,
  NEW_LANE_MENU_VALUE,
} from "./useLaneWorkspace";

const PREVIOUS_WORKTREE_SELECT_VALUE = "previous-worktree";

interface BranchToolbarEnvModeSelectorProps {
  forceNewWorktree?: boolean;
  envLocked: boolean;
  effectiveEnvMode: EnvMode;
  activeWorktreePath: string | null;
  onEnvModeChange: (mode: EnvMode) => void;
  previousWorktreeLabel?: string | null;
  previousWorktreeBranch?: string | null;
  onUsePreviousWorktree?: () => void;
  /** The project's lanes, shown in place of "Current checkout"; null without lanes. */
  lanes?: LaneWorkspace | null;
}

export const BranchToolbarEnvModeSelector = memo(function BranchToolbarEnvModeSelector({
  forceNewWorktree = false,
  envLocked,
  effectiveEnvMode,
  activeWorktreePath,
  onEnvModeChange,
  previousWorktreeLabel,
  previousWorktreeBranch = null,
  onUsePreviousWorktree,
  lanes = null,
}: BranchToolbarEnvModeSelectorProps) {
  const gt = useGT();
  const m = useMessages();
  const composerFloatingLayerProps = useComposerMenuProps();
  const shortcutLabel = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "composer.workspace",
  );
  const showPreviousWorktree = Boolean(previousWorktreeLabel && onUsePreviousWorktree);
  const mainLaneLabel = gt`Main lane`;
  // Picking it again renames the lane.
  const newLaneLabel =
    lanes?.newName && !lanes.current && effectiveEnvMode === "worktree"
      ? gt`New lane: ${lanes.newName}`
      : gt`New lane`;
  // In a lane, or on main with lanes: name the lane, not the checkout.
  const laneLabel =
    lanes && !forceNewWorktree
      ? (lanes.current ?? (effectiveEnvMode === "local" ? mainLaneLabel : newLaneLabel))
      : null;
  const selectValue = lanes?.current ? laneMenuValue(lanes.current) : effectiveEnvMode;
  const envModeItems = [
    {
      value: "local",
      label: lanes ? mainLaneLabel : resolveCurrentWorkspaceLabel(activeWorktreePath, m),
    },
    ...(lanes?.lanes ?? []).map((lane) => ({ value: laneMenuValue(lane.name), label: lane.name })),
    { value: "worktree", label: lanes ? newLaneLabel : resolveEnvModeLabel("worktree", m) },
    ...(!lanes && showPreviousWorktree && previousWorktreeLabel
      ? [{ value: PREVIOUS_WORKTREE_SELECT_VALUE, label: previousWorktreeLabel }]
      : []),
  ];

  const stopContextMenuMouseDown = (event: ReactMouseEvent) => {
    if (event.button !== 0 || event.ctrlKey) {
      event.stopPropagation();
    }
  };

  if (forceNewWorktree || (envLocked && !lanes)) {
    const lockedRow = (
      <span
        className="inline-flex h-7 min-w-0 items-center gap-1.5 border border-transparent px-1.75 font-normal text-muted-foreground/70 text-sm sm:h-6 sm:text-xs"
        data-composer-context-control
      >
        {laneLabel ? (
          <LaneIcon className="size-3" />
        ) : activeWorktreePath ? (
          <FolderGitIcon className="size-3" />
        ) : effectiveEnvMode === "worktree" ? (
          <FolderGit2Icon className="size-3" />
        ) : (
          <FolderIcon className="size-3" />
        )}
        <ComposerContextLabel>
          <bdi dir="ltr">
            {forceNewWorktree
              ? resolveEnvModeLabel("worktree", m)
              : (laneLabel ?? resolveLockedWorkspaceLabel(activeWorktreePath, effectiveEnvMode, m))}
          </bdi>
        </ComposerContextLabel>
      </span>
    );

    return (
      <SharedTooltipTrigger
        render={lockedRow}
        label={
          forceNewWorktree ? (
            gt`Each model starts in its own worktree.`
          ) : activeWorktreePath ? (
            <bdi dir="ltr">{activeWorktreePath}</bdi>
          ) : (
            resolveLockedWorkspaceLabel(activeWorktreePath, effectiveEnvMode, m)
          )
        }
      />
    );
  }

  return (
    <Select
      modal={false}
      value={selectValue}
      onValueChange={(value: string | null) => {
        if (value === null) return;
        if (value === NEW_LANE_MENU_VALUE && lanes) {
          lanes.create(() => onEnvModeChange("worktree"));
          return;
        }
        if (value === selectValue) return;
        if (value === CONFIGURE_LANES_MENU_VALUE) {
          lanes?.configure();
          return;
        }
        const lane = laneOfMenuValue(value);
        if (lane !== null) {
          lanes?.pick(lane);
          return;
        }
        if (lanes?.current && value === "local") {
          lanes.pick(null);
          return;
        }
        if (value === PREVIOUS_WORKTREE_SELECT_VALUE) {
          onUsePreviousWorktree?.();
          return;
        }
        onEnvModeChange(value as EnvMode);
      }}
      items={envModeItems}
    >
      <SharedTooltipTrigger
        render={
          <ComposerSelectControl
            size="xs"
            className="min-w-0 shrink"
            aria-label={gt`Workspace`}
            data-composer-shortcut="composer.workspace"
            data-composer-context-control
            onMouseDownCapture={stopContextMenuMouseDown}
          />
        }
        label={
          <>
            {laneLabel ??
              (effectiveEnvMode === "worktree"
                ? resolveEnvModeLabel("worktree", m)
                : resolveCurrentWorkspaceLabel(activeWorktreePath, m))}
            {shortcutLabel ? ` · ${shortcutLabel}` : null}
          </>
        }
      >
        {laneLabel ? (
          <LaneIcon className="size-3" />
        ) : effectiveEnvMode === "worktree" ? (
          <FolderGit2Icon className="size-3" />
        ) : activeWorktreePath ? (
          <FolderGitIcon className="size-3" />
        ) : (
          <FolderIcon className="size-3" />
        )}
        <ComposerContextLabel>
          <SelectValue />
        </ComposerContextLabel>
      </SharedTooltipTrigger>
      <SelectPopup
        alignItemWithTrigger={false}
        {...composerFloatingLayerProps}
        className={showPreviousWorktree ? "w-[min(21rem,calc(100vw-2rem))]" : undefined}
      >
        {lanes ? (
          <SelectGroup>
            <SelectGroupLabel>
              <T>Lanes</T>
            </SelectGroupLabel>
            <SelectItem value="local">
              <span className="inline-flex items-center gap-1.5">
                <LaneIcon className="size-3" />
                {mainLaneLabel}
              </span>
            </SelectItem>
            {lanes.lanes.map((lane) => (
              <SelectItem key={lane.name} value={laneMenuValue(lane.name)}>
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <LaneIcon className="size-3" />
                  <span className="min-w-0 truncate">{lane.name}</span>
                  {lane.changes > 0 ? (
                    <span className="text-muted-foreground text-xs">±{lane.changes}</span>
                  ) : null}
                </span>
              </SelectItem>
            ))}
            <SelectItem value={NEW_LANE_MENU_VALUE}>
              <span className="inline-flex items-center gap-1.5">
                <PlusIcon className="size-3" />
                {newLaneLabel}
              </span>
            </SelectItem>
            <SelectSeparator />
            <SelectItem value={CONFIGURE_LANES_MENU_VALUE}>
              <span className="inline-flex items-center gap-1.5">
                <SlidersHorizontalIcon className="size-3" />
                <T>Configure lanes…</T>
              </span>
            </SelectItem>
          </SelectGroup>
        ) : (
          // Lanes take the place of T3's own worktrees.
          <SelectGroup>
            <SelectGroupLabel>
              <T>Workspace</T>
            </SelectGroupLabel>
            <SelectItem value="local" disabled={envLocked}>
              <span className="inline-flex items-center gap-1.5">
                {activeWorktreePath ? (
                  <FolderGitIcon className="size-3" />
                ) : (
                  <FolderIcon className="size-3" />
                )}
                {resolveCurrentWorkspaceLabel(activeWorktreePath, m)}
              </span>
            </SelectItem>
            <SelectItem value="worktree" disabled={envLocked}>
              <span className="inline-flex items-center gap-1.5">
                <FolderGit2Icon className="size-3" />
                {resolveEnvModeLabel("worktree", m)}
              </span>
            </SelectItem>
            {showPreviousWorktree && previousWorktreeLabel ? (
              <SelectItem value={PREVIOUS_WORKTREE_SELECT_VALUE}>
                <PreviousWorktreeItemContent branch={previousWorktreeBranch} />
              </SelectItem>
            ) : null}
          </SelectGroup>
        )}
      </SelectPopup>
    </Select>
  );
});
