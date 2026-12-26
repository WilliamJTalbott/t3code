/**
 * Lanes (Maker fork): parallel pieces of work on one project, each a worktree the user's `lane`
 * command keeps at `<main's parent>/.lanes/<repo>/<name>`. These helpers only read paths; T3
 * never makes or deletes a lane's folder itself.
 */
import { LANE_NAME_PATTERN, type LanesListResult } from "@t3tools/contracts/lanes";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import type { ProjectIconColor } from "@t3tools/contracts/project";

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

/**
 * Whether lanes take the place of T3's own worktrees in the project at `workspaceRoot`: its
 * machine runs `lane`, and the project is a whole checkout. A subfolder of a repository isn't,
 * since its lanes would open at the repository's root.
 */
export function projectTakesLanes(
  list: LanesListResult | null | undefined,
  workspaceRoot: string | null | undefined,
): list is LanesListResult {
  if (!list?.available || !list.lanesDir || !workspaceRoot) return false;
  return laneOfProject(`${normalize(list.lanesDir)}/x`, workspaceRoot) === "x";
}

const FILLER = new Set(
  "a an and are as at be but can could do for from have hey hi i id im in into is it its just lets like me my need of on or our please so some that the then there this to us want we when with would you your".split(
    " ",
  ),
);

/** Suggests a lane name from a prompt, its first few telling words; "" when it has none. */
export function laneNameFromPrompt(prompt: string): string {
  const words = prompt
    .toLowerCase()
    // Links and context references say little and read badly as a branch.
    .replace(/https?:\/\/\S+|\]\([^)]*\)/g, " ")
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "" && !FILLER.has(word));
  const name = suggestLaneName(words.slice(0, 4).join(" "));
  return name === "main" ? "" : name;
}

/**
 * What "New lane" sends in a project with no recipe: lanes get set up first, and the prompt
 * waits in the thread. The `lanes` skill holds the steps.
 */
export function laneSetupPrompt(laneName: string, prompt: string): string {
  return [
    `I want to do the task below in a new lane, but this project doesn't have lanes yet. Help me set them up first: show me your plan and wait for my OK before changing anything.`,
    `Then create the lane \`${laneName}\` and stop there, so I can choose where to start the task. Use the \`lanes\` skill.`,
    `**Task for later:**`,
    prompt,
  ].join("\n\n");
}

/** What "Configure lanes…" sends: first setup, or changes to a recipe. */
export function laneConfigurePrompt(hasRecipe: boolean): string {
  return hasRecipe
    ? // oxlint-disable-next-line t3code/no-untranslated-copy -- a prompt for the agent
      `Show me how lanes are set up in this project, then ask what I'd like to change. Wait for my OK before changing anything. Use the \`lanes\` skill.`
    : // oxlint-disable-next-line t3code/no-untranslated-copy -- a prompt for the agent
      `Help me set up lanes for this project, so several threads can work on it at once without getting in each other's way. Look at what each lane would need of its own, then show me your plan and wait for my OK before changing anything. Use the \`lanes\` skill.`;
}

/** What the lane's agent gets when landing stopped on something it can fix. */
export function laneLandPrompt(input: {
  readonly laneName: string;
  readonly reason: string;
  readonly message: string | null;
}): string {
  return [
    `I tried to land the lane \`${input.laneName}\`, but it stopped. Fix what stopped it, then finish landing it, using the \`lanes\` skill. Only ask me if the two sides want opposite things.`,
    input.reason
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n"),
    ...(input.message ? [`Commit message: ${input.message}`] : []),
  ].join("\n\n");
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

/** A lane group's icon takes its project's colour; teal when nothing gives one. */
const DEFAULT_LANE_COLOR: ProjectIconColor = "teal";
const laneGroupedThreads = new WeakMap<object, Map<ProjectIconColor, object>>();
const laneGroupedLists = new WeakMap<readonly object[], readonly object[]>();

/** The lane group a thread lists under: none when it isn't in a lane or has a group of its own. */
export function laneGroupOf(
  thread: Groupable,
  color: ProjectIconColor = DEFAULT_LANE_COLOR,
): ThreadGroup | null {
  if (thread.group) return null;
  const lane = parseLanePath(thread.worktreePath);
  const id = thread.worktreePath ? laneGroupId(thread.worktreePath) : null;
  if (!lane || !id) return null;
  return { id, name: lane.name, icon: { kind: "lucide", name: "folder", color } };
}

/**
 * Lists each ungrouped thread in a lane under its lane's group, its icon in the colour
 * `colorOf` gives the thread's project. Same objects in, same objects out, so the sidebar's
 * memoized rows keep their identity.
 */
export function withLaneGroups<T extends Groupable>(
  threads: readonly T[],
  colorOf?: (thread: T) => ProjectIconColor | undefined,
): readonly T[] {
  let changed = false;
  const result = threads.map((thread) => {
    const color = colorOf?.(thread) ?? DEFAULT_LANE_COLOR;
    const group = laneGroupOf(thread, color);
    if (!group) return thread;
    changed = true;
    let byColor = laneGroupedThreads.get(thread);
    if (!byColor) {
      byColor = new Map();
      laneGroupedThreads.set(thread, byColor);
    }
    let grouped = byColor.get(color) as T | undefined;
    if (!grouped) {
      grouped = { ...thread, group };
      byColor.set(color, grouped);
    }
    return grouped;
  });
  if (!changed) return threads;
  // The same rows as last time keep the same list.
  const previous = laneGroupedLists.get(threads);
  if (previous?.length === result.length && previous.every((row, i) => row === result[i]))
    return previous as readonly T[];
  laneGroupedLists.set(threads, result);
  return result;
}
