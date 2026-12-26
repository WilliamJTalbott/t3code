/**
 * Lanes (Maker fork): "Configure lanes…" starts a thread on the main lane whose agent sets up or
 * changes the project's lane recipe with the `lanes` skill. The draft on screen stays as it is.
 */
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { laneConfigurePrompt } from "../lanes";
import { newMessageId, newThreadId } from "../lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "../providerInstances";
import { readProject } from "../state/entities";
import { readEnvironment, readEnvironmentProviders } from "../state/environments";
import { loadProjectLanes } from "../state/lanes";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "../types";

/** The model and permissions a new thread in the project starts with. */
function newThreadDefaults({ environmentId, projectId }: ScopedProjectRef) {
  const serverSettings =
    readEnvironment(environmentId)?.serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS;
  const providers = readEnvironmentProviders(environmentId) ?? [];
  const { settings } = resolveProjectSettings(
    serverSettings,
    projectId,
    readProject({ environmentId, projectId }) ?? undefined,
  );
  const defaultSelection =
    settings.defaultModelSelection ??
    resolveProjectDefaultProviderModelSelection(providers, serverSettings, projectId);
  const resolution = resolveNewThreadModelSelection({
    defaultSelection,
    fallbackSelection: serverSettings.fallbackModelSelection ?? null,
    providers,
    settings: serverSettings,
    projectId,
    now: Date.now(),
  });
  return {
    modelSelection: resolution.fallback ? resolution.selection : defaultSelection,
    runtimeMode: settings.defaultRuntimeMode,
  };
}

export function useConfigureLanes() {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  return async (projectRef: ScopedProjectRef, workspaceRoot: string) => {
    const { environmentId, projectId } = projectRef;
    const fail = (description: string) =>
      toastManager.add({ type: "error", title: gt`Could not configure lanes`, description });
    const { modelSelection, runtimeMode } = newThreadDefaults(projectRef);
    if (!modelSelection) {
      fail(gt`No agent is set up on this machine.`);
      return;
    }
    const list = await loadProjectLanes(environmentId, workspaceRoot);
    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    const title = list?.recipe ? gt`Configure lanes` : gt`Set up lanes`;
    const result = await startThreadTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: laneConfigurePrompt(list?.recipe === true),
          attachments: [],
        },
        modelSelection,
        titleSeed: title,
        runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        bootstrap: {
          createThread: {
            projectId,
            title,
            modelSelection,
            runtimeMode,
            interactionMode: DEFAULT_INTERACTION_MODE,
            branch: null,
            worktreePath: null,
            createdAt,
          },
        },
        createdAt,
      },
    });
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      fail(
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`The thread could not start.`,
      );
      return;
    }
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });
  };
}
