/**
 * Adds Skills, Hooks or MCP servers to the local folder, as `skills add`,
 * `hooks add` and `mcp add` do: look at a source first, choose what to take
 * and how it stays current, then add and sync.
 */
import { useMemo, useState, type FormEvent } from "react";
import {
  ArrowLeftIcon,
  CheckIcon,
  FolderIcon,
  GitBranchIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Label } from "@/components/ui/label";
import { RadioGroup } from "@/components/ui/radio-group";
import { Choice } from "./choice";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SearchInput } from "./search-input";
import { call, type Output } from "@/lib/api";
import { errorText, useRun } from "@/lib/actions";
import { createStore } from "@/lib/store";
import { kinds, plural, type AssetKind } from "@/lib/labels";
import { navigate } from "@/lib/router";

/** Which kind the add dialog is adding; null when it's closed. */
export const addRequest = createStore<AssetKind | null>(null);

type Preview = Output<"previewAdd">;

type UpdateMode = "manual" | "fork" | "auto";

const updateModes: { value: UpdateMode; title: string; detail: string }[] = [
  {
    value: "manual",
    title: "Update when I ask",
    detail:
      "Remembers the repo. Update imported pulls the latest and shows what changed.",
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

export function AddDialog() {
  const kind = addRequest.use();
  const close = () => addRequest.set(null);

  return (
    <Dialog open={kind !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-xl">
        {kind === "mcp" ? <AddMcp onDone={close} /> : null}
        {kind === "skill" || kind === "hook" ? (
          <AddPackages key={kind} kind={kind} onDone={close} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function AddPackages({
  kind,
  onDone,
}: {
  kind: "skill" | "hook";
  onDone: () => void;
}) {
  const words = kinds[kind];
  const run = useRun();
  const [source, setSource] = useState("");
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState<{
    title: string;
    fix?: string;
  } | null>(null);

  const [preview, setPreview] = useState<Preview | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [mode, setMode] = useState<UpdateMode>("manual");
  const [transfer, setTransfer] = useState<"copy" | "move">("copy");
  const [as, setAs] = useState("");

  const look = async (event: FormEvent) => {
    event.preventDefault();
    if (!source.trim()) {
      return;
    }

    setLooking(true);
    setProblem(null);
    try {
      const found = await call("previewAdd", { kind, source: source.trim() });
      if (!found.candidates.length) {
        setProblem({
          title: `No ${words.many} found there. ${kind === "skill" ? "A Skill is a folder with a SKILL.md." : "A Hook is a folder with hook.yaml."}`,
        });
      } else {
        setPreview(found);
        setChosen(
          new Set(
            found.candidates.length === 1
              ? [found.candidates[0]?.root ?? ""]
              : [],
          ),
        );
      }
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setLooking(false);
    }
  };

  const visible = useMemo(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);

    return (preview?.candidates ?? []).filter((c) =>
      words.every((w) =>
        `${c.name} ${c.root} ${c.description}`.toLowerCase().includes(w),
      ),
    );
  }, [preview, filter]);

  const add = async () => {
    if (!preview || !chosen.size) {
      return;
    }

    onDone();
    const count = chosen.size;
    await run(
      "addPackages",
      {
        kind,
        source: source.trim(),
        only: [...chosen],
        ...(count === 1 && as.trim() ? { as: as.trim() } : {}),
        ...(preview.folder ? { transfer } : { updates: mode }),
      },
      {
        pending: `Adding ${plural(count, words.one, words.many)}…`,
        done: (report) =>
          report.lines.at(-1) ??
          `Added ${plural(count, words.one, words.many)}`,
      },
    );
  };

  if (!preview) {
    return (
      <form onSubmit={look} className="grid gap-5">
        <DialogHeader>
          <DialogTitle>Add {words.many}</DialogTitle>
          <DialogDescription>
            From a folder on this machine or a Git repo. BarnDog copies them
            into your local folder and installs them in your coding tools.
          </DialogDescription>
        </DialogHeader>
        <Field data-invalid={problem ? true : undefined}>
          <FieldLabel htmlFor="add-source">Folder or repo</FieldLabel>
          <Input
            id="add-source"
            autoFocus
            value={source}
            spellCheck={false}
            placeholder={
              kind === "skill"
                ? "~/my-skills or https://github.com/owner/repo"
                : "https://github.com/owner/repo"
            }
            className="font-mono"
            onChange={(e) => setSource(e.target.value)}
          />
          {problem ? (
            <FieldError>
              {problem.title}
              {problem.fix ? (
                <span className="block text-muted-foreground">
                  Fix: {problem.fix}
                </span>
              ) : null}
            </FieldError>
          ) : (
            <FieldDescription>
              A link to a folder inside a repo looks only there. Git uses your
              own credentials for private repos.
            </FieldDescription>
          )}
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={!source.trim() || looking}>
            {looking ? "Looking…" : "Look for " + words.many}
          </Button>
        </DialogFooter>
      </form>
    );
  }

  const { candidates, skipped, folder } = preview;
  const allVisibleChosen =
    visible.length > 0 && visible.every((c) => chosen.has(c.root));

  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Choose {words.many} to add</DialogTitle>
        <DialogDescription className="flex items-center gap-1.5">
          {folder ? (
            <FolderIcon className="size-3.5" />
          ) : (
            <GitBranchIcon className="size-3.5" />
          )}
          <span className="truncate font-mono text-xs">{source}</span>
          <span>
            · {plural(candidates.length, words.one, words.many)} found
          </span>
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-2">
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
          {visible.length > 1 ? (
            <button
              type="button"
              className="font-medium text-foreground hover:underline"
              onClick={() =>
                setChosen((current) => {
                  const next = new Set(current);
                  for (const c of visible) {
                    if (allVisibleChosen) {
                      next.delete(c.root);
                    } else {
                      next.add(c.root);
                    }
                  }

                  return next;
                })
              }
            >
              {allVisibleChosen
                ? "Choose none"
                : `Choose all ${visible.length}`}
            </button>
          ) : null}
        </div>
        <ul className="max-h-64 divide-y overflow-y-auto overscroll-contain rounded-lg border">
          {visible.map((candidate) => {
            const id = `candidate-${candidate.root || "root"}`;
            const on = chosen.has(candidate.root);

            return (
              <li key={candidate.root || "root"}>
                <label
                  htmlFor={id}
                  className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-muted/40"
                >
                  <Checkbox
                    id={id}
                    checked={on}
                    className="mt-0.5"
                    onCheckedChange={(value) =>
                      setChosen((current) => {
                        const next = new Set(current);
                        if (value) {
                          next.add(candidate.root);
                        } else {
                          next.delete(candidate.root);
                        }

                        return next;
                      })
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="truncate text-sm font-medium">
                        {candidate.name}
                      </span>
                      <span className="truncate font-mono text-xs text-muted-foreground">
                        {candidate.root || "repo root"}
                      </span>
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
          })}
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
            <ul className="mt-1 space-y-0.5 pl-4">
              {skipped.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>

      {chosen.size === 1 ? (
        <Field>
          <FieldLabel htmlFor="add-as">Name (optional)</FieldLabel>
          <Input
            id="add-as"
            value={as}
            spellCheck={false}
            placeholder={candidates.find((c) => chosen.has(c.root))?.name}
            className="font-mono"
            onChange={(e) => setAs(e.target.value)}
          />
        </Field>
      ) : null}

      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium">
          {folder ? "Copy or move them?" : "How should they stay up to date?"}
        </legend>
        {folder ? (
          <RadioGroup
            value={transfer}
            onValueChange={(v) => setTransfer(v === "move" ? "move" : "copy")}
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
            onValueChange={(v) => setMode((v as UpdateMode) ?? "manual")}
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
        <Button variant="ghost" onClick={() => setPreview(null)}>
          <ArrowLeftIcon data-icon="inline-start" />
          Back
        </Button>
        <Button onClick={add} disabled={!chosen.size}>
          <CheckIcon data-icon="inline-start" />
          Add{" "}
          {chosen.size
            ? plural(chosen.size, words.one, words.many)
            : words.many}
        </Button>
      </DialogFooter>
    </div>
  );
}

function AddMcp({ onDone }: { onDone: () => void }) {
  const run = useRun();
  const [json, setJson] = useState("");
  const [as, setAs] = useState("");
  const [oauth, setOauth] = useState(false);
  const [replace, setReplace] = useState(false);
  const [touched, setTouched] = useState(false);

  let problem: string | null = null;
  if (!json.trim()) {
    problem = "Paste the server's JSON.";
  } else {
    try {
      JSON.parse(json);
    } catch {
      problem = "That isn't valid JSON yet.";
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (problem) {
      return;
    }

    onDone();
    await run(
      "addMcp",
      {
        json,
        ...(as.trim() ? { as: as.trim() } : {}),
        ...(oauth ? { oauth } : {}),
        ...(replace ? { replace } : {}),
      },
      {
        pending: "Adding MCP servers…",
        done: (report) =>
          report.lines.find((l) => l.startsWith("✔"))?.slice(2) ??
          "Added MCP servers",
      },
    );
  };

  return (
    <form onSubmit={submit} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Add MCP servers</DialogTitle>
        <DialogDescription>
          Paste a server's JSON, as coding tools keep it under{" "}
          <code className="font-mono text-xs">mcpServers</code>. Literal secrets
          stay out of the workspace; set them as variables afterwards.
        </DialogDescription>
      </DialogHeader>
      <Field data-invalid={touched && problem ? true : undefined}>
        <FieldLabel htmlFor="mcp-json">Configuration</FieldLabel>
        <Textarea
          id="mcp-json"
          autoFocus
          rows={8}
          value={json}
          spellCheck={false}
          className="font-mono text-xs"
          placeholder={
            '{\n  "mcpServers": {\n    "github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"] }\n  }\n}'
          }
          onChange={(e) => setJson(e.target.value)}
        />
        {touched && problem ? <FieldError>{problem}</FieldError> : null}
      </Field>
      <Field>
        <FieldLabel htmlFor="mcp-as">
          Name (optional, for one server)
        </FieldLabel>
        <Input
          id="mcp-as"
          value={as}
          spellCheck={false}
          className="font-mono"
          onChange={(e) => setAs(e.target.value)}
        />
      </Field>
      <div className="space-y-3">
        <Label className="flex items-center justify-between gap-4 font-normal">
          <span className="grid gap-0.5">
            <span className="text-sm font-medium">
              Signs in through a browser
            </span>
            <span className="text-sm text-muted-foreground">
              The server uses OAuth in each coding tool.
            </span>
          </span>
          <Switch checked={oauth} onCheckedChange={setOauth} />
        </Label>
        <Label className="flex items-center justify-between gap-4 font-normal">
          <span className="grid gap-0.5">
            <span className="text-sm font-medium">
              Replace existing entries
            </span>
            <span className="text-sm text-muted-foreground">
              Take over entries your tools already have under the same name. A
              backup is kept.
            </span>
          </span>
          <Switch checked={replace} onCheckedChange={setReplace} />
        </Label>
      </div>
      <DialogFooter className="sm:justify-between">
        <Button
          type="button"
          variant="link"
          className="px-0"
          onClick={() => {
            onDone();
            navigate("/adopt");
          }}
        >
          Take over servers your tools already have
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit">Add servers</Button>
        </div>
      </DialogFooter>
    </form>
  );
}
