/* oxlint-disable t3code/no-untranslated-copy -- maker fork: English-only, never sent upstream */
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useState } from "react";

import { m } from "../../i18n/messages";
import { readThreadShell } from "../../state/entities";
import { readEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { titleRegenerationToast } from "../threadTitleRegenerationToast";
import { RefreshIcon } from "../ui/refresh-icon";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { needsTitleRefresh } from "./refreshTitles.logic";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

// Long enough to read the new names in the list before deciding.
const UNDO_TIMEOUT_MS = 20_000;

interface RenamedThread {
  readonly ref: ScopedThreadRef;
  readonly before: string;
  readonly after: string;
}

/** Regenerates the titles of the given threads that have new messages since their last refresh. */
export function SidebarRefreshTitlesButton({
  threads,
}: {
  threads: ReadonlyArray<EnvironmentThreadShell>;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const regenerateTitle = useOrchestrationCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const updateMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });

  const undo = async (renamed: ReadonlyArray<RenamedThread>) => {
    const results = await Promise.all(
      renamed
        // A title changed again since the refresh is newer than what Undo would restore.
        .filter(({ ref, after }) => readThreadShell(ref)?.source.title === after)
        .map(({ ref, before }) =>
          updateMetadata({
            environmentId: ref.environmentId,
            input: { threadId: ref.threadId, title: before },
          }),
        ),
    );
    const failure = results.find(
      (result) => result._tag === "Failure" && !isAtomCommandInterrupted(result),
    );
    if (failure?._tag !== "Failure") return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: "Failed to restore some titles",
        description: thrownErrorMessage(squashAtomCommandFailure(failure), m) ?? undefined,
      }),
    );
  };

  const refresh = async () => {
    const targets = threads.flatMap((listed) => {
      const ref = scopeThreadRef(listed.environmentId, listed.id);
      const thread = readThreadShell(ref);
      return thread !== null &&
        needsTitleRefresh(thread) &&
        readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope)
        ? [{ ref, before: thread.source.title }]
        : [];
    });
    if (targets.length === 0) {
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: "Titles are up to date",
          description: "No thread has new messages since its last refresh.",
        }),
      );
      return;
    }

    setRefreshing(true);
    const results = await Promise.all(
      targets.map(({ ref }) =>
        regenerateTitle({
          environmentId: ref.environmentId,
          input: { threadId: ref.threadId },
        }),
      ),
    );
    setRefreshing(false);

    const renamed = targets.flatMap(({ ref, before }, index): RenamedThread[] => {
      const result = results[index]!;
      if (result._tag !== "Success" || result.value?.status !== "renamed") return [];
      const after = readThreadShell(ref)?.source.title;
      return after === undefined || after === before ? [] : [{ ref, before, after }];
    });
    const problems = titleRegenerationToast(results);
    if (renamed.length === 0) {
      if (problems) toastManager.add(problems);
      return;
    }
    if (problems?.type === "error") toastManager.add(problems);
    const toastId = toastManager.add(
      stackedThreadToast({
        type: "success",
        title: renamed.length === 1 ? "Renamed 1 thread" : `Renamed ${renamed.length} threads`,
        timeout: UNDO_TIMEOUT_MS,
        actionProps: {
          children: "Undo",
          onClick: () => {
            toastManager.close(toastId);
            void undo(renamed);
          },
        },
      }),
    );
  };

  return (
    <SidebarHeaderIconButton
      label="Refresh thread titles"
      aria-busy={refreshing || undefined}
      disabled={refreshing || threads.length === 0}
      onClick={() => void refresh()}
    >
      <RefreshIcon refreshing={refreshing} />
    </SidebarHeaderIconButton>
  );
}
