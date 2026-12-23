import select from "@inquirer/select";
import type { Clash, ClashChoice } from "../features/environment/names.js";
import type {
  ForeignChoice,
  ForeignClash,
  ForeignResolver,
} from "../features/environment/foreign-names.js";
import type { ReplacedAsset } from "../features/adoption/adopt.js";
import { adapters } from "../harnesses/registry.js";
import { originLabel } from "../features/server/origin.js";
import { bold, dim, fields, warn } from "./format.js";
import { promptTheme } from "./theme.js";
import { assetKinds } from "../features/asset-kinds/index.js";

/** Asks once per clash; the sync persists the answer. */
export async function promptClash(clash: Clash): Promise<ClashChoice> {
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

  console.log(
    dim(
      "  Saved. Change it later with barndog " +
        assetKinds[clash.kind].command +
        " rename, enable or disable.",
    ),
  );

  return choice;
}

/** What the clash prompt for the developer's own assets needs. */
export type ForeignPrompt = {
  /** The tool/kind/name keys `barndog adopt` can take over right now. */
  adoptable: () => Promise<ReadonlySet<string>>;
  /** Receives what to replace with the developer's own once the sync is done. */
  adopt: (asset: ReplacedAsset) => void;
};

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
    const { keys } = clash;
    const adoptable = await prompt.adoptable();
    const choices: {
      name: string;
      value: ForeignChoice;
      description?: string;
    }[] = [];

    if (clash.rename) {
      choices.push({
        name: `Install ${origin}'s as ${clash.rename}`,
        value: "rename-incoming",
        description: "Yours stays as it is.",
      });
    }

    if (keys.every((key) => adoptable.has(key))) {
      choices.push({
        name: "Let BarnDog manage yours",
        value: "adopt-existing",
        description: `Yours moves into BarnDog's local folder and ${origin}'s is disabled; ${bold("barndog adopt undo")} reverses both.`,
      });
    }

    choices.push({
      name: `Don't install ${origin}'s`,
      value: "skip-incoming",
      description: "Yours stays as it is.",
    });

    const choice = await select({
      loop: false,
      message: "What should BarnDog do?",
      choices,
      theme: promptTheme,
    });

    if (choice === "adopt-existing") {
      prompt.adopt({
        id: clash.asset.id,
        kind: clash.kind,
        name: clash.asset.name,
        origin,
        keys,
      });
    } else {
      console.log(
        `  ${dim("Saved. Change it later with")} ${bold(`barndog ${kind.command} rename`)}${dim(",")} ${bold("enable")} ${dim("or")} ${bold("disable")}${dim(".")}`,
      );
    }

    return choice;
  };
}
