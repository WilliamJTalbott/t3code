import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";

import { startNewThreadFromContext } from "./chatThreadActions";

const environmentId = "env" as EnvironmentId;
const projectId = "proj" as ProjectId;

describe("startNewThreadFromContext", () => {
  it("starts a thread from a lane in the same lane", async () => {
    const handleNewThread = vi.fn(async () => null);
    const lanePath = "/p/.lanes/blog/new-header";
    await startNewThreadFromContext({
      activeThread: { environmentId, projectId, worktreePath: lanePath },
      activeDraftThread: null,
      defaultProjectRef: null,
      handleNewThread,
    });
    expect(handleNewThread).toHaveBeenCalledWith(
      { environmentId, projectId },
      { worktreePath: lanePath, branch: "new-header", envMode: "worktree" },
    );
  });

  it("starts a thread from elsewhere with the project's defaults", async () => {
    const handleNewThread = vi.fn(async () => null);
    await startNewThreadFromContext({
      activeThread: { environmentId, projectId, worktreePath: "/p/.t3/worktrees/x" },
      activeDraftThread: null,
      defaultProjectRef: null,
      handleNewThread,
    });
    expect(handleNewThread).toHaveBeenCalledWith({ environmentId, projectId });
  });
});
