/**
 * Lanes (Maker fork): reads and changes a project's lanes through the user's `lane` command on
 * the project's machine. One shared list per project root, refreshed when a view mounts it,
 * when the window comes back, and after every lane action.
 */
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  LaneCommandFailure,
  LaneCreateResult,
  LaneLandResult,
  LanesListResult,
} from "@t3tools/contracts/lanes";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { useEffect, useSyncExternalStore } from "react";

import { connectionAtomRuntime } from "../connection/runtime";
import { subscribeDocumentReturn } from "../lib/documentActivity";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";

const lanesEnvironment = {
  list: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:lanes:list",
    tag: WS_METHODS.lanesList,
  }),
  create: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:lanes:create",
    tag: WS_METHODS.lanesCreate,
  }),
  remove: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:lanes:remove",
    tag: WS_METHODS.lanesRemove,
  }),
  land: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:lanes:land",
    tag: WS_METHODS.lanesLand,
  }),
};

export interface ProjectLanes {
  readonly list: LanesListResult | null;
  readonly loading: boolean;
}

const EMPTY: ProjectLanes = { list: null, loading: false };
const UNAVAILABLE: LanesListResult = {
  available: false,
  recipe: false,
  policy: "manual",
  lanesDir: null,
  mainUrl: null,
  lanes: [],
};
const entries = new Map<string, ProjectLanes>();
const listeners = new Set<() => void>();
const inFlight = new Map<string, Promise<void>>();

const keyOf = (environmentId: EnvironmentId, cwd: string) => `${environmentId}\u0000${cwd}`;

function setEntry(key: string, entry: ProjectLanes) {
  entries.set(key, entry);
  for (const listener of listeners) listener();
}

function refreshProjectLanes(environmentId: EnvironmentId, cwd: string): Promise<void> {
  const key = keyOf(environmentId, cwd);
  const running = inFlight.get(key);
  if (running) return running;
  setEntry(key, { ...(entries.get(key) ?? EMPTY), loading: true });
  const run = runAtomCommand(
    appAtomRegistry,
    lanesEnvironment.list,
    { environmentId, input: { cwd } },
    { reportFailure: false },
  ).then((result) => {
    inFlight.delete(key);
    const previous = entries.get(key) ?? EMPTY;
    setEntry(key, {
      list:
        result._tag === "Success"
          ? result.value
          : // A server without the lane RPCs (a stock T3, like the NOID box) fails every list,
            // so a first failure counts as no lanes there. A later one, such as a dropped
            // connection, keeps the last good list.
            (previous.list ?? (isAtomCommandInterrupted(result) ? null : UNAVAILABLE)),
      loading: false,
    });
  });
  inFlight.set(key, run);
  return run;
}

/** The last list read for a project, if any view has asked for it. */
export function readProjectLanes(environmentId: EnvironmentId, cwd: string) {
  return entries.get(keyOf(environmentId, cwd))?.list ?? null;
}

/** A project's lanes, asking its machine only when no view has yet. */
export async function loadProjectLanes(environmentId: EnvironmentId, cwd: string) {
  if (readProjectLanes(environmentId, cwd) === null) await refreshProjectLanes(environmentId, cwd);
  return readProjectLanes(environmentId, cwd);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A project's lanes; null arguments mean no project (nothing is fetched). */
export function useProjectLanes(
  environmentId: EnvironmentId | null | undefined,
  cwd: string | null | undefined,
): ProjectLanes {
  const key = environmentId && cwd ? keyOf(environmentId, cwd) : null;
  const entry = useSyncExternalStore(
    subscribe,
    () => (key ? (entries.get(key) ?? EMPTY) : EMPTY),
    () => EMPTY,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared lane list in step with the `lane` command outside T3: fetched on mount and when the window comes back
  useEffect(() => {
    if (!environmentId || !cwd) return;
    void refreshProjectLanes(environmentId, cwd);
    return subscribeDocumentReturn(() => void refreshProjectLanes(environmentId, cwd));
  }, [environmentId, cwd]);
  return entry;
}

export type LaneActionResult<A> =
  | { readonly ok: true; readonly value: A }
  | {
      readonly ok: false;
      readonly failure: LaneCommandFailure | "interrupted" | "unknown";
      readonly message: string;
    };

function failureOf(result: Parameters<typeof squashAtomCommandFailure>[0] & { _tag: "Failure" }) {
  const error = squashAtomCommandFailure(result);
  if (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "LaneCommandError" &&
    "failure" in error &&
    "detail" in error
  ) {
    return {
      failure: error.failure as LaneCommandFailure,
      message: String(error.detail),
    };
  }
  return {
    failure: "unknown" as const,
    message: error instanceof Error ? error.message : String(error),
  };
}

export async function createLane(
  environmentId: EnvironmentId,
  cwd: string,
  name: string,
  options?: { readonly fresh?: boolean },
): Promise<LaneActionResult<LaneCreateResult>> {
  const result = await runAtomCommand(
    appAtomRegistry,
    lanesEnvironment.create,
    { environmentId, input: { cwd, name, ...(options?.fresh ? { fresh: true } : {}) } },
    { reportFailure: false },
  );
  void refreshProjectLanes(environmentId, cwd);
  if (result._tag === "Success") return { ok: true, value: result.value };
  if (isAtomCommandInterrupted(result)) {
    return { ok: false, failure: "interrupted", message: "" };
  }
  return { ok: false, ...failureOf(result) };
}

export async function removeLane(
  environmentId: EnvironmentId,
  cwd: string,
  name: string,
  force: boolean,
): Promise<LaneActionResult<void>> {
  const result = await runAtomCommand(
    appAtomRegistry,
    lanesEnvironment.remove,
    { environmentId, input: { cwd, name, ...(force ? { force: true } : {}) } },
    { reportFailure: false },
  );
  void refreshProjectLanes(environmentId, cwd);
  if (result._tag === "Success") return { ok: true, value: undefined };
  if (isAtomCommandInterrupted(result)) {
    return { ok: false, failure: "interrupted", message: "" };
  }
  return { ok: false, ...failureOf(result) };
}

export async function landLane(
  environmentId: EnvironmentId,
  cwd: string,
  name: string,
  message: string | null,
): Promise<LaneActionResult<LaneLandResult>> {
  const result = await runAtomCommand(
    appAtomRegistry,
    lanesEnvironment.land,
    { environmentId, input: { cwd, name, ...(message ? { message } : {}) } },
    { reportFailure: false },
  );
  void refreshProjectLanes(environmentId, cwd);
  if (result._tag === "Success") return { ok: true, value: result.value };
  if (isAtomCommandInterrupted(result)) {
    return { ok: false, failure: "interrupted", message: "" };
  }
  return { ok: false, ...failureOf(result) };
}
