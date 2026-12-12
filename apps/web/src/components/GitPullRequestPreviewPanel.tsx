import { select, T, useGT } from "gt-react";
import { RefreshCwIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, ProjectId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";

import { m } from "../i18n/messages";
import { randomUUID } from "~/lib/utils";
import { useEnvironmentQuery } from "../state/query";
import { useGitPullRequestPreview, useGitStackedAction } from "../state/sourceControlActions";
import { vcsEnvironment } from "../state/vcs";
import { getSourceControlPresentation } from "../sourceControlPresentation";
import { changeRequestTermKind } from "./pullRequest/changeRequestTerm";
import { PullRequestMarkdown } from "./pullRequest/PullRequestMarkdown";
import { PullRequestMarkdownTextarea } from "./pullRequest/PullRequestMarkdownTextarea";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { ScrollArea } from "~/components/ui/scroll-area";
import { Spinner } from "~/components/ui/spinner";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import {
  requiresDefaultBranchConfirmation,
  resolveDefaultBranchActionDialogCopy,
  resolveGitActionResultToastTiming,
} from "./GitActionsControl.logic";

/**
 * The pull request review surface staged from git actions: generated title and
 * description (rendered markdown by default, editable in Write mode), base and
 * head branches, and the draft choice, confirmed against the reviewed text.
 */
export function GitPullRequestPreviewPanel({
  environmentId,
  cwd,
  panelRef = null,
  ownerThreadId,
  ownerProjectId,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  /** The thread panel hosting this surface, when the panel is docked beside one. */
  readonly panelRef?: ScopedThreadRef | null;
  /** The thread the pull request links to and whose context generated the preview. */
  readonly ownerThreadId?: ThreadId;
  readonly ownerProjectId?: ProjectId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [prDialogTitle, setPrDialogTitle] = useState("");
  const [prDialogBody, setPrDialogBody] = useState("");
  const [prDraft, setPrDraft] = useState(false);
  const [prBodyMode, setPrBodyMode] = useState<"write" | "preview">("preview");
  const [previewState, setPreviewState] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewInfo, setPreviewInfo] = useState<{
    readonly baseBranch: string;
    readonly headBranch: string;
  } | null>(null);
  const [guardBranchName, setGuardBranchName] = useState<string | null>(null);
  const previewRequestRef = useRef(0);

  const gitStatusQuery = useEnvironmentQuery(
    vcsEnvironment.status({ environmentId, input: { cwd } }),
  );
  const gitStatus = gitStatusQuery.data;
  const changeRequestTerminology = getSourceControlPresentation(
    gitStatus?.sourceControlProvider,
  ).terminology;

  const pullRequestPreview = useGitPullRequestPreview({ environmentId, cwd });
  const runStackedAction = useGitStackedAction({ environmentId, cwd });

  const generatePreview = async () => {
    const requestId = ++previewRequestRef.current;
    setPreviewState("loading");
    setPreviewError(null);
    const result = await pullRequestPreview.run({
      ...(ownerThreadId ? { threadId: ownerThreadId } : {}),
      ...(ownerProjectId ? { projectId: ownerProjectId } : {}),
    });
    if (previewRequestRef.current !== requestId) return;
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) {
        generationStartedRef.current = false;
        setPreviewState("idle");
        return;
      }
      const error = squashAtomCommandFailure(result);
      setPreviewState("failed");
      setPreviewError(thrownErrorMessage(error, m) ?? gt`An error occurred.`);
      return;
    }
    setPrDialogTitle(result.value.title);
    setPrDialogBody(result.value.body);
    setPreviewInfo({
      baseBranch: result.value.baseBranch,
      headBranch: result.value.headBranch,
    });
    setPreviewState("ready");
  };

  const generationStartedRef = useRef(false);
  const generateOnMount = useEffectEvent(() => {
    if (generationStartedRef.current) return;
    generationStartedRef.current = true;
    void generatePreview();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the generated preview from the server when the panel opens
  useEffect(() => {
    if (previewState !== "idle") return;
    generateOnMount();
  }, [previewState]);

  const executeCreate = async () => {
    const title = prDialogTitle.trim();
    if (!title || previewState === "loading") return;
    const result = await runStackedAction.run({
      actionId: randomUUID(),
      action: "create_pr",
      prTitle: title,
      prBody: prDialogBody,
      prDraft,
      ...(ownerThreadId ? { threadId: ownerThreadId } : {}),
      ...(ownerProjectId ? { projectId: ownerProjectId } : {}),
    });
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      const timing = resolveGitActionResultToastTiming("error");
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Action failed`,
          description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
          timeout: timing.timeout,
          ...(panelRef !== null ? { data: { threadRef: panelRef } } : {}),
        }),
      );
      return;
    }
    const actionResult = result.value;
    const createdPullRequest = actionResult.pr.status === "created";
    const timing = resolveGitActionResultToastTiming("success");
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: createdPullRequest
          ? gt`Created ${select(
              { term: changeRequestTermKind(changeRequestTerminology) },
              {
                mr: "MR",
                cr: "change request",
                other: "PR",
              },
            )}`
          : actionResult.toast.title,
        description: createdPullRequest ? null : (actionResult.toast.description ?? null),
        timeout: timing.timeout,
        ...(panelRef !== null ? { data: { threadRef: panelRef } } : {}),
      }),
    );
    onClose();
  };

  const confirmCreate = () => {
    if (prDialogTitle.trim() === "" || previewState === "loading") return;
    const branchName = gitStatus?.refName ?? null;
    if (
      requiresDefaultBranchConfirmation("create_pr", gitStatus?.isDefaultRef ?? false) &&
      branchName
    ) {
      setGuardBranchName(branchName);
      return;
    }
    void executeCreate();
  };

  const guardCopy =
    guardBranchName === null
      ? null
      : resolveDefaultBranchActionDialogCopy({
          action: "create_pr",
          branchName: guardBranchName,
          includesCommit: false,
          terminology: changeRequestTerminology,
        });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-6 pb-4 pt-5">
        <h2 className="text-base font-semibold">
          {gt`Create ${select(
            { term: changeRequestTermKind(changeRequestTerminology) },
            {
              mr: "MR",
              cr: "change request",
              other: "PR",
            },
          )}`}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          <T>
            Review and confirm your pull request. The title and description are generated for you.
            Edit them before creating it.
          </T>
        </p>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-4 px-6 pb-6">
          {previewInfo !== null ? (
            <div className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1 rounded-xl bg-zinc-25 p-3 text-sm ring-1 ring-black/5 dark:bg-white/[0.035] dark:ring-white/5">
              <span className="text-muted-foreground">
                <T>Base branch</T>
              </span>
              <span className="min-w-0 truncate font-medium">{previewInfo.baseBranch}</span>
              <span className="text-muted-foreground">
                <T>Head branch</T>
              </span>
              <span className="min-w-0 truncate font-medium">{previewInfo.headBranch}</span>
            </div>
          ) : null}
          <div className="space-y-1">
            <p className="text-sm font-medium">
              <T>Title</T>
            </p>
            <Input
              value={prDialogTitle}
              onChange={(event) => setPrDialogTitle(event.target.value)}
              placeholder={
                previewState === "loading" ? gt`Generating pull request title...` : undefined
              }
              size="sm"
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">
                <T>Description</T>
              </p>
              <ToggleGroup
                aria-label={gt`Markdown editor mode`}
                variant="segmented"
                value={[prBodyMode]}
                disabled={previewState === "loading"}
                onValueChange={(next) => {
                  const mode = next[0];
                  if (mode === "write" || mode === "preview") setPrBodyMode(mode);
                }}
              >
                <Toggle value="write">
                  <T context="verb, markdown editor mode">Write</T>
                </Toggle>
                <Toggle value="preview">
                  <T context="markdown editor mode">Preview</T>
                </Toggle>
              </ToggleGroup>
            </div>
            {prBodyMode === "preview" ? (
              <div className="rounded-lg border border-border/60 px-4 py-3">
                {previewState === "loading" ? (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Spinner size="sm" aria-hidden />
                    {gt`Generating description...`}
                  </p>
                ) : (
                  <PullRequestMarkdown
                    text={
                      prDialogBody.trim().length > 0 ? prDialogBody : gt`_No description provided._`
                    }
                    cwd={cwd}
                    environmentId={environmentId}
                    threadRef={panelRef}
                  />
                )}
              </div>
            ) : (
              <PullRequestMarkdownTextarea
                autoFocus
                disabled={previewState === "loading"}
                completionScope={null}
                value={prDialogBody}
                rows={16}
                placeholder={previewState === "loading" ? gt`Generating description...` : undefined}
                aria-label={gt`Description`}
                onValueChange={(next) => setPrDialogBody(next)}
              />
            )}
          </div>
          {previewError !== null ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              <span className="min-w-0 break-words">{previewError}</span>
              <Button variant="outline" size="xs" onClick={() => void generatePreview()}>
                <T>Retry</T>
              </Button>
            </div>
          ) : null}
          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              checked={prDraft}
              onCheckedChange={(checked) => setPrDraft(checked === true)}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium">
                <T>Create as draft</T>
              </span>
              <span className="block text-xs text-muted-foreground">
                <T>Open this pull request as a draft instead of ready for review.</T>
              </span>
            </span>
          </label>
        </div>
      </ScrollArea>
      <div className="flex items-center justify-end gap-2 border-t px-4 py-4">
        <Button variant="outline" size="sm" onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={previewState === "loading"}
          onClick={() => void generatePreview()}
        >
          <RefreshCwIcon className="size-3.5" aria-hidden />
          <T>Regenerate</T>
        </Button>
        <Button
          size="sm"
          disabled={previewState === "loading" || prDialogTitle.trim() === ""}
          onClick={confirmCreate}
        >
          {gt`Create ${select(
            { term: changeRequestTermKind(changeRequestTerminology) },
            {
              mr: "MR",
              cr: "change request",
              other: "PR",
            },
          )}`}
        </Button>
      </div>
      <Dialog
        open={guardBranchName !== null}
        onOpenChange={(open) => {
          if (!open) setGuardBranchName(null);
        }}
      >
        <DialogPopup className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{guardCopy?.title ?? gt`Run action on default branch?`}</DialogTitle>
            <DialogDescription>{guardCopy?.description}</DialogDescription>
          </DialogHeader>
          <DialogFooter variant="bare" className="sm:items-center">
            <Button
              className="w-full sm:mr-auto sm:w-auto"
              variant="outline"
              size="sm"
              onClick={() => setGuardBranchName(null)}
            >
              <T>Abort</T>
            </Button>
            <Button
              className="w-full max-w-full sm:w-auto"
              variant="outline"
              size="sm-multiline"
              onClick={() => {
                setGuardBranchName(null);
                void executeCreate();
              }}
            >
              {guardCopy?.continueLabel ?? gt`Continue`}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
