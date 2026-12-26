/**
 * Lanes (Maker fork): the name the user gave a new thread's lane, kept until its first message
 * makes the lane. By thread id, and saved like the draft it belongs to.
 */
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

/** Names of drafts that were dropped are never cleared, so only the newest are kept. */
const MAX_NAMES = 50;

const useNewLaneNameStore = create<{ readonly names: Readonly<Record<string, string>> }>()(
  persist(() => ({ names: {} }), {
    name: "t3code:new-lane-names:v1",
    storage: createJSONStorage(() =>
      resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
    ),
  }),
);

export function useNewLaneName(threadId: ThreadId): string | null {
  return useNewLaneNameStore((state) => state.names[threadId] ?? null);
}

export function readNewLaneName(threadId: ThreadId): string | null {
  return useNewLaneNameStore.getState().names[threadId] ?? null;
}

export function setNewLaneName(threadId: ThreadId, name: string | null): void {
  useNewLaneNameStore.setState(({ names }) => {
    const others = Object.entries(names).filter(([id]) => id !== threadId);
    return {
      names: Object.fromEntries(
        name === null ? others : [...others.slice(1 - MAX_NAMES), [threadId, name]],
      ),
    };
  });
}
