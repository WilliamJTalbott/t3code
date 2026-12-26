/**
 * Lanes (Maker fork): the dialogs that create, land and retire a lane. Both run the user's `lane`
 * command on the project's machine; T3 never makes or deletes a lane's folder itself.
 */
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { LaneCreateResult } from "@t3tools/contracts/lanes";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { GitBranchIcon, GitBranchMinusIcon, PlaneLandingIcon } from "lucide-react";
import { useState } from "react";

import { useConfigureLanes } from "../hooks/useConfigureLanes";
import { useThreadActions } from "../hooks/useThreadActions";
import { laneLandPrompt, laneNameProblem, suggestLaneName } from "../lanes";
import {
  closeLaneDialog,
  type LaneDialogRequest as Request,
  useLaneDialogRequest,
} from "../laneDialogStore";
import { createLane, landLane, removeLane, useProjectLanes } from "../state/lanes";
import { newMessageId } from "../lib/utils";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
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

/** The lane's thread the user last talked to. Subagents work for another thread. */
function latestLaneThread(threads: LaneActionRequest["threads"]) {
  const at = (thread: (typeof threads)[number]) =>
    Date.parse(thread.latestUserMessageAt ?? thread.createdAt);
  return threads
    .filter((thread) => thread.lineage.relationshipToParent !== "subagent")
    .reduce<(typeof threads)[number] | null>(
      (latest, thread) => (latest === null || at(thread) > at(latest) ? thread : latest),
      null,
    );
}

/** Has the lane's latest thread fix what stopped a landing and finish it. False when it can't. */
function useLandHandoff() {
  const gt = useGT();
  const navigate = useNavigate();
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  return async (
    { lane, threads }: LaneActionRequest,
    reason: string,
    message: string | null,
    toastId: string,
  ): Promise<boolean> => {
    const thread = latestLaneThread(threads);
    if (!thread) return false;
    const result = await startThreadTurn({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: laneLandPrompt({ laneName: lane.name, reason, message }),
          attachments: [],
        },
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
      },
    });
    if (result._tag === "Failure") return false;
    toastManager.update(toastId, {
      type: "info",
      title: gt`${lane.name}'s agent is finishing the landing`,
      description: reason.split("\n")[0] ?? "",
      actionProps: {
        children: gt`Open thread`,
        onClick: () => {
          toastManager.close(toastId);
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
          });
        },
      },
      timeout: 10_000,
    });
    return true;
  };
}

/** Lanes landing now, by path: the dialog closes while its checks run, so it could be reopened. */
const landing = new Set<string>();

function LandLaneDialog({ request, close }: { request: LaneActionRequest; close: () => void }) {
  const gt = useGT();
  const { settleThread } = useThreadActions();
  const { lane, threads, landMode } = request;
  const handOff = useLandHandoff();
  const [message, setMessage] = useState("");
  const working = threads.filter((thread) => !threadRuntimeCanArchive(thread.runtime));
  const blocked = landing.has(lane.path)
    ? gt`The lane is landing already.`
    : working.length > 0
      ? gt`Stop the lane's working threads first.`
      : null;
  const takesMessage = lane.changes > 0 || (landMode === "squash" && lane.ahead > 0);

  const land = async (toastId: string) => {
    const commitMessage = takesMessage && message.trim() ? message.trim() : null;
    const result = await landLane(request.environmentId, request.cwd, lane.name, commitMessage);
    if (!result.ok) {
      if (result.failure === "interrupted") {
        toastManager.close(toastId);
        return;
      }
      const fixable = result.failure === "conflicts" || result.failure === "check_failed";
      if (fixable && (await handOff(request, result.message, commitMessage, toastId))) return;
      toastManager.update(toastId, {
        type: "error",
        title: gt`${lane.name} didn't land`,
        description: fixable
          ? `${result.message}\n${gt`Start a thread in the lane and ask it to land, or fix it yourself and land again.`}`
          : result.message,
        timeout: 0,
      });
      return;
    }
    const landed = result.value;
    if (landed.outcome === "pr") {
      toastManager.update(toastId, {
        type: "success",
        title: gt`Opened a pull request for ${lane.name}`,
        description: landed.prUrl ?? landed.detail,
        timeout: 5000,
      });
      return;
    }
    for (const thread of threads) {
      await settleThread(scopeThreadRef(thread.environmentId, thread.id));
    }
    toastManager.update(toastId, {
      type: landed.notice ? "warning" : "success",
      title:
        landed.outcome === "landed"
          ? gt`Lane ${lane.name} landed`
          : gt`Lane ${lane.name} had nothing to land and is retired`,
      description:
        landed.notice ?? landed.detail.split("\n").find((line) => line.startsWith("landed ")) ?? "",
      // A notice names edits or a push the user still has to see to.
      timeout: landed.notice ? 0 : 5000,
    });
  };

  const submit = () => {
    if (blocked) return;
    landing.add(lane.path);
    const toastId = toastManager.add({
      type: "loading",
      title: gt`Landing ${lane.name}…`,
      timeout: 0,
    });
    close();
    void land(toastId).finally(() => landing.delete(lane.path));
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
        if (!open) close();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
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
              {[
                lane.ahead > 0 ? gt`Commits to land: ${String(lane.ahead)}.` : null,
                lane.changes > 0
                  ? gt`Uncommitted files, committed as part of it: ${String(lane.changes)}.`
                  : null,
              ]
                .filter((line) => line !== null)
                .join(" ") ||
                gt`Nothing to land: the lane's work is already in main. Landing retires it.`}
            </p>
            {takesMessage ? (
              <label className="mt-3 block space-y-1.5">
                <span className="text-muted-foreground text-xs">
                  <T>Commit message</T>
                </span>
                <Input
                  value={message}
                  placeholder={defaultSubject(lane.name)}
                  onChange={(event) => setMessage(event.target.value)}
                />
              </label>
            ) : null}
            {blocked ? <p className="mt-2 text-destructive-foreground text-xs">{blocked}</p> : null}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={blocked !== null}>
              {landMode === "pr" ? gt`Open pull request` : gt`Land lane`}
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
