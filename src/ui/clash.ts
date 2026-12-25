import select from "@inquirer/select";
import type {
  ForeignChoice,
  ForeignClash,
  ForeignResolver,
} from "../features/environment/foreign-names.js";
import type { NativeAsset, NativeScan } from "../features/adoption/scan.js";
import type {
  Clash,
  ClashChoice,
  NamedKind,
} from "../features/environment/names.js";
import { friendlyMessage } from "../errors.js";
import { adapters, type Harness } from "../harnesses/registry.js";
import { originLabel } from "../features/server/origin.js";
import { bold, dim, fields, warn } from "./format.js";
import { promptTheme } from "./theme.js";
import { assetKinds } from "../features/asset-kinds/index.js";

/** Says what became of an answer: kept in `config.yaml`, or used for one run (`sync --config`). */
const answered = (kind: NamedKind, saved: boolean) =>
  saved
    ? `  ${dim("Saved. Change it later with")} ${bold(`barndog ${assetKinds[kind].command} rename`)}${dim(",")} ${bold("enable")} ${dim("or")} ${bold("disable")}${dim(".")}`
    : `  ${dim("For this run only: --config never changes your saved settings.")}`;

/** Asks once per clash; the sync persists the answer when `saved`. */
export async function promptClash(
  clash: Clash,
  { saved }: { saved: boolean },
): Promise<ClashChoice> {
  const noun = assetKinds[clash.kind].many;
  console.log("");
  console.log(`${warn("!")} Two ${noun} want the name ${bold(clash.name)}`);
  for (const line of fields(
    [
      ["Installed", originLabel(clash.installed.origin)],
      ["New", originLabel(clash.incoming.origin)],
    ],
    2,
  )) {
    console.log(line);
  }

  console.log("");
  const choices: { name: string; value: ClashChoice; description?: string }[] =
    [];

  if (
    clash.incoming.renamable !== false &&
    assetKinds[clash.kind].validName(clash.incomingRename)
  ) {
    choices.push({
      name: `Rename the new one to ${clash.incomingRename}`,
      value: "rename-incoming",
    });
  }

  if (
    clash.installed.renamable !== false &&
    assetKinds[clash.kind].validName(clash.installedRename)
  ) {
    choices.push({
      name: `Rename the installed one to ${clash.installedRename}`,
      value: "rename-installed",
    });
  }

  choices.push(
    { name: "Don't install the new one", value: "skip-incoming" },
    {
      name: "Replace the installed one with the new one",
      value: "replace-installed",
    },
  );

  const choice = await select({
    loop: false,
    message: "What should BarnDog do?",
    choices,
    theme: promptTheme,
  });

  console.log(answered(clash.kind, saved));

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
};

/** The developer's own copies `barndog adopt` can take over, or why it can't. */
type Adoptable = { copies: NativeAsset[] } | { reason: string };

async function adoptable(
  clash: ForeignClash,
  prompt: ForeignPrompt,
): Promise<Adoptable> {
  if (!prompt.saved) {
    return {
      reason:
        "Adopting changes your saved settings, which --config never does.",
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
      `${blocked.location} isn't ${assetKinds[kind].a} BarnDog can read.`,
  };
}

const toolNames = (harnesses: readonly Harness[]) =>
  harnesses.map((harness) => adapters[harness].name).join(", ");

/** The copies to adopt by key: all of them when they match, else the one version to keep. */
async function chooseVersion(copies: readonly NativeAsset[]) {
  if (copies.every((copy) => copy.identical)) {
    return copies.map((copy) => copy.key);
  }

  const key = await select({
    loop: false,
    message: "Your tools have different versions. Which should BarnDog keep?",
    choices: copies.map((copy) => ({
      name: `${adapters[copy.harness].name}'s`,
      value: copy.key,
      description: `${copy.location}. ${bold("barndog adopt undo")} brings every version back.`,
    })),
    theme: promptTheme,
  });

  return [key];
}

/** Asks what to do when a coding tool already has its own asset under the name BarnDog wants. */
export function foreignPrompt(prompt: ForeignPrompt): ForeignResolver {
  return async (clash: ForeignClash) => {
    const kind = assetKinds[clash.kind];
    const origin = originLabel(clash.asset.origin);

    console.log("");
    console.log(
      `${warn("!")} ${kind.one} ${bold(clash.name)} from ${origin} has the same name as one of yours`,
    );

    for (const line of fields(
      clash.places.map((place) => [
        adapters[place.harness].name,
        place.location,
      ]),
      2,
    )) {
      console.log(line);
    }

    console.log("");
    const adoption = await adoptable(clash, prompt);
    if ("reason" in adoption) {
      console.log(
        `  ${dim(`BarnDog can't manage yours: ${adoption.reason}`)}\n`,
      );
    }

    const works = toolNames(clash.keptIn);
    const choices: {
      name: string;
      value: ForeignChoice;
      description?: string;
    }[] = [];

    if (clash.rename) {
      choices.push({
        name: `Install ${origin}'s as ${clash.rename}`,
        value: "rename-incoming",
        description: `Yours stays as it is.${works ? ` ${origin}'s is renamed in ${works} too.` : ""}`,
      });
    }

    if ("copies" in adoption) {
      choices.push({
        name: "Let BarnDog manage yours",
        value: "adopt-existing",
        description: `Yours moves into BarnDog's local folder, installs in every tool, and ${origin}'s is disabled. ${bold("barndog adopt undo")} reverses it.`,
      });
    }

    choices.push({
      name: works ? `Disable ${origin}'s` : `Don't install ${origin}'s`,
      value: "skip-incoming",
      description: `Yours stays as it is.${works ? ` ${origin}'s is removed from ${works}.` : ""}`,
    });

    const choice = await select({
      loop: false,
      message: "What should BarnDog do?",
      choices,
      theme: promptTheme,
    });

    if (choice === "adopt-existing" && "copies" in adoption) {
      prompt.adopt(await chooseVersion(adoption.copies));
    } else {
      console.log(answered(clash.kind, prompt.saved));
    }

    return choice;
  };
}
