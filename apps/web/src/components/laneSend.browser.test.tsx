/** Lanes (Maker fork): what "New lane" and "Configure lanes…" start, over a fake socket. */
import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  LaneCommandError,
  ORCHESTRATION_V2_WS_METHODS,
  ThreadId,
  WS_METHODS,
  type LaneCreateInput,
  type OrchestrationV2ThreadLaunchInput,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { DraftId, readComposerDraftPrompt, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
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

const LANES_DIR = "/workspace/.lanes/render";

function fakeLanes(create: (input: LaneCreateInput) => unknown, recipe: boolean) {
  const answers = [
    answerRpc(WS_METHODS.lanesList, () =>
      Effect.succeed({
        available: true,
        recipe,
        policy: "manual",
        lanesDir: LANES_DIR,
        mainUrl: null,
        lanes: [],
      }),
    ),
    answerRpc(WS_METHODS.lanesCreate, create),
    answerRpc(WS_METHODS.vcsListRefs, () =>
      Effect.succeed({
        refs: [],
        isRepo: true,
        hasPrimaryRemote: false,
        nextCursor: null,
        totalCount: 0,
      }),
    ),
  ];
  return {
    [Symbol.dispose]: () => {
      for (const answer of answers) answer[Symbol.dispose]();
    },
  };
}

function recordLaunches() {
  const calls: OrchestrationV2ThreadLaunchInput[] = [];
  const answer = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    (input: OrchestrationV2ThreadLaunchInput) => {
      calls.push(input);
      return Effect.never;
    },
  );
  return { calls, [Symbol.dispose]: () => answer[Symbol.dispose]() };
}

async function openDraft(slug: string, envMode: "local" | "worktree") {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = DraftId.make(`draft-${slug}`);
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make(`thread-${slug}`),
      envMode,
      workspaceExplicit: true,
    });
  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  return { app, draftId };
}

async function type(text: string) {
  await userEvent.click(page.getByTestId("composer-editor"));
  await cdp().send("Input.insertText", { text });
}

const setupNotice = () => page.getByText("Lanes aren't set up for this project");

it("New lane makes the lane on send and starts the prompt in it", async () => {
  using _environment = installFakeEnvironment([]);
  const created: LaneCreateInput[] = [];
  using _lanes = fakeLanes((input) => {
    created.push(input);
    return Effect.succeed({
      name: "fix-header-nav-2",
      path: `${LANES_DIR}/fix-header-nav-2`,
      branch: "fix-header-nav-2",
      url: null,
    });
  }, true);
  using launch = recordLaunches();
  const { app } = await openDraft("lane-ready", "worktree");
  await using _app = app;
  await expect.element(page.getByText("New lane", { exact: true }).first()).toBeVisible();
  await expect.element(setupNotice()).not.toBeInTheDocument();
  await type("Fix the header nav");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launch.calls).toHaveLength(1), 5_000);
  expect(created).toEqual([{ cwd: "/workspace/render", name: "fix-header-nav", fresh: true }]);
  expect(launch.calls[0]?.workspaceStrategy).toMatchObject({
    type: "existing_worktree",
    worktreePath: `${LANES_DIR}/fix-header-nav-2`,
  });
  expect(launch.calls[0]?.initialMessage?.text).toBe("Fix the header nav");
});

it("New lane without a recipe says so, then starts setup on the main lane", async () => {
  using _environment = installFakeEnvironment([]);
  using _lanes = fakeLanes(
    () => Effect.fail(new LaneCommandError({ failure: "no_recipe", detail: "no lane recipe" })),
    false,
  );
  using launch = recordLaunches();
  const { app } = await openDraft("lane-setup", "worktree");
  await using _app = app;
  await expect.element(setupNotice()).toBeVisible();
  await type("Fix the header nav");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launch.calls).toHaveLength(1), 5_000);
  expect(launch.calls[0]?.workspaceStrategy.type).toBe("root");
  expect(launch.calls[0]?.initialMessage?.text).toMatch(
    /^Lanes aren't set up[\s\S]*`fix-header-nav`[\s\S]*Fix the header nav$/,
  );
});

it("a lane that can't be made keeps the prompt and starts nothing", async () => {
  using _environment = installFakeEnvironment([]);
  using _lanes = fakeLanes(
    () => Effect.fail(new LaneCommandError({ failure: "failed", detail: "lane:setup failed" })),
    true,
  );
  using launch = recordLaunches();
  const { app, draftId } = await openDraft("lane-failed", "worktree");
  await using _app = app;
  await expect.element(page.getByText("New lane", { exact: true }).first()).toBeVisible();
  await type("Fix the header nav");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("lane:setup failed").first()).toBeVisible();
  expect(launch.calls).toHaveLength(0);
  expect(readComposerDraftPrompt(draftId)).toBe("Fix the header nav");
});

it("Configure lanes… starts its own thread and leaves the draft alone", async () => {
  using _environment = installFakeEnvironment([]);
  using _lanes = fakeLanes(() => Effect.never, false);
  using launch = recordLaunches();
  const { app, draftId } = await openDraft("lane-configure", "local");
  await using _app = app;
  await type("Half a thought");
  await userEvent.click(page.getByText("Main lane", { exact: true }).first());
  await expect.element(page.getByText("New lane", { exact: true }).first()).toBeVisible();
  await expect.element(page.getByText("New worktree", { exact: true })).not.toBeInTheDocument();
  await userEvent.click(page.getByText("Configure lanes…"));
  await vi.waitFor(() => expect(launch.calls).toHaveLength(1), 5_000);
  expect(launch.calls[0]?.initialMessage?.text).toMatch(/^Set up lanes for this project/);
  expect(launch.calls[0]?.workspaceStrategy.type).toBe("root");
  expect(readComposerDraftPrompt(draftId)).toBe("Half a thought");
});
