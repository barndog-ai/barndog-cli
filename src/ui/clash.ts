import input from "@inquirer/input";
import select from "@inquirer/select";
import type {
  ForeignChoice,
  ForeignClash,
  ForeignResolver,
} from "../features/environment/foreign-names.js";
import type { NativeAsset, NativeScan } from "../features/adoption/scan.js";
import type { SetAsideTarget } from "../features/adoption/set-aside.js";
import type {
  Clash,
  ClashChoice,
  NamedKind,
  NameProblem,
} from "../features/environment/names.js";
import { friendlyMessage } from "../errors.js";
import { adapters, type Harness } from "../harnesses/registry.js";
import type { RuntimeContext } from "../runtime.js";
import { originLabel } from "../features/server/origin.js";
import {
  bold,
  dim,
  fields,
  inSentence,
  ONE_NOT_SHARED,
  pad,
  table,
  visibleWidth,
  warn,
} from "./format.js";
import { displayPath } from "./output.js";
import { promptTheme } from "./theme.js";
import { assetKinds } from "../features/asset-kinds/index.js";

/** Says what became of an answer: kept in `config.yaml`, or used for one run (`sync --config`). */
const answered = (kind: NamedKind, saved: boolean) =>
  saved
    ? `  ${dim("Saved. Change it later with")} ${bold(`barndog ${assetKinds[kind].command} rename`)}${dim(",")} ${bold("enable")} ${dim("or")} ${bold("disable")}${dim(".")}`
    : `  ${dim("For this run only: --config never changes your saved settings.")}`;

const startSentence = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

/** One answer: what it's called, what it does to both copies, and more once it's highlighted. */
type Answer<T> = {
  name: string;
  outcome: string;
  value: T;
  description?: string;
};

/** Asks which copy to use, with each answer's outcome beside its name. */
function chooseCopy<T>(name: string, answers: readonly Answer<T>[]) {
  const width = Math.max(...answers.map((answer) => visibleWidth(answer.name)));

  return select<T>({
    loop: false,
    message: `Which ${name} do you want?`,
    choices: answers.map((answer) => ({
      name: `${pad(answer.name, width)}   ${dim(answer.outcome)}`,
      short: answer.name,
      value: answer.value,
      description: answer.description,
    })),
    theme: promptTheme,
  });
}

/** Asks for a new name, starting from `suggestion`, until it's one that can be used. */
const askName = (
  whose: string,
  suggestion: string | undefined,
  problem: NameProblem,
) =>
  input({
    message: `Install ${whose} as:`,
    default: suggestion,
    prefill: "editable",
    validate: async (name) => (await problem(name.trim())) ?? true,
    theme: promptTheme,
  }).then((name) => name.trim());

/** Asks once per clash; the sync persists the answer when `saved`. */
export async function promptClash(
  clash: Clash,
  { saved }: { saved: boolean },
): Promise<ClashChoice> {
  const { kind, name } = clash;
  const from = {
    installed: originLabel(clash.installed.origin),
    incoming: originLabel(clash.incoming.origin),
  };

  // Two assets of one origin can only be told apart by which came first.
  const same = from.installed === from.incoming;
  const installed = same ? "the installed one" : inSentence(from.installed);
  const incoming = same ? "the new one" : inSentence(from.incoming);
  const own = (label: string) =>
    same || label === ONE_NOT_SHARED ? label : `${label}'s`;

  console.log("");
  console.log(
    `${warn("!")} Two ${assetKinds[kind].many} want the name ${bold(name)}`,
  );

  for (const line of fields(
    [
      ["Installed", from.installed],
      ["New", from.incoming],
    ],
    2,
  )) {
    console.log(line);
  }

  console.log("");
  const answers: Answer<
    "incoming" | "installed" | Extract<ClashChoice, string>
  >[] = [];

  if (clash.incoming.renamable !== false) {
    answers.push({
      name: `Keep both, rename ${own(incoming)}`,
      outcome: `${installed} keeps the name ${name}`,
      value: "incoming",
    });
  }

  if (clash.installed.renamable !== false) {
    answers.push({
      name: `Keep both, rename ${own(installed)}`,
      outcome: `${incoming} gets the name ${name}`,
      value: "installed",
    });
  }

  answers.push(
    {
      name: `Use ${own(installed)}`,
      outcome: `${own(incoming)} is disabled`,
      value: "skip-incoming",
    },
    {
      name: `Use ${own(incoming)}`,
      // Disabling normally keeps it available; nothing can install this one again.
      outcome:
        installed === ONE_NOT_SHARED
          ? `${installed} is deleted for good`
          : `${own(installed)} is disabled`,
      value: "replace-installed",
    },
  );

  const answer = await chooseCopy(name, answers);
  const renames = {
    incoming: { whose: own(incoming), suggestion: clash.incomingRename },
    installed: { whose: own(installed), suggestion: clash.installedRename },
  };

  let choice: ClashChoice;
  if (answer === "incoming" || answer === "installed") {
    const { whose, suggestion } = renames[answer];
    choice = {
      rename: answer,
      as: await askName(whose, suggestion, clash.nameProblem),
    };
  } else {
    choice = answer;
  }

  console.log(answered(kind, saved));

  return choice;
}

/** What the clash prompt for the developer's own assets needs. */
export type ForeignPrompt = {
  /** Whether the sync saves the answer; `sync --config` doesn't. */
  saved: boolean;
  /** What `barndog adopt` can take over in these tools. */
  scanNative: (harnesses: readonly Harness[]) => Promise<NativeScan>;
  /** Receives what to adopt once the sync is done, as `adopt --only` names it. */
  adopt: (keys: readonly string[]) => void;
  /** Receives what to set aside once the sync is done. */
  setAside: (target: SetAsideTarget) => void;
  runtime: RuntimeContext;
};

/** The developer's own copies `barndog adopt` can take over, or why it can't. */
type Adoptable = { copies: NativeAsset[] } | { reason: string };

async function adoptable(
  clash: ForeignClash,
  prompt: ForeignPrompt,
): Promise<Adoptable> {
  if (!prompt.saved) {
    return {
      reason: "it changes your saved settings, which --config never does.",
    };
  }

  // A scan that fails only means adopting isn't offered; the sync goes on.
  const scan = await prompt.scanNative(clash.harnesses).catch(friendlyMessage);
  if (typeof scan === "string") {
    return { reason: scan };
  }

  const { kind, name } = clash;
  const blocked = clash.places.find(
    ({ harness }) =>
      !scan.assets.some(
        (asset) =>
          asset.harness === harness &&
          asset.kind === kind &&
          asset.name === name,
      ),
  );

  if (!blocked) {
    return {
      copies: scan.assets.filter(
        (asset) => asset.kind === kind && asset.name === name,
      ),
    };
  }

  const skipped = scan.skipped.find(
    (item) =>
      item.harness === blocked.harness &&
      item.kind === kind &&
      item.name === name,
  );

  return {
    reason:
      skipped?.reason ??
      `${displayPath(blocked.location, prompt.runtime)} isn't ${assetKinds[kind].a} BarnDog can read.`,
  };
}

const toolNames = (harnesses: readonly Harness[]) =>
  harnesses.map((harness) => adapters[harness].name).join(", ");

/** The copies to adopt by key: all of them when they match, else the one version to keep. */
async function chooseVersion(
  copies: readonly NativeAsset[],
  runtime: RuntimeContext,
) {
  if (copies.every((copy) => copy.identical)) {
    return copies.map((copy) => copy.key);
  }

  const key = await select({
    loop: false,
    message: "Your tools have different versions. Which should BarnDog keep?",
    choices: copies.map((copy) => ({
      name: `${adapters[copy.harness].name}'s`,
      value: copy.key,
      description: `${displayPath(copy.location, runtime)}. ${bold(`barndog restore ${copy.name}`)} brings every version back.`,
    })),
    theme: promptTheme,
  });

  return [key];
}

/** Says which tools have which copy. */
function showCopies(clash: ForeignClash, runtime: RuntimeContext) {
  const { kind, name, places, keptIn } = clash;
  const origin = originLabel(clash.asset.origin);
  const { a, one } = assetKinds[kind];

  console.log("");
  console.log(
    `${warn("!")} You already have ${a} named ${bold(name)}, and ${origin === "local" ? "your local BarnDog folder has" : `${origin} shares`} one too`,
  );

  for (const line of table([
    ...places.map(({ harness, location }, index) => [
      index ? "" : "Yours",
      adapters[harness].name,
      dim(displayPath(location, runtime)),
    ]),
    ...keptIn.map((harness, index) => [
      index ? "" : startSentence(`${origin}'s`),
      adapters[harness].name,
      dim(`${one} installed by BarnDog`),
    ]),
  ])) {
    console.log(line);
  }

  console.log("");
}

type ForeignAnswer = "rename" | Extract<ForeignChoice, string>;

/** The answers that work here; `mine` is whether BarnDog can manage the developer's copy. */
function foreignAnswers(
  clash: ForeignClash,
  { mine, saved }: { mine: boolean; saved: boolean },
): Answer<ForeignAnswer>[] {
  const { kind, name, asset } = clash;
  const theirs = `${originLabel(asset.origin)}'s`;
  const Theirs = startSentence(theirs);
  const works = toolNames(clash.keptIn);
  const restore = bold(`barndog restore ${name}`);
  const enable = bold(
    `barndog ${assetKinds[kind].command} enable ${asset.name} --origin ${originLabel(asset.origin)}`,
  );

  const answers: Answer<ForeignAnswer>[] = [
    {
      name: "Keep both",
      outcome: `${theirs} is renamed, yours stays as it is`,
      value: "rename",
      description: `You choose the new name for ${theirs} next.`,
    },
  ];

  if (mine) {
    answers.push({
      name: "Use mine",
      outcome: `yours goes in all your tools, ${theirs} is disabled`,
      value: "adopt-existing",
      description: `BarnDog manages yours from now on, on this machine only. To go back: ${restore}`,
    });
  }

  if (saved) {
    answers.push({
      name: `Use ${theirs}`,
      outcome: `${theirs} goes in all your tools, yours is backed up`,
      value: "set-aside-existing",
      description: `Yours moves to a backup folder. To get it back: ${restore}`,
    });
  }

  answers.push({
    name: "Leave mine alone",
    outcome: `yours stays only where it is, ${theirs} is disabled`,
    value: "skip-incoming",
    description: works
      ? `${Theirs} is removed from ${works}. To get it back: ${enable}`
      : `To install ${theirs} later: ${enable}`,
  });

  return answers;
}

/** Asks what to do when a coding tool already has its own asset under the name BarnDog wants. */
export function foreignPrompt(prompt: ForeignPrompt): ForeignResolver {
  const { saved, runtime } = prompt;

  return async (clash: ForeignClash) => {
    const { kind, name, asset } = clash;
    const origin = originLabel(asset.origin);

    showCopies(clash, runtime);

    const adoption = await adoptable(clash, prompt);
    if ("reason" in adoption) {
      console.log(
        `  ${dim(`BarnDog can't use yours in every tool: ${adoption.reason}`)}\n`,
      );
    }

    const answer = await chooseCopy(
      name,
      foreignAnswers(clash, { mine: "copies" in adoption, saved }),
    );

    if (answer === "adopt-existing" && "copies" in adoption) {
      prompt.adopt(await chooseVersion(adoption.copies, runtime));

      return answer;
    }

    if (answer === "set-aside-existing") {
      prompt.setAside({
        asset: { id: asset.id, kind, name: asset.name, origin },
        name,
        harnesses: clash.places.map((place) => place.harness),
      });

      return answer;
    }

    const choice: ForeignChoice =
      answer === "rename"
        ? {
            rename: "incoming",
            as: await askName(`${origin}'s`, clash.rename, clash.nameProblem),
          }
        : answer;

    console.log(answered(kind, saved));

    return choice;
  };
}
