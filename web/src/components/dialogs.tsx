/**
 * The app's dialogs, mounted once. Each opens from a store, so any page or
 * toast can ask a question and wait for the answer.
 */
import { useMemo, useState, type FormEvent } from "react";
import { validAssetName, validMcpName } from "../../../src/shared/patterns";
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
  Dialog,
  DialogContent,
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
import {
  clashRequest,
  decisionRequest,
  syncReport,
  useRun,
  type Resolution,
} from "@/lib/actions";
import { createStore } from "@/lib/store";
import { kinds, type AssetKind, type WebAsset } from "@/lib/labels";
import { useAppState } from "@/lib/queries";
import { summarize } from "@/lib/sync-summary";
import { cn } from "@/lib/utils";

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

  return (
    <AlertDialog
      open={request !== null}
      onOpenChange={(open) => !open && request?.answer(false)}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{request?.title}</AlertDialogTitle>
          <AlertDialogDescription>
            {request?.description}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => request?.answer(false)}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            variant={request?.destructive ? "destructive" : "default"}
            onClick={() => request?.answer(true)}
          >
            {request?.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/* ---------- Rename ---------- */

/** The asset the rename dialog is for. */
export const renameRequest = createStore<WebAsset | null>(null);

function nameProblem(kind: AssetKind, name: string) {
  if (!name) {
    return "Enter a name.";
  }

  const valid = kind === "mcp" ? validMcpName(name) : validAssetName(name);
  if (valid) {
    return null;
  }

  return kind === "mcp"
    ? "Use letters, numbers, underscores and hyphens, at most 64 characters."
    : "Use lowercase letters, numbers and single hyphens, at most 64 characters.";
}

function RenameDialog() {
  const asset = renameRequest.use();
  const run = useRun();
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);

  // Each new request starts from the asset's current name.
  const [shown, setShown] = useState(asset);
  if (asset !== shown) {
    setShown(asset);
    if (asset) {
      setName(asset.installedName);
      setTouched(false);
    }
  }

  if (!asset) {
    return <Dialog open={false} />;
  }

  const problem = nameProblem(asset.kind, name.trim());
  const renamed = asset.installedName !== asset.name;
  const close = () => renameRequest.set(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (problem || name.trim() === asset.installedName) {
      return;
    }

    close();
    await run(
      "renameAsset",
      {
        kind: asset.kind,
        name: asset.name,
        origin: asset.origin,
        as: name.trim(),
      },
      {
        pending: `Renaming ${asset.installedName}…`,
        done: `Renamed ${asset.installedName} to ${name.trim()}`,
      },
    );
  };

  const reset = async () => {
    close();
    await run(
      "renameAsset",
      { kind: asset.kind, name: asset.name, origin: asset.origin, reset: true },
      {
        pending: `Renaming ${asset.installedName}…`,
        done: `${asset.name} uses its published name again`,
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>Rename {asset.installedName}</DialogTitle>
            <DialogDescription>
              Changes the name your coding tools see on this machine. The{" "}
              {kinds[asset.kind].one} keeps its published name{" "}
              <span className="font-medium text-foreground">{asset.name}</span>{" "}
              in the workspace.
            </DialogDescription>
          </DialogHeader>
          <Field data-invalid={touched && problem ? true : undefined}>
            <FieldLabel htmlFor="rename-input">Installed name</FieldLabel>
            <Input
              id="rename-input"
              autoFocus
              value={name}
              spellCheck={false}
              autoComplete="off"
              className="font-mono"
              aria-invalid={touched && problem ? true : undefined}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => setTouched(true)}
            />
            {touched && problem ? (
              <FieldError>{problem}</FieldError>
            ) : (
              <FieldDescription>
                {asset.kind === "mcp"
                  ? "Letters, numbers, underscores and hyphens."
                  : "Lowercase letters, numbers and single hyphens."}
              </FieldDescription>
            )}
          </Field>
          <DialogFooter className="sm:justify-between">
            {renamed ? (
              <Button type="button" variant="ghost" onClick={reset}>
                Use published name
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={name.trim() === asset.installedName}
              >
                Rename
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- Name clash ---------- */

type ClashChoice = "rename-new" | "rename-installed" | "skip";

function ClashDialog() {
  const clash = clashRequest.use();
  const state = useAppState();
  const run = useRun();
  const [choice, setChoice] = useState<ClashChoice>("rename-new");
  const [name, setName] = useState("");

  const [shown, setShown] = useState(clash);
  if (clash !== shown) {
    setShown(clash);
    if (clash) {
      setChoice("rename-new");
      setName(clash.skipped.rename);
    }
  }

  const skipped = useMemo(
    () =>
      clash
        ? state.data?.assets.find(
            (a) =>
              a.kind === clash.kind &&
              a.name === clash.skipped.name &&
              a.origin === clash.skipped.origin,
          )
        : undefined,
    [clash, state.data],
  );

  if (!clash) {
    return <Dialog open={false} />;
  }

  const close = () => clashRequest.set(null);
  const renaming = choice !== "skip";
  const problem = renaming ? nameProblem(clash.kind, name.trim()) : null;
  const one = kinds[clash.kind].one;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (problem) {
      return;
    }

    close();
    if (choice === "skip") {
      if (skipped) {
        await run(
          "changeAssets",
          { change: "disable", kind: clash.kind, ids: [skipped.id] },
          {
            pending: `Skipping ${clash.skipped.name}…`,
            done: `Skipped ${clash.skipped.name} from ${clash.skipped.origin}`,
          },
        );
      }

      return;
    }

    const target = choice === "rename-new" ? clash.skipped : clash.installed;

    await run(
      "renameAsset",
      {
        kind: clash.kind,
        name: target.name,
        origin: target.origin,
        as: name.trim(),
      },
      {
        pending: `Renaming ${target.name}…`,
        done: `Installed ${target.name} from ${target.origin} as ${name.trim()}`,
      },
    );
  };

  const options: { value: ClashChoice; title: string; detail: string }[] = [
    {
      value: "rename-new",
      title: `Rename the new ${one}`,
      detail: `Install ${clash.skipped.name} from ${clash.skipped.origin} under another name.`,
    },
    {
      value: "rename-installed",
      title: `Rename the installed ${one}`,
      detail: `Give ${clash.installed.name} from ${clash.installed.origin} another name, so the new one keeps it.`,
    },
    {
      value: "skip",
      title: `Skip the new ${one}`,
      detail: "Disable it on this machine. You can enable it later.",
    },
  ];

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>
              Two {kinds[clash.kind].many} named {clash.installed.name}
            </DialogTitle>
            <DialogDescription>
              Your coding tools can only have one {one} per name, so sync
              skipped {clash.skipped.name} from {clash.skipped.origin}. Choose
              what to do.
            </DialogDescription>
          </DialogHeader>
          <RadioGroup
            value={choice}
            onValueChange={(value) => {
              const next = value as ClashChoice;
              setChoice(next);
              setName(
                next === "rename-installed"
                  ? `${clash.installed.origin.replaceAll("/", "-")}-${clash.installed.name}`
                  : clash.skipped.rename,
              );
            }}
            className="gap-2"
          >
            {options.map((option) => (
              <Label
                key={option.value}
                htmlFor={`clash-${option.value}`}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal transition-colors hover:bg-muted/50",
                  choice === option.value && "border-primary/50 bg-primary/5",
                )}
              >
                <RadioGroupItem
                  id={`clash-${option.value}`}
                  value={option.value}
                  className="mt-0.5"
                />
                <span className="grid gap-0.5">
                  <span className="text-sm font-medium">{option.title}</span>
                  <span className="text-sm text-muted-foreground">
                    {option.detail}
                  </span>
                </span>
              </Label>
            ))}
          </RadioGroup>
          {renaming ? (
            <Field data-invalid={problem ? true : undefined}>
              <FieldLabel htmlFor="clash-name">New name</FieldLabel>
              <Input
                id="clash-name"
                value={name}
                spellCheck={false}
                className="font-mono"
                onChange={(event) => setName(event.target.value)}
              />
              {problem ? <FieldError>{problem}</FieldError> : null}
            </Field>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit">
              {choice === "skip" ? "Skip it" : "Rename and sync"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- Override decisions ---------- */

function DecisionDialog() {
  const request = decisionRequest.use();
  const [choices, setChoices] = useState<Record<string, "preserve" | "clear">>(
    {},
  );

  // Each request starts with every asset keeping its own choices.
  const [shown, setShown] = useState(request);
  if (request !== shown) {
    setShown(request);
    if (request) {
      setChoices(
        Object.fromEntries(
          request.conflicts.map((c) => [c.asset.id, "preserve" as const]),
        ),
      );
    }
  }

  if (!request) {
    return <Dialog open={false} />;
  }

  const resolve = (all?: "preserve" | "clear") => {
    const resolution: Resolution = {
      type: "per-asset",
      decisions: request.conflicts.map((c) => ({
        assetId: c.asset.id,
        choice: all ?? choices[c.asset.id] ?? "preserve",
      })),
    };

    request.answer(resolution);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && request.answer(null)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Keep your earlier choices?</DialogTitle>
          <DialogDescription>
            This change would bring back assets you removed or disabled on this
            machine. Keep each choice, or clear it so the asset comes back.
          </DialogDescription>
        </DialogHeader>
        <ul className="-mx-1 max-h-72 divide-y overflow-y-auto rounded-lg border">
          {request.conflicts.map((conflict) => {
            const id = conflict.asset.id;
            const what = conflict.excluded ? "Removed" : "Disabled";

            return (
              <li key={id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {conflict.asset.name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {what} by you · {kinds[conflict.asset.kind].one}
                  </p>
                </div>
                <RadioGroup
                  value={choices[id] ?? "preserve"}
                  onValueChange={(value) =>
                    setChoices((current) => ({
                      ...current,
                      [id]: value === "clear" ? "clear" : "preserve",
                    }))
                  }
                  className="flex gap-3"
                  aria-label={`What to do with ${conflict.asset.name}`}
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
        <DialogFooter className="sm:justify-between">
          <Button variant="ghost" onClick={() => request.answer(null)}>
            Cancel
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => resolve("clear")}>
              Bring all back
            </Button>
            <Button onClick={() => resolve()}>Continue</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- Sync report ---------- */

function SyncReportDialog() {
  const report = syncReport.use();
  if (!report) {
    return <Dialog open={false} />;
  }

  const summary = summarize(report.events);
  const rows = report.events.flatMap((event) => {
    if (
      event.type === "native" &&
      event.kind !== "knowledge" &&
      event.kind !== "sync"
    ) {
      return event.action === "unchanged"
        ? []
        : [`${event.action} ${event.name} (${event.kind}) in ${event.harness}`];
    }

    if (
      event.type === "installed" ||
      event.type === "updated" ||
      event.type === "removed"
    ) {
      return [`${event.type} Skill link ${event.link.target}`];
    }

    if (event.type === "unsupported") {
      return [`${event.name}: ${event.reason}`];
    }

    if (event.type === "invalid") {
      return [`${event.name} is invalid: ${event.reason}`];
    }

    if (event.type === "unset-variable") {
      return [
        `${event.server} needs ${event.variable}, which has no value here`,
      ];
    }

    if (event.type === "notice") {
      return [event.message];
    }

    if (event.type === "clash") {
      return [
        `${event.skipped.name} from ${event.skipped.origin} was skipped: ${event.installed.name} from ${event.installed.origin} has the name`,
      ];
    }

    return [];
  });

  return (
    <Dialog open onOpenChange={(open) => !open && syncReport.set(null)}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{report.title}</DialogTitle>
          <DialogDescription>{summary.headline}</DialogDescription>
        </DialogHeader>
        {rows.length ? (
          <ul className="max-h-80 space-y-1 overflow-y-auto rounded-lg border bg-muted/30 p-3 font-mono text-xs">
            {rows.map((row, index) => (
              <li key={index} className="break-words">
                {row}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nothing else to report.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function Dialogs() {
  return (
    <>
      <ConfirmDialog />
      <RenameDialog />
      <ClashDialog />
      <DecisionDialog />
      <SyncReportDialog />
    </>
  );
}
