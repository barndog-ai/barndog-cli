/** `mcp add` from pasted JSON: one server, or several under `mcpServers`. */
import { useState, type FormEvent } from "react";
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
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { BusyButton } from "./busy-button";
import { useDialogRun } from "@/lib/actions";
import { countOrName, kinds } from "@/lib/labels";
import { nameProblem } from "@/lib/names";
import { navigate } from "@/lib/router";

/** The pasted text as JSON; undefined while it isn't valid. */
function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Whether the JSON is one server itself, rather than servers under their names. */
const isNameless = (value: unknown) =>
  typeof value === "object" &&
  value !== null &&
  ["command", "url", "httpUrl"].some((key) => key in value);

function jsonProblem(text: string, value: unknown) {
  if (!text.trim()) {
    return "Paste the server's JSON.";
  }

  return value === undefined ? "That isn't valid JSON yet." : null;
}

export function AddMcp({ onDone }: { onDone: () => void }) {
  const { busy, submit } = useDialogRun(onDone);
  const [json, setJson] = useState("");
  const [nameText, setNameText] = useState("");
  const [oauth, setOauth] = useState(false);
  const [replace, setReplace] = useState(false);
  const [touched, setTouched] = useState(false);

  const name = nameText.trim();
  const value = parsedJson(json);
  const nameNeeded = isNameless(value);
  const problems = {
    json: jsonProblem(json, value),
    name: name || (nameNeeded && touched) ? nameProblem("mcp", name) : null,
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (problems.json || problems.name || (nameNeeded && !name)) {
      return;
    }

    void submit(
      "addMcp",
      {
        json,
        ...(name ? { name } : {}),
        ...(oauth ? { oauth } : {}),
        ...(replace ? { replace } : {}),
      },
      {
        pending: "Adding MCP server…",
        done: ({ added }) => `Added ${countOrName(added, kinds.mcp)}`,
        notes: ({ notes }) => notes,
      },
    );
  };

  const shownJsonProblem = touched ? problems.json : null;

  return (
    <form onSubmit={add} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Add MCP server</DialogTitle>
        <DialogDescription>
          Paste a server's JSON, as coding tools keep it under{" "}
          <code className="font-mono text-xs">mcpServers</code>. Literal secrets
          stay out of the workspace; set them as variables afterwards.
        </DialogDescription>
      </DialogHeader>
      <Field data-invalid={shownJsonProblem ? true : undefined}>
        <FieldLabel htmlFor="mcp-json">Configuration</FieldLabel>
        <Textarea
          id="mcp-json"
          rows={8}
          value={json}
          spellCheck={false}
          aria-invalid={shownJsonProblem ? true : undefined}
          className="font-mono text-xs"
          placeholder={
            '{\n  "mcpServers": {\n    "github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"] }\n  }\n}'
          }
          onChange={(event) => setJson(event.target.value)}
        />
        {shownJsonProblem ? <FieldError>{shownJsonProblem}</FieldError> : null}
      </Field>
      <Field data-invalid={problems.name ? true : undefined}>
        <FieldLabel htmlFor="mcp-name">
          {nameNeeded ? "Name" : "Name (optional)"}
        </FieldLabel>
        <Input
          id="mcp-name"
          value={nameText}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={problems.name ? true : undefined}
          className="font-mono"
          onChange={(event) => setNameText(event.target.value)}
        />
        {problems.name ? (
          <FieldError>{problems.name}</FieldError>
        ) : (
          <FieldDescription>
            {nameNeeded
              ? "This JSON is one server without a name."
              : "Gives one server this name, or picks it out of several."}
          </FieldDescription>
        )}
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
      <DialogFooter>
        <Button
          type="button"
          variant="link"
          className="px-0 sm:mr-auto"
          disabled={busy}
          onClick={() => {
            onDone();
            navigate("/adopt?kind=mcp");
          }}
        >
          Take over servers your tools already have
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onDone}
          disabled={busy}
        >
          Cancel
        </Button>
        <BusyButton type="submit" busy={busy}>
          Add server
        </BusyButton>
      </DialogFooter>
    </form>
  );
}
