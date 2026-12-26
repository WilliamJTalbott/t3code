/** Lanes (Maker fork): what "Land lane…" does with a lane as an agent leaves it, over a fake socket. */
import {
  LaneCommandError,
  type LaneLandInput,
  type LaneLandResult,
} from "@t3tools/contracts/lanes";
import type { OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { openLaneDialog } from "~/laneDialogStore";
import { getRouter } from "~/router";
import { readThreadShells } from "~/state/entities";
import {
  ENVIRONMENT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the socket is the only fake layer, as in ChatView.browser.test
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

async function openLand(slug: string, land: (input: LaneLandInput) => unknown) {
  const environment = installFakeEnvironment([threadWithHistory(slug, 1)], {
    acceptCommands: true,
  });
  const answer = answerRpc(WS_METHODS.lanesLand, land);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/"] }));
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  await vi.waitFor(
    () => expect(readThreadShells().some(({ id }) => id === slug)).toBe(true),
    5_000,
  );
  openLaneDialog({
    kind: "land",
    environmentId: ENVIRONMENT_ID,
    cwd: "/workspace/render",
    landMode: "squash",
    lane: {
      name: slug,
      path: `/workspace/.lanes/render/${slug}`,
      branch: slug,
      changes: 3,
      ahead: 0,
      behind: 0,
      pr: null,
      idleDays: 0,
      url: null,
      ready: false,
      retire: "kept:changes",
    },
    threads: readThreadShells().filter(({ id }) => id === slug),
  });
  return {
    async [Symbol.asyncDispose]() {
      await app[Symbol.asyncDispose]();
      answer[Symbol.dispose]();
      environment[Symbol.dispose]();
    },
  };
}

const landButton = () => page.getByRole("button", { name: "Land lane" });
const commandsOf = (type: OrchestrationV2Command["type"]) =>
  dispatchedCommands().filter((command) => command.type === type);

it("lands uncommitted work without holding the app, then settles the lane's threads", async () => {
  const calls: LaneLandInput[] = [];
  let finish: (result: LaneLandResult) => void = () => undefined;
  await using _app = await openLand("tidy", (input) => {
    calls.push(input);
    return Effect.promise(
      () =>
        new Promise<LaneLandResult>((resolve) => {
          finish = resolve;
        }),
    );
  });
  await expect
    .element(page.getByText("Uncommitted files, committed as part of it: 3."))
    .toBeVisible();
  await userEvent.fill(page.getByLabelText("Commit message"), "Tidy the docs");
  await userEvent.click(landButton());
  await expect.element(page.getByText("Landing tidy…").first()).toBeVisible();
  await expect.element(landButton()).not.toBeInTheDocument();
  await vi.waitFor(() => expect(calls).toHaveLength(1), 5_000);
  expect(calls[0]?.message).toBe("Tidy the docs");
  finish({
    outcome: "landed",
    prUrl: null,
    detail: "landed tidy in main (5df1f10, squash)",
    notice: "kept main's edits to a.txt in its git stash",
  });
  await expect.element(page.getByText("Lane tidy landed").first()).toBeVisible();
  await expect.element(page.getByText(/kept main's edits to a.txt/).first()).toBeVisible();
  await vi.waitFor(() => expect(commandsOf("thread.settle")).toHaveLength(1), 5_000);
});

it("hands a landing that stopped to the lane's thread", async () => {
  await using _app = await openLand("clash", () =>
    Effect.fail(
      new LaneCommandError({ failure: "conflicts", detail: "stopped on conflicts in: a.txt" }),
    ),
  );
  await userEvent.click(landButton());
  await expect
    .element(page.getByText("clash's agent is finishing the landing").first())
    .toBeVisible();
  const [sent] = commandsOf("message.dispatch");
  expect(sent).toMatchObject({ threadId: "clash" });
  expect(JSON.stringify(sent)).toMatch(/finish landing it[\s\S]*stopped on conflicts in: a.txt/);
  expect(commandsOf("thread.settle")).toHaveLength(0);
});

it("a landing no agent can fix says why", async () => {
  await using _app = await openLand("stuck", () =>
    Effect.fail(
      new LaneCommandError({ failure: "main_busy", detail: "main and origin/main have diverged" }),
    ),
  );
  await userEvent.click(landButton());
  await expect.element(page.getByText("stuck didn't land").first()).toBeVisible();
  await expect.element(page.getByText("main and origin/main have diverged").first()).toBeVisible();
  expect(commandsOf("message.dispatch")).toHaveLength(0);
});
