import type { ThreadGroup } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  isLaneGroupId,
  laneGroupId,
  laneGroupOf,
  laneNameFromPrompt,
  laneNameProblem,
  laneSetupPrompt,
  laneOfProject,
  parseLanePath,
  projectTakesLanes,
  suggestLaneName,
  withLaneGroups,
} from "./lanes";

const LANE = "/Users/me/Projects/personal/.lanes/devlog-site/new-header";

describe("lane paths", () => {
  it("reads a lane's repo and name from its folder", () => {
    expect(parseLanePath(LANE)).toEqual({
      parent: "/Users/me/Projects/personal",
      repo: "devlog-site",
      name: "new-header",
    });
    expect(parseLanePath(`${LANE}/`)?.name).toBe("new-header");
    expect(parseLanePath("C:\\work\\.lanes\\app\\fix-1")?.name).toBe("fix-1");
  });

  it("is not fooled by ordinary worktrees or folders inside a lane", () => {
    expect(parseLanePath("/Users/me/.t3/worktrees/devlog-site/t3code-1234")).toBeNull();
    expect(parseLanePath(`${LANE}/src`)).toBeNull();
    expect(parseLanePath("/x/.lanes/repo/Bad_Name")).toBeNull();
    expect(parseLanePath(null)).toBeNull();
  });

  it("matches a lane to its project's main checkout only", () => {
    expect(laneOfProject(LANE, "/Users/me/Projects/personal/devlog-site")).toBe("new-header");
    expect(laneOfProject(LANE, "/Users/me/Projects/personal/devlog-site/")).toBe("new-header");
    expect(laneOfProject(LANE, "/Users/me/Projects/personal/blog")).toBeNull();
    expect(laneOfProject(LANE, "/Users/me/Projects/work/devlog-site")).toBeNull();
  });
});

describe("lane names", () => {
  it("accepts what `lane` accepts", () => {
    expect(laneNameProblem("fix-login")).toBeNull();
    expect(laneNameProblem("")).toBe("empty");
    expect(laneNameProblem("main")).toBe("main");
    expect(laneNameProblem("-x")).toBe("pattern");
    expect(laneNameProblem("Fix")).toBe("pattern");
    expect(laneNameProblem("a".repeat(41))).toBe("pattern");
  });

  it("suggests a valid name from a title", () => {
    expect(suggestLaneName("Fix the header's logo!")).toBe("fix-the-header-s-logo");
    expect(laneNameProblem(suggestLaneName("x".repeat(30) + " — " + "y".repeat(30)))).toBeNull();
  });
});

describe("new lanes", () => {
  const list = {
    available: true,
    recipe: false,
    policy: "manual",
    lanesDir: "/Users/me/Projects/personal/.lanes/blog",
    mainUrl: null,
    lanes: [],
  };

  it("takes lanes with or without a recipe, but only in a whole checkout", () => {
    expect(projectTakesLanes(list, "/Users/me/Projects/personal/blog")).toBe(true);
    expect(projectTakesLanes(list, "/Users/me/Projects/personal/blog/apps/web")).toBe(false);
    expect(
      projectTakesLanes({ ...list, available: false }, "/Users/me/Projects/personal/blog"),
    ).toBe(false);
    expect(projectTakesLanes(null, "/Users/me/Projects/personal/blog")).toBe(false);
  });

  it("names a lane after its prompt", () => {
    expect(laneNameFromPrompt("Can you please fix the header's nav on mobile?")).toBe(
      "fix-headers-nav-mobile",
    );
    expect(laneNameFromPrompt("https://example.com/a/b")).toBe("new-lane");
    expect(laneNameFromPrompt("main")).toBe("new-lane");
    expect(laneNameFromPrompt("")).toBe("new-lane");
    expect(laneNameProblem(laneNameFromPrompt(`${"long".repeat(30)} words`))).toBeNull();
  });

  it("keeps the whole prompt in the setup message", () => {
    const text = laneSetupPrompt("fix-nav", "/plan Fix it\n\n- one");
    expect(text).toContain("`fix-nav`");
    expect(text.endsWith("/plan Fix it\n\n- one")).toBe(true);
    expect(text.startsWith("/")).toBe(false);
  });
});

describe("lane groups", () => {
  it("gives each lane a stable group id the server would accept", () => {
    const id = laneGroupId(LANE)!;
    expect(id).toBe(laneGroupId(`${LANE}/`));
    expect(id).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    expect(isLaneGroupId(id)).toBe(true);
    expect(laneGroupId("/Users/me/Projects/personal/.lanes/blog/new-header")).not.toBe(id);
    expect(laneGroupId(`/x/.lanes/r/${"a".repeat(40)}`)!.length).toBeLessThanOrEqual(64);
    expect(isLaneGroupId("0b7e3c52-6f8e-4b8e-9c1a-2f4d5e6a7b8c")).toBe(false);
  });

  it("groups lane threads that have no group of their own, keeping identity", () => {
    const own = { id: "g1", name: "Mine" };
    const inLane = { worktreePath: LANE, group: null };
    const grouped = { worktreePath: LANE, group: own };
    const plain = { worktreePath: null, group: null };
    const threads = [inLane, grouped, plain];
    const listed = withLaneGroups(threads);
    expect(listed[0]!.group?.name).toBe("new-header");
    expect(listed[1]).toBe(grouped);
    expect(listed[2]).toBe(plain);
    expect(withLaneGroups(threads)).toBe(listed);
    expect(withLaneGroups([inLane])[0]).toBe(listed[0]);
    expect(withLaneGroups([plain, grouped])).toEqual([plain, grouped]);
    expect(laneGroupOf(grouped)).toBeNull();
  });

  it("colours a lane's group icon like its project", () => {
    const inLane: { worktreePath: string; group: ThreadGroup | null } = {
      worktreePath: LANE,
      group: null,
    };
    expect(withLaneGroups([inLane])[0]!.group?.icon).toMatchObject({ color: "teal" });
    const rose = withLaneGroups([inLane], () => "rose");
    expect(rose[0]!.group?.icon).toMatchObject({ kind: "lucide", color: "rose" });
    expect(withLaneGroups([inLane], () => "rose")[0]).toBe(rose[0]);
  });
});
