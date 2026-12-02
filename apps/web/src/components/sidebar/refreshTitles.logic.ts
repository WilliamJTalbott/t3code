import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";

/** Whether the thread has a user message its title has not been regenerated from yet. */
export function needsTitleRefresh(
  thread: Pick<EnvironmentThreadShell, "latestUserMessageAt" | "titleRegeneration"> & {
    readonly source: Pick<EnvironmentThreadShell["source"], "lastTitleRegeneration">;
  },
): boolean {
  if (thread.titleRegeneration != null || thread.latestUserMessageAt === null) return false;
  const last = thread.source.lastTitleRegeneration;
  if (last == null || last.status === "failed") return true;
  return Date.parse(thread.latestUserMessageAt) > DateTime.toEpochMillis(last.completedAt);
}
