/* oxlint-disable t3code/no-mock-soup-in-tests -- maker fork: spies on the state hooks, never sent upstream */
import { CommandId, EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { useEnvironmentsWithScope } from "../../state/session";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { makeThreadFixture } from "../../test-fixtures";
import { SidebarProvider } from "../ui/sidebar";
import { ToastProvider } from "../ui/toast";
import { SidebarRefreshTitlesButton } from "./SidebarRefreshTitlesButton";

vi.mock("../../state/environments", { spy: true });
vi.mock("../../state/session", { spy: true });
vi.mock("../../state/use-orchestration-command", { spy: true });

const local = EnvironmentId.make("local");
const offline = EnvironmentId.make("offline");

function thread(id: string, refreshed: boolean, environmentId = local): EnvironmentThreadShell {
  const shell = makeThreadFixture({
    environmentId,
    id: ThreadId.make(id),
    latestUserMessageAt: "2026-12-01T10:00:00.000Z",
  });
  if (!refreshed) return shell;
  const lastTitleRegeneration = {
    status: "renamed" as const,
    requestId: CommandId.make("earlier"),
    completedAt: DateTime.makeUnsafe("2026-12-01T11:00:00.000Z"),
  };
  return { ...shell, source: { ...shell.source, lastTitleRegeneration } };
}

function setup(outcome: { status: string; message?: string }) {
  const regenerate = vi.fn(async (_: { input: { threadId: ThreadId } }) =>
    AsyncResult.success(outcome),
  );
  vi.mocked(useConnectedEnvironmentIds).mockReturnValue([local]);
  vi.mocked(useEnvironmentsWithScope).mockReturnValue(new Set([local]));
  vi.mocked(useOrchestrationCommand).mockReturnValue(
    regenerate as unknown as ReturnType<typeof useOrchestrationCommand>,
  );
  return regenerate;
}

const button = (threads: ReadonlyArray<EnvironmentThreadShell>) => (
  <ToastProvider>
    <SidebarProvider>
      <SidebarRefreshTitlesButton threads={threads} />
    </SidebarProvider>
  </ToastProvider>
);

it("regenerates only reachable threads with new messages, and reports failures", async () => {
  const regenerate = setup({ status: "failed", message: "No model" });
  await using screen = await render(
    button([thread("stale", false), thread("fresh", true), thread("away", false, offline)]),
  );
  await userEvent.click(screen.getByRole("button", { name: "Refresh thread titles" }));
  await expect.element(screen.getByText("No model")).toBeVisible();
  expect(regenerate.mock.calls.map(([call]) => call.input.threadId)).toEqual(["stale"]);
});

it("is disabled when every title is up to date", async () => {
  setup({ status: "renamed" });
  await using screen = await render(
    button([thread("fresh", true), thread("away", false, offline)]),
  );
  await expect
    .element(screen.getByRole("button", { name: "Refresh thread titles" }))
    .toBeDisabled();
});
