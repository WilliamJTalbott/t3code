/**
 * Lanes (Maker fork): says, before sending, that "New lane" will set lanes up first because the
 * project has no lane recipe yet.
 */
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { FolderCogIcon } from "lucide-react";

import { projectTakesLanes } from "../../lanes";
import { useProjectLanes } from "../../state/lanes";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

const NONE: ReadonlyArray<ComposerBannerStackItem> = [];

export function useLaneSetupBannerItems({
  environmentId,
  projectId,
  workspaceRoot,
  startsNewLane,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  workspaceRoot: string | null;
  /** The next message starts in a new worktree, which a project that takes lanes makes a lane. */
  startsNewLane: boolean;
}): ReadonlyArray<ComposerBannerStackItem> {
  const gt = useGT();
  const { list } = useProjectLanes(environmentId, startsNewLane ? workspaceRoot : null);
  if (!startsNewLane || !projectTakesLanes(list, workspaceRoot) || list.recipe) return NONE;
  return [
    {
      id: `lane-setup:${projectId}`,
      variant: "info",
      icon: <FolderCogIcon />,
      title: gt`Lanes aren't set up for this project`,
      description: gt`Sending sets them up first. Your prompt waits in the thread.`,
    },
  ];
}
