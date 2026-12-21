/**
 * Lanes (Maker fork): the dialogs that create and retire a lane. Both run the user's `lane`
 * command on the project's machine; T3 never makes or deletes a lane's folder itself.
 */
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { LaneCreateResult } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { GitBranchIcon, GitBranchMinusIcon } from "lucide-react";
import { useState } from "react";

import { useThreadActions } from "../hooks/useThreadActions";
import { laneNameProblem, suggestLaneName } from "../lanes";
import {
  closeLaneDialog,
  type LaneDialogRequest as Request,
  useLaneDialogRequest,
} from "../laneDialogStore";
import { createLane, removeLane, useProjectLanes } from "../state/lanes";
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
      ) : (
        <RetireLaneDialog request={request} close={close} />
      )}
    </DialogWindow>
  );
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
  const noRecipe = gt`This project has no lane recipe yet. Ask an agent to set one up with the lanes skill.`;
  const unavailable =
    list === null
      ? null
      : !list.available
        ? gt`Lanes aren't available on this machine: it needs the lane command and a T3 build with lanes.`
        : !list.recipe
          ? noRecipe
          : null;
  const nameProblem = laneNameProblem(name);
  const problem =
    unavailable ??
    (nameProblem === "empty"
      ? gt`Name the lane`
      : nameProblem === "main"
        ? gt`main is the project itself`
        : nameProblem === "pattern"
          ? gt`Lowercase letters, digits and dashes, starting with a letter or digit (40 at most)`
          : null);

  const moveThread = async (lane: LaneCreateResult): Promise<string | null> => {
    if (!request.moveThreadId) return null;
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
    const failure =
      (await moveThread(result.value)) ?? (await request.onCreated?.(result.value)) ?? null;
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
              {request.moveThreadId
                ? gt`Makes a new lane and moves this thread into it.`
                : gt`A lane is its own worktree and branch, set up by the project's lane recipe.`}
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
            <Button type="submit" disabled={busy || problem !== null}>
              <T>Create lane</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function RetireLaneDialog({
  request,
  close,
}: {
  request: Extract<Request, { kind: "retire" }>;
  close: () => void;
}) {
  const gt = useGT();
  const { archiveThread } = useThreadActions();
  const { lane, threads } = request;
  const [force, setForce] = useState(lane.changes > 0);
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
    const result = await removeLane(request.environmentId, request.cwd, lane.name, force);
    if (!result.ok) {
      setBusy(false);
      if (result.failure === "interrupted") return;
      if (result.failure === "has_changes") {
        setForce(true);
        setError(gt`The lane has uncommitted changes. Retire it anyway to discard them.`);
        return;
      }
      setError(result.message);
      return;
    }
    for (const thread of threads) {
      await archiveThread(scopeThreadRef(thread.environmentId, thread.id));
    }
    toastManager.add({ type: "success", title: gt`Lane ${lane.name} retired` });
    close();
  };

  const facts = [
    lane.changes > 0 ? gt`${String(lane.changes)} uncommitted changes` : null,
    lane.ahead > 0 ? gt`${String(lane.ahead)} commits not in the base branch` : null,
    lane.pr ? gt`PR ${lane.pr}` : null,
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
              {gt`Runs the lane recipe's teardown, removes the worktree, and deletes the branch if its work is merged or empty.`}
              {threads.length > 0
                ? ` ${gt`Its ${String(threads.length)} threads are archived.`}`
                : null}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {facts.length > 0 ? (
              <ul className="list-disc ps-5 text-sm">
                {facts.map((fact) => (
                  <li key={fact}>{fact}</li>
                ))}
              </ul>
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
              variant={force ? "destructive" : "default"}
              disabled={busy || working.length > 0}
            >
              {force ? gt`Discard and retire` : gt`Retire lane`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
