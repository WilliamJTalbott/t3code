/**
 * Lanes (Maker fork): the dialogs that create, land and retire a lane. Both run the user's `lane`
 * command on the project's machine; T3 never makes or deletes a lane's folder itself.
 */
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { LaneCreateResult } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { GitBranchIcon, GitBranchMinusIcon, PlaneLandingIcon } from "lucide-react";
import { useState } from "react";

import { useConfigureLanes } from "../hooks/useConfigureLanes";
import { useThreadActions } from "../hooks/useThreadActions";
import { laneNameProblem, suggestLaneName } from "../lanes";
import {
  closeLaneDialog,
  type LaneDialogRequest as Request,
  useLaneDialogRequest,
} from "../laneDialogStore";
import { createLane, landLane, removeLane, useProjectLanes } from "../state/lanes";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { DialogWindow } from "./DialogWindow";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { toastManager } from "./ui/toast";

export function LaneDialogHost() {
  const request = useLaneDialogRequest((s) => s.request);
  if (!request) return null;
  const close = () => closeLaneDialog(request);
  return (
    <DialogWindow key={request.key} onWindowClosed={close}>
      {request.kind === "create" ? (
        <CreateLaneDialog request={request} close={close} />
      ) : request.kind === "name" ? (
        <NameLaneDialog
          request={request}
          close={(name) => closeLaneDialog(request, name ?? null)}
        />
      ) : request.kind === "land" ? (
        <LandLaneDialog request={request} close={close} />
      ) : (
        <RetireLaneDialog request={request} close={close} />
      )}
    </DialogWindow>
  );
}

/** Why `lane` would refuse the name, or null. */
function useLaneNameProblem(name: string): string | null {
  const gt = useGT();
  switch (laneNameProblem(name)) {
    case "empty":
      return gt`Name the lane`;
    case "main":
      return gt`main is the project itself`;
    case "pattern":
      return gt`Lowercase letters, digits and dashes, starting with a letter or digit (40 at most)`;
    case null:
      return null;
  }
}

function CreateLaneDialog({
  request,
  close,
}: {
  request: Extract<Request, { kind: "create" }>;
  close: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [name, setName] = useState(() => suggestLaneName(request.suggestion ?? ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { list } = useProjectLanes(request.environmentId, request.cwd);
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const noRecipe = gt`Lanes aren't set up for this project yet.`;
  const configureLanes = useConfigureLanes();
  const unavailable =
    list === null
      ? null
      : !list.available
        ? gt`Lanes aren't available on this machine: it needs the lane command and a T3 build with lanes.`
        : !list.recipe
          ? noRecipe
          : null;
  const nameProblem = useLaneNameProblem(name);
  const problem = unavailable ?? nameProblem;

  const moveThread = async (lane: LaneCreateResult): Promise<string | null> => {
    const result = await updateThreadMetadata({
      environmentId: request.environmentId,
      input: { threadId: request.moveThreadId, worktreePath: lane.path, branch: lane.branch },
    });
    if (result._tag === "Success") return null;
    return (
      thrownErrorMessage(squashAtomCommandFailure(result), m) ??
      gt`The lane is ready, but the thread could not move into it. It can't while a turn is running.`
    );
  };

  const submit = async () => {
    if (busy || problem) return;
    setBusy(true);
    setError(null);
    const result = await createLane(request.environmentId, request.cwd, name.trim());
    if (!result.ok) {
      setBusy(false);
      if (result.failure === "interrupted") return;
      setError(result.failure === "no_recipe" ? noRecipe : result.message);
      return;
    }
    const failure = await moveThread(result.value);
    if (failure) {
      setBusy(false);
      setError(failure);
      return;
    }
    toastManager.add({
      type: "success",
      title: gt`Lane ${name.trim()} is ready`,
      ...(result.value.url ? { description: result.value.url } : {}),
    });
    close();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <span className="flex items-center gap-2">
                <GitBranchIcon className="size-4" />
                <T>Create lane</T>
              </span>
            </DialogTitle>
            <DialogDescription>
              <T>Makes a new lane and moves this thread into it.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Input
              aria-label={gt`Lane name`}
              autoFocus
              placeholder={gt`lane-name`}
              value={name}
              maxLength={40}
              disabled={busy}
              onChange={(event) => {
                setName(event.target.value);
                setError(null);
              }}
            />
            <p className="mt-2 text-muted-foreground text-xs">
              {error ??
                unavailable ??
                (name.trim() !== "" && problem
                  ? problem
                  : busy
                    ? gt`Setting up the lane…`
                    : gt`Also the branch name.`)}
            </p>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              <T>Cancel</T>
            </Button>
            {list?.available && !list.recipe ? (
              <Button
                type="button"
                onClick={() => {
                  close();
                  void configureLanes(
                    scopeProjectRef(request.environmentId, request.projectId),
                    request.cwd,
                  );
                }}
              >
                <T>Configure lanes…</T>
              </Button>
            ) : (
              <Button type="submit" disabled={busy || problem !== null}>
                <T>Create lane</T>
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** Names a new thread's lane. Nothing is made until the thread's first message is sent. */
function NameLaneDialog({
  request,
  close,
}: {
  request: Extract<Request, { kind: "name" }>;
  close: (name?: string) => void;
}) {
  const gt = useGT();
  const [name, setName] = useState(request.suggestion);
  const { list } = useProjectLanes(request.environmentId, request.cwd);
  const configureLanes = useConfigureLanes();
  const trimmed = name.trim();
  const nameProblem = useLaneNameProblem(name);
  const problem =
    nameProblem ??
    (request.refused !== undefined && trimmed === request.suggestion
      ? request.refused
      : list?.lanes.some((lane) => lane.name === trimmed)
        ? gt`There is already a lane called ${trimmed}.`
        : null);
  const needsSetup = list?.available === true && !list.recipe;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            // The dialog is portaled out of the composer, but React still bubbles to its form.
            event.stopPropagation();
            if (!problem) close(trimmed);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <span className="flex items-center gap-2">
                <GitBranchIcon className="size-4" />
                <T>Name the new lane</T>
              </span>
            </DialogTitle>
            <DialogDescription>
              {needsSetup
                ? gt`Lanes aren't set up for this project yet. Your first message sets them up, then makes this lane.`
                : gt`The lane is made when you send your first message.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Input
              aria-label={gt`Lane name`}
              autoFocus
              placeholder={gt`lane-name`}
              value={name}
              maxLength={40}
              onFocus={(event) => event.target.select()}
              onChange={(event) => setName(event.target.value)}
            />
            <p className="mt-2 text-muted-foreground text-xs">
              {(trimmed !== "" ? problem : null) ?? gt`Also the branch name.`}
            </p>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close()}>
              <T>Cancel</T>
            </Button>
            {needsSetup ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  close();
                  void configureLanes(
                    scopeProjectRef(request.environmentId, request.projectId),
                    request.cwd,
                  );
                }}
              >
                <T>Configure lanes…</T>
              </Button>
            ) : null}
            <Button type="submit" disabled={problem !== null}>
              <T>Use this name</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

type LaneActionRequest = Extract<Request, { kind: "retire" | "land" }>;

/** What `lane land` names a squash commit without a message. */
const defaultSubject = (name: string) => {
  const words = name.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function LandLaneDialog({ request, close }: { request: LaneActionRequest; close: () => void }) {
  const gt = useGT();
  const { settleThread } = useThreadActions();
  const { lane, threads, landMode } = request;
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; hint: string | null } | null>(null);
  const working = threads.filter((thread) => !threadRuntimeCanArchive(thread.runtime));
  const blocked =
    working.length > 0
      ? gt`Stop the lane's working threads first.`
      : lane.changes > 0
        ? gt`The lane has ${String(lane.changes)} uncommitted changes. Commit what should land first, or ask the lane's agent to land it.`
        : null;

  const submit = async () => {
    if (busy || blocked) return;
    setBusy(true);
    setError(null);
    const result = await landLane(
      request.environmentId,
      request.cwd,
      lane.name,
      landMode === "squash" && message.trim() ? message.trim() : null,
    );
    if (!result.ok) {
      setBusy(false);
      if (result.failure === "interrupted") return;
      setError({
        text: result.message,
        hint:
          result.failure === "conflicts"
            ? gt`Ask the agent in one of the lane's threads to land it: it resolves the conflicts and finishes. Or resolve them yourself and land again.`
            : result.failure === "check_failed"
              ? gt`Fix the failure in the lane, commit, and land again.`
              : null,
      });
      return;
    }
    const landed = result.value;
    if (landed.outcome === "pr") {
      toastManager.add({
        type: "success",
        title: gt`Opened a pull request for ${lane.name}`,
        description: landed.prUrl ?? landed.detail,
      });
    } else {
      for (const thread of threads) {
        await settleThread(scopeThreadRef(thread.environmentId, thread.id));
      }
      toastManager.add({
        type: "success",
        title:
          landed.outcome === "landed"
            ? gt`Lane ${lane.name} landed`
            : gt`Lane ${lane.name} had nothing to land and is retired`,
        description: landed.detail.split("\n")[0] ?? "",
      });
    }
    close();
  };

  const description =
    landMode === "pr"
      ? gt`Checks the lane with verify, pushes its branch and opens a pull request. The lane stays until the PR merges.`
      : landMode === "rebase"
        ? gt`Puts the lane's commits on top of the latest main, checks them with verify, moves main forward and pushes it, then retires the lane.`
        : gt`Squashes the lane's work into one commit on top of the latest main, checks it with verify, moves main forward and pushes it, then retires the lane.`;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <span className="flex items-center gap-2">
                <PlaneLandingIcon className="size-4" />
                {gt`Land lane ${lane.name}`}
              </span>
            </DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <p className="text-sm">
              {lane.ahead > 0
                ? gt`${String(lane.ahead)} commits to land.`
                : gt`Nothing to land: the lane's work is already in main. Landing retires it.`}
            </p>
            {landMode === "squash" && lane.ahead > 0 ? (
              <label className="mt-3 block space-y-1.5">
                <span className="text-muted-foreground text-xs">
                  <T>Commit message</T>
                </span>
                <Input
                  value={message}
                  placeholder={defaultSubject(lane.name)}
                  disabled={busy}
                  onChange={(event) => setMessage(event.target.value)}
                />
              </label>
            ) : null}
            {blocked || error ? (
              <div className="mt-2 space-y-1 text-xs">
                <p className="whitespace-pre-wrap text-destructive-foreground">
                  {error?.text ?? blocked}
                </p>
                {error?.hint ? <p className="text-muted-foreground">{error.hint}</p> : null}
              </div>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={busy || blocked !== null}>
              {busy ? gt`Landing…` : landMode === "pr" ? gt`Open pull request` : gt`Land lane`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function RetireLaneDialog({ request, close }: { request: LaneActionRequest; close: () => void }) {
  const gt = useGT();
  const { settleThread } = useThreadActions();
  const { lane, threads } = request;
  // Retiring ends the lane's work: its changes and branch go too, merged or not.
  const loses = lane.changes > 0 || lane.ahead > 0;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const working = threads.filter((thread) => !threadRuntimeCanArchive(thread.runtime));

  const submit = async () => {
    if (busy) return;
    if (working.length > 0) {
      setError(gt`Stop the lane's working threads first.`);
      return;
    }
    setBusy(true);
    setError(null);
    // --force: an older `lane` refuses a dirty lane without it.
    const result = await removeLane(request.environmentId, request.cwd, lane.name, true);
    if (!result.ok) {
      setBusy(false);
      if (result.failure === "interrupted") return;
      setError(result.message);
      return;
    }
    for (const thread of threads) {
      await settleThread(scopeThreadRef(thread.environmentId, thread.id));
    }
    toastManager.add({ type: "success", title: gt`Lane ${lane.name} retired` });
    close();
  };

  const facts = [
    lane.changes > 0 ? gt`${String(lane.changes)} uncommitted changes` : null,
    lane.ahead > 0 ? gt`${String(lane.ahead)} commits not in the base branch` : null,
  ].filter((fact) => fact !== null);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <span className="flex items-center gap-2">
                <GitBranchMinusIcon className="size-4" />
                {gt`Retire lane ${lane.name}`}
              </span>
            </DialogTitle>
            <DialogDescription>
              {gt`Runs the lane recipe's teardown, then deletes the lane's worktree and its branch ${lane.name}.`}
              {threads.length > 0 ? ` ${gt`Its threads move to Settled.`}` : null}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {facts.length > 0 ? (
              <>
                <p className="text-sm">
                  <T>These are deleted with it:</T>
                </p>
                <ul className="mt-1 list-disc ps-5 text-sm">
                  {facts.map((fact) => (
                    <li key={fact}>{fact}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-muted-foreground text-sm">
                <T>Nothing unsaved in this lane.</T>
              </p>
            )}
            {working.length > 0 || error ? (
              <p className="mt-2 text-destructive-foreground text-xs">
                {error ?? gt`Stop the lane's working threads first.`}
              </p>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              variant={loses ? "destructive" : "default"}
              disabled={busy || working.length > 0}
            >
              <T>Retire lane</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
