import { CommandId, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import appCss from "../../index.css?inline";
import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { readThreadShell, useProjects, useQuietThreadShells } from "../../state/entities";
import { readEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { makeThreadFixture } from "../../test-fixtures";
import Sidebar from "../Sidebar";
import { SidebarProvider } from "../ui/sidebar";
import { ToastProvider } from "../ui/toast";

vi.mock("../../state/entities", { spy: true });
vi.mock("../../state/session", { spy: true });
vi.mock("../../state/use-orchestration-command", { spy: true });
vi.mock("../../hooks/useHandleNewThread", { spy: true });
vi.mock("./SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

const environmentId = EnvironmentId.make("local");
const projectId = ProjectId.make("web");

function thread(id: string, title: string, refreshedAt: string | null): EnvironmentThreadShell {
  const shell = makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make(id),
    title,
    latestUserMessageAt: "2026-12-01T10:00:00.000Z",
  });
  if (refreshedAt === null) return shell;
  return {
    ...shell,
    source: {
      ...shell.source,
      lastTitleRegeneration: {
        status: "renamed",
        requestId: CommandId.make("earlier"),
        completedAt: DateTime.makeUnsafe(refreshedAt),
      },
    },
  };
}

it("renames threads with new messages and puts the old titles back on Undo", async () => {
  using stack = new DisposableStack();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());

  const live = new Map(
    [
      thread("stale", "Look at this", null),
      thread("edited", "Help with a bug", null),
      thread("fresh", "Sidebar Title Refresh", "2026-12-01T11:00:00.000Z"),
    ].map((shell) => [shell.id, shell]),
  );
  const setTitle = (id: ThreadId, title: string) => {
    const shell = live.get(id)!;
    live.set(id, { ...shell, title, source: { ...shell.source, title } });
  };
  vi.mocked(useProjects).mockReturnValue([
    {
      id: projectId,
      environmentId,
      title: "web",
      workspaceRoot: "/projects/web",
      repositoryIdentity: null,
      defaultModelSelection: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      scripts: [],
    },
  ]);
  vi.mocked(useQuietThreadShells).mockReturnValue([...live.values()]);
  vi.mocked(readThreadShell).mockImplementation((ref) => live.get(ref.threadId) ?? null);
  vi.mocked(readEnvironmentScope).mockReturnValue(true);
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: null,
    defaultProjectFallbackReady: true,
    handleNewThread: vi.fn(),
    routeDraftId: null,
    routeThreadRef: null,
  });
  const regenerate = vi.fn(async ({ input }: { input: { threadId: ThreadId } }) => {
    setTitle(input.threadId, `New ${input.threadId}`);
    return AsyncResult.success({ status: "renamed" });
  });
  const update = vi.fn(async (_: { input: { threadId: ThreadId; title?: string } }) =>
    AsyncResult.success({}),
  );
  vi.mocked(useOrchestrationCommand).mockImplementation(((command: unknown) =>
    command === threadEnvironment.regenerateTitle
      ? regenerate
      : command === threadEnvironment.updateMetadata
        ? update
        : vi.fn()) as unknown as typeof useOrchestrationCommand);

  await using screen = await render(
    <ToastProvider>
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>
    </ToastProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Refresh thread titles" }));

  await expect.element(screen.getByText("Renamed 2 threads")).toBeVisible();
  expect(regenerate.mock.calls.map(([call]) => call.input.threadId).toSorted()).toEqual([
    "edited",
    "stale",
  ]);

  setTitle(ThreadId.make("edited"), "My own name");
  await userEvent.click(screen.getByRole("button", { name: "Undo" }));
  await vi.waitFor(() =>
    expect(update.mock.calls.map(([call]) => call.input)).toEqual([
      { threadId: "stale", title: "Look at this" },
    ]),
  );
});
