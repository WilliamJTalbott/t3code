/* oxlint-disable t3code/no-untranslated-copy -- maker fork: English-only, never sent upstream */
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { useMessages } from "gt-react";
import { useState } from "react";

import { useConnectedEnvironmentIds } from "../../state/environments";
import { useEnvironmentsWithScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { titleRegenerationToast } from "../threadTitleRegenerationToast";
import { RefreshIcon } from "../ui/refresh-icon";
import { toastManager } from "../ui/toast";
import { needsTitleRefresh } from "./refreshTitles.logic";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

/** Regenerates the titles of the given threads that have new messages since their last refresh. */
export function SidebarRefreshTitlesButton({
  threads,
}: {
  threads: ReadonlyArray<EnvironmentThreadShell>;
}) {
  const messages = useMessages();
  const [refreshing, setRefreshing] = useState(false);
  const operable = useEnvironmentsWithScope(
    useConnectedEnvironmentIds().map((environmentId) => ({ environmentId })),
    AuthOrchestrationOperateScope,
  );
  const regenerateTitle = useOrchestrationCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const targets = threads.filter(
    (thread) => operable.has(thread.environmentId) && needsTitleRefresh(thread),
  );

  const refresh = async () => {
    setRefreshing(true);
    const results = await Promise.all(
      targets.map((thread) =>
        regenerateTitle({
          environmentId: thread.environmentId,
          input: { threadId: thread.id },
        }),
      ),
    );
    setRefreshing(false);
    // The new names show in the list, so only failures need a message.
    const toast = titleRegenerationToast(results, messages);
    if (toast?.type === "error") toastManager.add(toast);
  };

  return (
    <SidebarHeaderIconButton
      label="Refresh thread titles"
      aria-busy={refreshing || undefined}
      disabled={refreshing || targets.length === 0}
      onClick={() => void refresh()}
    >
      <RefreshIcon refreshing={refreshing} />
    </SidebarHeaderIconButton>
  );
}
