/**
 * `skills add` and `hooks add`: look at a folder or Git repo first, then choose
 * what to take from it and how it stays current.
 */
import { useMemo, useState, type FormEvent, type RefObject } from "react";
import { ArrowLeftIcon, FolderIcon, GitBranchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { RadioGroup } from "@/components/ui/radio-group";
import { BusyButton } from "./busy-button";
import { Choice } from "./choice";
import { FixSteps } from "./fix-steps";
import { Message } from "./message";
import { SearchInput } from "./search-input";
import { call, type Output } from "@/lib/api";
import { errorText, useDialogRun } from "@/lib/actions";
import { countOrName, kinds, plural } from "@/lib/labels";
import { nameProblem } from "@/lib/names";
import { useAppState } from "@/lib/queries";
import { useStepTitle } from "@/lib/use-step-title";

type PackageKind = "skill" | "hook";

type Preview = Output<"previewAdd">;

type Candidate = Preview["candidates"][number];

type UpdateMode = "manual" | "fork" | "auto";

type StepTitle = RefObject<HTMLHeadingElement | null>;

const updateModes: { value: UpdateMode; title: string; detail: string }[] = [
  {
    value: "manual",
    title: "Update when I ask",
    detail:
      "Remembers the repo. Check for updates shows what changed there, and takes it.",
  },
  {
    value: "fork",
    title: "Fork",
    detail: "Your own copy. BarnDog forgets where it came from.",
  },
  {
    value: "auto",
    title: "Update automatically",
    detail:
      "Every sync takes the latest. Anyone who can push to that repo can change what runs here.",
  },
];

/** What a source needs to hold for something to be found there. */
const lookedFor: Record<PackageKind, string> = {
  skill: "A Skill is a folder with a SKILL.md.",
  hook: "A Hook is a folder with a hook.yaml.",
};

const sourceExample: Record<PackageKind, string> = {
  skill: "~/my-skills or https://github.com/owner/repo",
  hook: "https://github.com/owner/repo",
};

export function AddPackages({
  kind,
  onDone,
}: {
  kind: PackageKind;
  onDone: () => void;
}) {
  const [source, setSource] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const title = useStepTitle(preview);

  return preview ? (
    <ChooseStep
      title={title}
      kind={kind}
      source={source.trim()}
      preview={preview}
      onBack={() => setPreview(null)}
      onDone={onDone}
    />
  ) : (
    <SourceStep
      title={title}
      kind={kind}
      source={source}
      onSource={setSource}
      onFound={setPreview}
      onDone={onDone}
    />
  );
}

/** The folders a source has that BarnDog can't use, and why. */
function Skipped({ lines }: { lines: string[] }) {
  return (
    <ul className="space-y-0.5 pl-4 text-xs text-muted-foreground">
      {lines.map((line) => (
        <li key={line}>
          <Message text={line} />
        </li>
      ))}
    </ul>
  );
}

function SourceStep({
  title,
  kind,
  source,
  onSource,
  onFound,
  onDone,
}: {
  title: StepTitle;
  kind: PackageKind;
  source: string;
  onSource: (source: string) => void;
  onFound: (preview: Preview) => void;
  onDone: () => void;
}) {
  const words = kinds[kind];
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState<ReturnType<typeof errorText> | null>(
    null,
  );

  const [skipped, setSkipped] = useState<string[]>([]);

  const look = async (event: FormEvent) => {
    event.preventDefault();
    if (!source.trim() || looking) {
      return;
    }

    setLooking(true);
    setProblem(null);
    setSkipped([]);
    try {
      const found = await call("previewAdd", { kind, source: source.trim() });
      if (found.candidates.length) {
        onFound(found);

        return;
      }

      setSkipped(found.skipped);
      setProblem({
        title: found.skipped.length
          ? `No ${words.many} there can be added.`
          : `No ${words.many} found there. ${lookedFor[kind]}`,
      });
    } catch (error) {
      setProblem(errorText(error));
    }

    setLooking(false);
  };

  return (
    <form onSubmit={(event) => void look(event)} className="grid gap-5">
      <DialogHeader>
        <DialogTitle ref={title} tabIndex={-1} className="outline-none">
          Add {words.many}
        </DialogTitle>
        <DialogDescription>
          {kind === "skill"
            ? "From a folder on this machine or a Git repo."
            : "From a Git repo."}{" "}
          BarnDog copies them into your local folder and installs them in your
          coding tools.
        </DialogDescription>
      </DialogHeader>
      <Field data-invalid={problem ? true : undefined}>
        <FieldLabel htmlFor="add-source">
          {kind === "skill" ? "Folder or repo" : "Repo"}
        </FieldLabel>
        <Input
          id="add-source"
          value={source}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={problem ? true : undefined}
          placeholder={sourceExample[kind]}
          className="font-mono"
          onChange={(event) => onSource(event.target.value)}
        />
        {problem ? (
          <>
            <FieldError>
              <Message text={problem.title} />
            </FieldError>
            <Skipped lines={skipped} />
            <FixSteps fix={problem.fix} command={problem.command} />
          </>
        ) : (
          <FieldDescription>
            A link to a folder inside a repo looks only there. Git uses your own
            credentials for private repos.
          </FieldDescription>
        )}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <BusyButton type="submit" busy={looking} disabled={!source.trim()}>
          {looking ? "Looking…" : `Look for ${words.many}`}
        </BusyButton>
      </DialogFooter>
    </form>
  );
}

/** Why these can't be added as they are: a name the local folder already has, or can't have. */
function namesProblem(
  kind: PackageKind,
  picked: readonly Candidate[],
  given: { name: string; taken: ReadonlySet<string> },
) {
  const { one, many } = kinds[kind];
  const { name, taken } = given;
  const [first] = picked;
  if (picked.length === 1 && first) {
    if (taken.has(name || first.name)) {
      return `You already have a ${one} named ${name || first.name}. Give this one another name.`;
    }

    return name ? nameProblem(kind, name) : null;
  }

  const repeated = picked.filter((c) => taken.has(c.name)).map((c) => c.name);
  if (!repeated.length) {
    return null;
  }

  return repeated.length === 1
    ? `You already have a ${one} named ${repeated[0]}. Add this one on its own, under another name.`
    : `You already have ${many} named ${repeated.join(", ")}. Add these one at a time, under other names.`;
}

function ChooseStep({
  title,
  kind,
  source,
  preview,
  onBack,
  onDone,
}: {
  title: StepTitle;
  kind: PackageKind;
  source: string;
  preview: Preview;
  onBack: () => void;
  onDone: () => void;
}) {
  const words = kinds[kind];
  const { candidates, skipped, folder } = preview;
  const state = useAppState();
  const { busy, submit } = useDialogRun(onDone);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    // One Skill or Hook leaves nothing to choose.
    () => new Set(candidates.length === 1 ? candidates.map((c) => c.root) : []),
  );

  const [filter, setFilter] = useState("");
  const [mode, setMode] = useState<UpdateMode>("manual");
  const [transfer, setTransfer] = useState<"copy" | "move">("copy");
  const [nameText, setNameText] = useState("");

  const taken = useMemo(
    () =>
      new Set(
        state.data?.assets
          .filter((asset) => asset.kind === kind && asset.origin === "local")
          .map((asset) => asset.name),
      ),
    [state.data, kind],
  );

  const terms = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const visible = candidates.filter((c) =>
    terms.every((term) =>
      `${c.name} ${c.root} ${c.description}`.toLowerCase().includes(term),
    ),
  );

  const picked = candidates.filter((c) => chosen.has(c.root));
  const single = picked.length === 1;
  const name = single ? nameText.trim() : "";
  const problem = namesProblem(kind, picked, { name, taken });

  // "Choose all" leaves out what would stop the rest from being added.
  const fresh = visible.filter((c) => !taken.has(c.name));
  const allChosen = fresh.length > 0 && fresh.every((c) => chosen.has(c.root));

  const choose = (some: readonly Candidate[], on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      for (const { root } of some) {
        if (on) {
          next.add(root);
        } else {
          next.delete(root);
        }
      }

      return next;
    });

  const add = () => {
    const moved = folder && transfer === "move";

    void submit(
      "addPackages",
      {
        kind,
        source,
        only: picked.map((c) => c.root),
        ...(name ? { as: name } : {}),
        ...(folder ? { transfer } : { updates: mode }),
      },
      {
        pending: `Adding ${countOrName(
          picked.map((c) => name || c.name),
          words,
        )}…`,
        done: ({ added }) =>
          `${moved ? "Moved" : "Added"} ${countOrName(added, words)}`,
        notes: ({ notes }) => notes,
      },
    );
  };

  return (
    <div className="grid grid-cols-1 gap-5">
      <DialogHeader>
        <DialogTitle ref={title} tabIndex={-1} className="outline-none">
          Choose {words.many} to add
        </DialogTitle>
        <DialogDescription className="flex min-w-0 items-center gap-1.5">
          {folder ? (
            <FolderIcon className="size-3.5 shrink-0" />
          ) : (
            <GitBranchIcon className="size-3.5 shrink-0" />
          )}
          <span className="truncate font-mono text-xs">{source}</span>
          <span className="shrink-0">
            · {plural(candidates.length, words.one, words.many)} found
          </span>
        </DialogDescription>
      </DialogHeader>

      <div className="min-w-0 space-y-2">
        {candidates.length > 7 ? (
          <SearchInput
            value={filter}
            onChange={setFilter}
            placeholder={`Filter ${candidates.length} ${words.many}…`}
            shortcut={false}
          />
        ) : null}
        <div className="flex items-center justify-between px-1 text-xs text-muted-foreground">
          <span data-numeric>{chosen.size} chosen</span>
          {fresh.length > 1 ? (
            <button
              type="button"
              className="rounded-sm font-medium text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              onClick={() => choose(fresh, !allChosen)}
            >
              {allChosen ? "Choose none" : `Choose all ${fresh.length}`}
            </button>
          ) : null}
        </div>
        <ul className="max-h-64 divide-y overflow-y-auto rounded-lg border">
          {visible.map((candidate) => (
            <CandidateRow
              key={candidate.root || "root"}
              candidate={candidate}
              chosen={chosen.has(candidate.root)}
              taken={taken.has(candidate.name)}
              onChoose={(on) => choose([candidate], on)}
            />
          ))}
          {!visible.length ? (
            <li className="px-3 py-6 text-center text-sm text-muted-foreground">
              Nothing matches “{filter}”.
            </li>
          ) : null}
        </ul>
        {skipped.length ? (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">
              {plural(skipped.length, "folder")} skipped
            </summary>
            <Skipped lines={skipped} />
          </details>
        ) : null}
        {problem && !single ? <FieldError>{problem}</FieldError> : null}
      </div>

      {single ? (
        <Field data-invalid={problem ? true : undefined}>
          <FieldLabel htmlFor="add-name">Name (optional)</FieldLabel>
          <Input
            id="add-name"
            value={nameText}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={problem ? true : undefined}
            placeholder={picked[0]?.name}
            className="font-mono"
            onChange={(event) => setNameText(event.target.value)}
          />
          {problem ? <FieldError>{problem}</FieldError> : null}
        </Field>
      ) : null}

      <fieldset className="min-w-0 space-y-2">
        <legend className="mb-2 text-sm font-medium">
          {folder ? "Copy or move them?" : "How should they stay up to date?"}
        </legend>
        {folder ? (
          <RadioGroup
            value={transfer}
            onValueChange={(value) =>
              setTransfer(value === "move" ? "move" : "copy")
            }
            className="gap-2"
          >
            <Choice
              id="transfer-copy"
              value="copy"
              current={transfer}
              title="Copy"
              detail="Leaves the original where it is. Later edits to it won't carry over."
            />
            <Choice
              id="transfer-move"
              value="move"
              current={transfer}
              title="Move"
              detail="Deletes the added files from the original folder once they're in your local folder."
            />
          </RadioGroup>
        ) : (
          <RadioGroup
            value={mode}
            onValueChange={(value) =>
              setMode((value as UpdateMode) ?? "manual")
            }
            className="gap-2"
          >
            {updateModes.map((m) => (
              <Choice
                key={m.value}
                id={`mode-${m.value}`}
                value={m.value}
                current={mode}
                title={m.title}
                detail={m.detail}
              />
            ))}
          </RadioGroup>
        )}
      </fieldset>

      <DialogFooter className="sm:justify-between">
        <Button variant="ghost" onClick={onBack} disabled={busy}>
          <ArrowLeftIcon data-icon="inline-start" />
          Back
        </Button>
        <BusyButton
          busy={busy}
          onClick={add}
          disabled={!picked.length || Boolean(problem)}
        >
          Add{" "}
          {picked.length
            ? plural(picked.length, words.one, words.many)
            : words.many}
        </BusyButton>
      </DialogFooter>
    </div>
  );
}

function CandidateRow({
  candidate,
  chosen,
  taken,
  onChoose,
}: {
  candidate: Candidate;
  chosen: boolean;
  /** The local folder already has one with this name. */
  taken: boolean;
  onChoose: (on: boolean) => void;
}) {
  const id = `candidate-${candidate.root || "root"}`;

  return (
    <li>
      <label
        htmlFor={id}
        className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-muted/40"
      >
        <Checkbox
          id={id}
          checked={chosen}
          className="mt-0.5"
          onCheckedChange={(on) => onChoose(on === true)}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="truncate text-sm font-medium">
              {candidate.name}
            </span>
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
              {candidate.root || "repo root"}
            </span>
            {taken ? (
              <span className="shrink-0 text-xs text-muted-foreground">
                Name in use
              </span>
            ) : null}
          </span>
          {candidate.description ? (
            <span className="line-clamp-2 text-xs text-muted-foreground">
              {candidate.description}
            </span>
          ) : null}
        </span>
      </label>
    </li>
  );
}
