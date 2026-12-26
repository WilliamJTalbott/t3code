import { CommandId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { needsTitleRefresh } from "./refreshTitles.logic";

const thread = (
  latestUserMessageAt: string | null,
  last?: { status: "renamed" | "unchanged" | "failed"; at: string },
) => ({
  latestUserMessageAt,
  titleRegeneration: null,
  source: {
    lastTitleRegeneration: last
      ? {
          status: last.status,
          requestId: CommandId.make("refresh"),
          completedAt: DateTime.makeUnsafe(last.at),
        }
      : null,
  },
});

const EARLIER = "2026-12-01T10:00:00.000Z";
const LATER = "2026-12-01T11:00:00.000Z";

describe("needsTitleRefresh", () => {
  it("refreshes a thread whose title only came from its first message", () => {
    expect(needsTitleRefresh(thread(EARLIER))).toBe(true);
  });

  it("skips a thread with no messages, or one already regenerating", () => {
    expect(needsTitleRefresh(thread(null))).toBe(false);
    expect(
      needsTitleRefresh({
        ...thread(EARLIER),
        titleRegeneration: { requestId: "running", startedAt: LATER },
      }),
    ).toBe(false);
  });

  it.each(["renamed", "unchanged"] as const)(
    "after a refresh that ended %s, waits for a new message",
    (status) => {
      expect(needsTitleRefresh(thread(EARLIER, { status, at: LATER }))).toBe(false);
      expect(needsTitleRefresh(thread(LATER, { status, at: EARLIER }))).toBe(true);
    },
  );

  it("retries a failed refresh", () => {
    expect(needsTitleRefresh(thread(EARLIER, { status: "failed", at: LATER }))).toBe(true);
  });
});
