/**
 * The app's dialogs, mounted once. Each opens from a store, so any page or
 * toast can ask a question and wait for the answer.
 */
import { useMemo, useState, type FormEvent } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Choice } from "./choice";
import { BusyButton } from "./busy-button";
import { Message } from "./message";
import { RequestDialog } from "./request-dialog";
import { ToolClashForm } from "./tool-clash-form";
import {
  clashRequest,
  decisionRequest,
  reportRequest,
  useDialogRun,
  type Conflict,
  type Resolution,
} from "@/lib/actions";
import { createStore } from "@/lib/store";
import { kinds, tildePath, type WebAsset } from "@/lib/labels";
import { nameProblem, nameRule } from "@/lib/names";
import { useAppState } from "@/lib/queries";
import type { ClashEvent } from "@/lib/sync-summary";
import { useLast } from "@/lib/use-last";

/* ---------- Confirm ---------- */

type ConfirmQuestion = {
  title: string;
  description: string;
  confirm: string;
  destructive?: boolean;
};

const confirmRequest = createStore<
  (ConfirmQuestion & { answer: (yes: boolean) => void }) | null
>(null);

/** Asks a yes/no question in a dialog; resolves true only on the confirm button. */
export function confirm(question: ConfirmQuestion) {
  return new Promise<boolean>((resolve) => {
    confirmRequest.set({
      ...question,
      answer: (yes) => {
        confirmRequest.set(null);
        resolve(yes);
      },
    });
  });
}

function ConfirmDialog() {
  const request = confirmRequest.use();
  const shown = useLast(request);

  return (
    <AlertDialog
      open={request !== null}
      onOpenChange={(open) => !open && request?.answer(false)}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{shown?.title}</AlertDialogTitle>
          <AlertDialogDescription>{shown?.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => request?.answer(false)}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            variant={shown?.destructive ? "destructive" : "default"}
            onClick={() => request?.answer(true)}
          >
            {shown?.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/* ---------- Rename ---------- */

/** The asset the rename dialog is for. */
export const renameRequest = createStore<WebAsset | null>(null);

function RenameDialog() {
  const close = () => renameRequest.set(null);

  return (
    <RequestDialog
      request={renameRequest.use()}
      onClose={close}
      className="sm:max-w-md"
    >
      {(asset) => <RenameForm asset={asset} onDone={close} />}
    </RequestDialog>
  );
}

function RenameForm({
  asset,
  onDone,
}: {
  asset: WebAsset;
  onDone: () => void;
}) {
  const { busy, submit } = useDialogRun(onDone);
  const [text, setText] = useState(asset.installedName);
  const [touched, setTouched] = useState(false);

  const name = text.trim();
  const problem = nameProblem(asset.kind, name);
  const renamed = asset.installedName !== asset.name;
  const target = { kind: asset.kind, name: asset.name, origin: asset.origin };
  const pending = `Renaming ${asset.installedName}…`;

  const rename = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!problem && name !== asset.installedName) {
      void submit(
        "renameAsset",
        { ...target, as: name },
        { pending, done: `Renamed ${asset.installedName} to ${name}` },
      );
    }
  };

  const reset = () =>
    void submit(
      "renameAsset",
      { ...target, reset: true },
      { pending, done: `${asset.name} uses its original name again` },
    );

  return (
    <form onSubmit={rename} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Rename {asset.installedName}</DialogTitle>
        <DialogDescription>
          Changes the name your coding tools see on this machine. The{" "}
          {kinds[asset.kind].one} keeps its original name{" "}
          <span className="font-medium text-foreground">{asset.name}</span> in
          the workspace.
        </DialogDescription>
      </DialogHeader>
      <Field data-invalid={touched && problem ? true : undefined}>
        <FieldLabel htmlFor="rename-input">Installed name</FieldLabel>
        <Input
          id="rename-input"
          value={text}
          spellCheck={false}
          autoComplete="off"
          className="font-mono"
          aria-invalid={touched && problem ? true : undefined}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => setTouched(true)}
        />
        {touched && problem ? (
          <FieldError>{problem}</FieldError>
        ) : (
          <FieldDescription>{nameRule(asset.kind)}</FieldDescription>
        )}
      </Field>
      <DialogFooter>
        {renamed ? (
          <Button
            type="button"
            variant="outline"
            className="sm:mr-auto"
            onClick={reset}
            disabled={busy}
          >
            Use original name
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          onClick={onDone}
          disabled={busy}
        >
          Cancel
        </Button>
        <BusyButton
          type="submit"
          busy={busy}
          disabled={name === asset.installedName}
        >
          Rename
        </BusyButton>
      </DialogFooter>
    </form>
  );
}

/* ---------- Name clash ---------- */

type ClashChoice = "rename-new" | "rename-installed" | "skip";

function ClashDialog() {
  const close = () => clashRequest.set(null);

  return (
    <RequestDialog
      request={clashRequest.use()}
      onClose={close}
      className="sm:max-w-lg"
    >
      {(clash) =>
        clash.type === "clash" ? (
          <ClashForm clash={clash} onDone={close} />
        ) : (
          <ToolClashForm clash={clash} onDone={close} />
        )
      }
    </RequestDialog>
  );
}

/** The name a clash rename suggests for the asset installed first: `team-web-lint`. */
const suggestedName = ({ name, origin }: ClashEvent["installed"]) =>
  `${origin.replaceAll("/", "-")}-${name}`;

function ClashForm({
  clash,
  onDone,
}: {
  clash: ClashEvent;
  onDone: () => void;
}) {
  const { kind, skipped, installed } = clash;
  const { one, many } = kinds[kind];
  const state = useAppState();
  const { busy, submit } = useDialogRun(onDone);
  const [choice, setChoice] = useState<ClashChoice>("rename-new");
  const [text, setText] = useState(skipped.rename);

  // Skipping disables the asset, which takes its ID.
  const skippedId = useMemo(
    () =>
      state.data?.assets.find(
        (a) =>
          a.kind === kind &&
          a.name === skipped.name &&
          a.origin === skipped.origin,
      )?.id,
    [state.data, kind, skipped],
  );

  const name = text.trim();
  const problem = choice === "skip" ? null : nameProblem(kind, name);

  const settle = (event: FormEvent) => {
    event.preventDefault();
    if (problem) {
      return;
    }

    if (choice === "skip") {
      if (skippedId) {
        void submit(
          "changeAssets",
          { change: "disable", kind, ids: [skippedId] },
          {
            pending: `Skipping ${skipped.name}…`,
            done: `Skipped ${skipped.name} from ${skipped.origin}`,
          },
        );
      }

      return;
    }

    const target = choice === "rename-new" ? skipped : installed;

    void submit(
      "renameAsset",
      { kind, name: target.name, origin: target.origin, as: name },
      {
        pending: `Renaming ${target.name}…`,
        done: `Installed ${target.name} from ${target.origin} as ${name}`,
      },
    );
  };

  return (
    <form onSubmit={settle} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>
          Two {many} named {installed.name}
        </DialogTitle>
        <DialogDescription>
          Your coding tools can only have one {one} per name, so sync skipped{" "}
          {skipped.name} from {skipped.origin}. Choose what to do.
        </DialogDescription>
      </DialogHeader>
      <RadioGroup
        value={choice}
        onValueChange={(value) => {
          const next = value as ClashChoice;
          setChoice(next);
          setText(
            next === "rename-installed"
              ? suggestedName(installed)
              : skipped.rename,
          );
        }}
        className="gap-2"
      >
        <Choice
          id="clash-rename-new"
          value="rename-new"
          current={choice}
          title={`Rename the new ${one}`}
          detail={`Install ${skipped.name} from ${skipped.origin} under another name.`}
        />
        <Choice
          id="clash-rename-installed"
          value="rename-installed"
          current={choice}
          title={`Rename the installed ${one}`}
          detail={`Give ${installed.name} from ${installed.origin} another name, so the new one keeps it.`}
        />
        {skippedId ? (
          <Choice
            id="clash-skip"
            value="skip"
            current={choice}
            title={`Skip the new ${one}`}
            detail="Disable it on this machine. You can enable it later."
          />
        ) : null}
      </RadioGroup>
      <Field data-invalid={problem ? true : undefined}>
        <FieldLabel htmlFor="clash-name">New name</FieldLabel>
        <Input
          id="clash-name"
          value={text}
          disabled={choice === "skip"}
          spellCheck={false}
          autoComplete="off"
          className="font-mono"
          aria-invalid={problem ? true : undefined}
          onChange={(event) => setText(event.target.value)}
        />
        {problem ? (
          <FieldError>{problem}</FieldError>
        ) : (
          <FieldDescription>{nameRule(kind)}</FieldDescription>
        )}
      </Field>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onDone}
          disabled={busy}
        >
          Cancel
        </Button>
        <BusyButton type="submit" busy={busy}>
          {choice === "skip" ? "Skip it" : "Rename and sync"}
        </BusyButton>
      </DialogFooter>
    </form>
  );
}

/* ---------- Override decisions ---------- */

function DecisionDialog() {
  const request = decisionRequest.use();

  return (
    <RequestDialog
      request={request}
      onClose={() => request?.answer(null)}
      className="sm:max-w-lg"
    >
      {({ conflicts, answer }) => (
        <DecisionForm conflicts={conflicts} answer={answer} />
      )}
    </RequestDialog>
  );
}

function DecisionForm({
  conflicts,
  answer,
}: {
  conflicts: readonly Conflict[];
  answer: (resolution: Resolution | null) => void;
}) {
  // Every asset keeps the person's earlier choice unless they say otherwise.
  const [cleared, setCleared] = useState<ReadonlySet<string>>(new Set());

  const resolve = (clears: (id: string) => boolean) =>
    answer({
      type: "per-asset",
      decisions: conflicts.map(({ asset }) => ({
        assetId: asset.id,
        choice: clears(asset.id) ? "clear" : "preserve",
      })),
    });

  return (
    <>
      <DialogHeader>
        <DialogTitle>Keep your earlier choices?</DialogTitle>
        <DialogDescription>
          This change would bring back assets you removed or disabled on this
          machine. Keep each choice, or clear it so the asset comes back.
        </DialogDescription>
      </DialogHeader>
      <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border">
        {conflicts.map(({ asset, excluded }) => {
          const what = excluded ? "Removed" : "Disabled";

          return (
            <li
              key={asset.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5"
            >
              <div className="min-w-32 flex-1">
                <p className="truncate text-sm font-medium">{asset.name}</p>
                <p className="text-xs text-muted-foreground">
                  {what} by you · {kinds[asset.kind].one}
                </p>
              </div>
              <RadioGroup
                value={cleared.has(asset.id) ? "clear" : "preserve"}
                onValueChange={(value) =>
                  setCleared((current) => {
                    const next = new Set(current);
                    if (value === "clear") {
                      next.add(asset.id);
                    } else {
                      next.delete(asset.id);
                    }

                    return next;
                  })
                }
                className="flex w-auto gap-3"
                aria-label={`What to do with ${asset.name}`}
              >
                <Label className="gap-1.5 font-normal">
                  <RadioGroupItem value="preserve" />
                  Keep {what.toLowerCase()}
                </Label>
                <Label className="gap-1.5 font-normal">
                  <RadioGroupItem value="clear" />
                  Bring back
                </Label>
              </RadioGroup>
            </li>
          );
        })}
      </ul>
      <DialogFooter>
        <Button
          variant="ghost"
          className="sm:mr-auto"
          onClick={() => answer(null)}
        >
          Cancel
        </Button>
        <Button variant="outline" onClick={() => resolve(() => true)}>
          Bring all back
        </Button>
        <Button onClick={() => resolve((id) => cleared.has(id))}>
          Continue
        </Button>
      </DialogFooter>
    </>
  );
}

/* ---------- Report ---------- */

/** Everything a change did or left to do, opened from its message. */
function ReportDialog() {
  const home = useAppState().data?.home ?? "";
  // A row may hold several lines, such as the files a value was written to.
  const short = (row: string) =>
    row
      .split("\n")
      .map((line) => tildePath(line, home))
      .join("\n");

  return (
    <RequestDialog
      request={reportRequest.use()}
      onClose={() => reportRequest.set(null)}
      className="sm:max-w-xl"
    >
      {(report) => (
        <>
          <DialogHeader>
            <DialogTitle>{report.title}</DialogTitle>
            <DialogDescription>{report.summary}</DialogDescription>
          </DialogHeader>
          <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border">
            {report.rows.map((row, index) => (
              <li key={index} className="px-3 py-2 text-sm whitespace-pre-line">
                <Message text={short(row)} />
              </li>
            ))}
          </ul>
        </>
      )}
    </RequestDialog>
  );
}

export function Dialogs() {
  return (
    <>
      <ConfirmDialog />
      <RenameDialog />
      <ClashDialog />
      <DecisionDialog />
      <ReportDialog />
    </>
  );
}
