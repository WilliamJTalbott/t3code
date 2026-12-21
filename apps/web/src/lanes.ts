/**
 * Lanes (Maker fork): parallel pieces of work on one project, each a worktree the user's `lane`
 * command keeps at `<main's parent>/.lanes/<repo>/<name>`. These helpers only read paths; T3
 * never makes or deletes a lane's folder itself.
 */
import { LANE_NAME_PATTERN, type ThreadGroup } from "@t3tools/contracts";

const LANE_PATH = /^(.*)\/\.lanes\/([^/]+)\/([a-z0-9][a-z0-9-]{0,39})$/;

function normalize(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/\/+$/, "");
}

/** The lane a checkout path is, or null when it isn't one. */
export function parseLanePath(
  path: string | null | undefined,
): { readonly parent: string; readonly repo: string; readonly name: string } | null {
  if (!path) return null;
  const match = LANE_PATH.exec(normalize(path));
  if (!match) return null;
  const [, parent = "", repo = "", name = ""] = match;
  return { parent, repo, name };
}

export function isLanePath(path: string | null | undefined): boolean {
  return parseLanePath(path) !== null;
}

/** Whether `path` is a lane of the project whose main checkout is `workspaceRoot`. */
export function laneOfProject(
  path: string | null | undefined,
  workspaceRoot: string | null | undefined,
): string | null {
  const lane = parseLanePath(path);
  if (!lane || !workspaceRoot) return null;
  const root = normalize(workspaceRoot);
  const slash = root.lastIndexOf("/");
  if (slash < 0) return null;
  return root.slice(0, slash) === lane.parent && root.slice(slash + 1) === lane.repo
    ? lane.name
    : null;
}

/** Why `lane` would refuse a name, or null when it would take it. */
export function laneNameProblem(name: string): "empty" | "main" | "pattern" | null {
  const trimmed = name.trim();
  if (trimmed === "") return "empty";
  if (trimmed === "main") return "main";
  if (!LANE_NAME_PATTERN.test(trimmed)) return "pattern";
  return null;
}

/** Suggests a lane name from free text, e.g. a thread title. */
export function suggestLaneName(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

const LANE_GROUP_PREFIX = "lane-";

function hash(text: string): string {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value.toString(16).padStart(8, "0");
}

/** The sidebar group a lane's threads sit in: derived, never stored on the threads. */
export function laneGroupId(lanePath: string): string | null {
  const lane = parseLanePath(lanePath);
  if (!lane) return null;
  return `${LANE_GROUP_PREFIX}${lane.name}-${hash(normalize(lanePath))}`;
}

export function isLaneGroupId(groupId: string | null | undefined): boolean {
  return groupId != null && /^lane-[a-z0-9-]+-[0-9a-f]{8}$/.test(groupId);
}

type Groupable = {
  readonly worktreePath: string | null;
  readonly group?: ThreadGroup | null | undefined;
};

const laneGroupedThreads = new WeakMap<object, object>();
const laneGroupedLists = new WeakMap<readonly object[], readonly object[]>();

/** The lane group a thread lists under: none when it isn't in a lane or has a group of its own. */
export function laneGroupOf(thread: Groupable): ThreadGroup | null {
  if (thread.group) return null;
  const lane = parseLanePath(thread.worktreePath);
  const id = thread.worktreePath ? laneGroupId(thread.worktreePath) : null;
  if (!lane || !id) return null;
  return { id, name: lane.name, icon: { kind: "lucide", name: "git-branch", color: "teal" } };
}

/**
 * Lists each ungrouped thread in a lane under its lane's group. Same objects in, same objects
 * out, so the sidebar's memoized rows keep their identity.
 */
export function withLaneGroups<T extends Groupable>(threads: readonly T[]): readonly T[] {
  const cached = laneGroupedLists.get(threads);
  if (cached) return cached as readonly T[];
  let changed = false;
  const result = threads.map((thread) => {
    const group = laneGroupOf(thread);
    if (!group) return thread;
    changed = true;
    let grouped = laneGroupedThreads.get(thread) as T | undefined;
    if (!grouped) {
      grouped = { ...thread, group };
      laneGroupedThreads.set(thread, grouped);
    }
    return grouped;
  });
  const listed = changed ? result : threads;
  laneGroupedLists.set(threads, listed);
  return listed;
}
