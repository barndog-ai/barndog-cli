/**
 * Settles a name that a coding tool already uses for something BarnDog didn't
 * install. The terminal asks the same in `foreignPrompt()`; here each answer is
 * a change of its own, made after the sync that found the clash.
 */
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
import { Skeleton } from "@/components/ui/skeleton";
import { RadioGroup } from "@/components/ui/radio-group";
import { BusyButton } from "./busy-button";
import { Choice } from "./choice";
import { Facts } from "./details";
import { useDialogRun } from "@/lib/actions";
import type { Output } from "@/lib/api";
import {
  harnessShort,
  kinds,
  tildePath,
  toolNames,
  type WebAsset,
} from "@/lib/labels";
import { nameProblem, nameRule } from "@/lib/names";
import { useAppState, useRoute } from "@/lib/queries";
import type { ToolClashEvent } from "@/lib/sync-summary";

type Scan = Output<"scanNative">;

type Found = Scan["assets"][number];

/** What was picked: one of these, or the key of the tool's copy to use everywhere. */
const RENAME = "rename";
const REPLACE = "replace";
const DISABLE = "disable";

/** The tools' copies BarnDog can take over, one per version, or why it can't. */
function adoptable(
  clash: ToolClashEvent,
  scan: Scan | undefined,
): { copies: Found[]; reason?: string } {
  if (!scan) {
    return { copies: [] };
  }

  const copies = scan.assets.filter((asset) => clash.keys.includes(asset.key));
  if (copies.length === clash.keys.length) {
    return {
      copies: copies.every((copy) => copy.identical)
        ? copies.slice(0, 1)
        : copies,
    };
  }

  const skipped = scan.skipped.find(
    ({ kind, name, harness }) =>
      kind === clash.kind &&
      name === clash.name &&
      clash.places.some((place) => place.harness === harness),
  );

  return { copies: [], reason: skipped?.reason };
}

/** What using a tool's copy everywhere does, and what of it stays on this machine. */
function adoptDetail(copy: Found, origin: string) {
  const values = copy.values.map(({ variable }) => variable);

  return [
    `BarnDog copies it into all your tools and disables the one from ${origin}.`,
    ...(values.length
      ? [`BarnDog keeps ${values.join(", ")} on this machine.`]
      : []),
    ...(copy.queryParameters.length
      ? ["Its URL has a query string, which also stays on this machine."]
      : []),
  ].join(" ");
}

export function ToolClashForm({
  clash,
  onDone,
}: {
  clash: ToolClashEvent;
  onDone: () => void;
}) {
  const state = useAppState();
  const asset = state.data?.assets.find(
    (a) =>
      a.kind === clash.kind &&
      a.installedName === clash.name &&
      a.origin === clash.origin,
  );

  if (!asset) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{clash.name} has changed</DialogTitle>
          <DialogDescription>
            It no longer clashes with anything. Sync to see where things stand.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={onDone}>Close</Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <Settle
      clash={clash}
      asset={asset}
      home={state.data?.home ?? ""}
      onDone={onDone}
    />
  );
}

function Settle({
  clash,
  asset,
  home,
  onDone,
}: {
  clash: ToolClashEvent;
  asset: WebAsset;
  home: string;
  onDone: () => void;
}) {
  const { kind, name, origin, places, keptIn } = clash;
  const { one } = kinds[kind];
  const tools = places.map((place) => place.harness);
  const inTools = toolNames(tools);

  const scan = useRoute("scanNative", {});
  const { copies, reason } = adoptable(clash, scan.data);
  const { busy, submit } = useDialogRun(onDone);
  const [choice, setChoice] = useState(RENAME);
  const [text, setText] = useState(clash.rename ?? "");

  const newName = text.trim();
  const problem = choice === RENAME ? nameProblem(kind, newName) : null;

  const settle = (event: FormEvent) => {
    event.preventDefault();
    if (problem) {
      return;
    }

    if (choice === RENAME) {
      void submit(
        "renameAsset",
        { kind, name: asset.name, origin, as: newName },
        {
          pending: `Installing BarnDog's ${name} as ${newName}…`,
          done: `Installed BarnDog's ${name} as ${newName}`,
        },
      );

      return;
    }

    if (choice === REPLACE) {
      void submit(
        "setAside",
        {
          asset: { id: asset.id, kind, name: asset.name, origin },
          name,
          harnesses: tools,
        },
        {
          pending: `Replacing ${name} in ${inTools}…`,
          done: `${name} from ${origin} is in all your tools`,
          expected: true,
          notes: () => [
            `The one from ${inTools} is backed up. Restore it on the Adopt page.`,
          ],
        },
      );

      return;
    }

    if (choice === DISABLE) {
      void submit(
        "changeAssets",
        { change: "disable", kind, ids: [asset.id] },
        {
          pending: `Disabling BarnDog's ${name}…`,
          done: `Disabled BarnDog's ${name}`,
        },
      );

      return;
    }

    const copy = copies.find(({ key }) => key === choice);
    if (copy) {
      void submit(
        "adoptNative",
        {
          // Identical copies in other tools are taken over together.
          keys: copy.identical ? clash.keys : [copy.key],
          keep: copy.values.map(({ variable }) => ({ server: name, variable })),
        },
        {
          pending: `Adopting ${name} from ${harnessShort[copy.harness]}…`,
          done: `BarnDog manages your ${name} in all your tools`,
          expected: true,
          notes: (output) => output.notes.map((note) => note.text),
        },
      );
    }
  };

  return (
    <form onSubmit={settle} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>
          {inTools} already {tools.length === 1 ? "has" : "have"} {name}
        </DialogTitle>
        <DialogDescription>
          You also get {name} through BarnDog, and a coding tool can only have
          one {one} per name. Nothing in {inTools} was changed.
        </DialogDescription>
      </DialogHeader>
      <div className="rounded-lg border bg-muted/30 p-3">
        <Facts
          rows={[
            ...places.map(({ harness, location }): [string, string] => [
              `In ${harnessShort[harness]}`,
              tildePath(location, home),
            ]),
            [
              "From BarnDog",
              keptIn.length
                ? `${origin}, installed in ${toolNames(keptIn)}`
                : `${origin}, not installed yet`,
            ],
          ]}
        />
      </div>
      <RadioGroup
        value={choice}
        onValueChange={(value) => setChoice(String(value))}
        className="gap-2"
      >
        <Choice
          id="tool-clash-rename"
          value={RENAME}
          current={choice}
          title="Keep both"
          detail={`BarnDog's copy gets another name. The one in ${inTools} stays as it is.`}
        />
        <Choice
          id="tool-clash-replace"
          value={REPLACE}
          current={choice}
          title="Use BarnDog's copy in every tool"
          detail={`The one in ${inTools} is backed up first, so you can restore it.`}
        />
        {copies.map((copy) => (
          <Choice
            key={copy.key}
            id={`tool-clash-${copy.key}`}
            value={copy.key}
            current={choice}
            title={`Use the one from ${copy.identical ? inTools : harnessShort[copy.harness]} in every tool`}
            detail={adoptDetail(copy, origin)}
          />
        ))}
        {scan.isPending ? <Skeleton className="h-16.5 rounded-lg" /> : null}
        {reason ? (
          <p className="rounded-lg border border-dashed p-3 text-sm text-pretty text-muted-foreground">
            BarnDog can't copy the one in {inTools} to your other tools:{" "}
            {reason}
          </p>
        ) : null}
        <Choice
          id="tool-clash-disable"
          value={DISABLE}
          current={choice}
          title="Don't use BarnDog's copy"
          detail={`It's disabled on this machine${keptIn.length ? ` and leaves ${toolNames(keptIn)}` : ""}. The one in ${inTools} stays as it is.`}
        />
      </RadioGroup>
      <Field data-invalid={problem ? true : undefined}>
        <FieldLabel htmlFor="tool-clash-name">
          Name for BarnDog's copy
        </FieldLabel>
        <Input
          id="tool-clash-name"
          value={choice === RENAME ? text : name}
          disabled={choice !== RENAME}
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
          Decide later
        </Button>
        <BusyButton type="submit" busy={busy}>
          Continue
        </BusyButton>
      </DialogFooter>
    </form>
  );
}
