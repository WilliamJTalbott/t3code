import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * Lanes (Maker fork): parallel pieces of work on one project, each a git worktree made by the
 * user's `lane` command at `<main's parent>/.lanes/<repo>/<name>`, on branch `<name>`. T3 only
 * calls `lane`; it never creates, cleans up or deletes a lane's worktree itself.
 */
export const LANE_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const LaneName = TrimmedNonEmptyString.check(
  Schema.isPattern(LANE_NAME_PATTERN),
  Schema.makeFilter((name: string) => name !== "main" || "main is the project root"),
);
export type LaneName = typeof LaneName.Type;

export const LaneInfo = Schema.Struct({
  name: Schema.String,
  path: Schema.String,
  branch: Schema.String,
  changes: Schema.Number,
  ahead: Schema.Number,
  behind: Schema.Number,
  /** e.g. "#12 open ci✓", from `gh`. */
  pr: Schema.NullOr(Schema.String),
  idleDays: Schema.Number,
  url: Schema.NullOr(Schema.String),
  /** The recipe's retire policy says this lane can go. */
  ready: Schema.Boolean,
  /** "ready:<reason>", "kept:changes" or the policy, as `lane ls` reports it. */
  retire: Schema.String,
});
export type LaneInfo = typeof LaneInfo.Type;

export const LanesListInput = Schema.Struct({ cwd: TrimmedNonEmptyString });
export type LanesListInput = typeof LanesListInput.Type;

export const LanesListResult = Schema.Struct({
  /** False when the `lane` command isn't installed on this machine. */
  available: Schema.Boolean,
  recipe: Schema.Boolean,
  policy: Schema.String,
  /** How `lane land` lands: "squash", "rebase" or "pr". Missing from an older `lane`. */
  land: Schema.optional(Schema.String),
  lanesDir: Schema.NullOr(Schema.String),
  mainUrl: Schema.NullOr(Schema.String),
  lanes: Schema.Array(LaneInfo),
});
export type LanesListResult = typeof LanesListResult.Type;

export const LaneCreateInput = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  name: LaneName,
  /** Only a new lane: a taken name fails with `name_taken`. */
  fresh: Schema.optional(Schema.Boolean),
});
export type LaneCreateInput = typeof LaneCreateInput.Type;

export const LaneCreateResult = Schema.Struct({
  name: Schema.String,
  path: Schema.String,
  branch: Schema.String,
  url: Schema.NullOr(Schema.String),
});
export type LaneCreateResult = typeof LaneCreateResult.Type;

export const LaneRemoveInput = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  name: LaneName,
  /** Discard uncommitted changes and an unmerged branch. */
  force: Schema.optional(Schema.Boolean),
});
export type LaneRemoveInput = typeof LaneRemoveInput.Type;

export const LaneLandInput = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  name: LaneName,
  /** The squash commit's message; `lane` names it after the lane without one. */
  message: Schema.optional(TrimmedNonEmptyString),
});
export type LaneLandInput = typeof LaneLandInput.Type;

export const LaneLandResult = Schema.Struct({
  /** landed: in main, lane retired. pr: pushed with a PR, lane kept. nothing: nothing to land, retired. */
  outcome: Schema.Literals(["landed", "pr", "nothing"]),
  prUrl: Schema.NullOr(Schema.String),
  /** `lane`'s report, e.g. "landed toast in main (5df1f10, squash)". */
  detail: Schema.String,
  /** What the user should know although it landed: edits of theirs in the stash, or a failed push. */
  notice: Schema.optional(Schema.String),
});
export type LaneLandResult = typeof LaneLandResult.Type;

export const LaneCommandFailure = Schema.Literals([
  "not_installed",
  "no_recipe",
  "has_changes",
  /** Landing stopped on conflicts; the rebase waits in the lane. */
  "conflicts",
  /** Landing's `verify` failed. */
  "check_failed",
  /** Main's checkout can't take the work (changes in the way, or diverged from origin). */
  "main_busy",
  /** A `fresh` lane's name has a lane, folder or branch already. */
  "name_taken",
  "failed",
]);
export type LaneCommandFailure = typeof LaneCommandFailure.Type;

export class LaneCommandError extends Schema.TaggedError<LaneCommandError>()("LaneCommandError", {
  failure: LaneCommandFailure,
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message() {
    return this.detail;
  }
}
