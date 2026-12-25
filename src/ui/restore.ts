/** Setting the developer's own asset aside for a workspace asset, and `barndog restore`. */
import type { AdoptedAsset } from "../features/adoption/record.js";
import type {
  Restorable,
  RestoreResult,
} from "../features/adoption/restorable.js";
import type {
  SetAsideResult,
  SetAsideTarget,
} from "../features/adoption/set-aside.js";
import { assetKinds } from "../features/asset-kinds/index.js";
import { adapters, type Harness } from "../harnesses/registry.js";
import { renderAdoptionFailure } from "./adopt.js";
import { bold, dim, ok, table } from "./format.js";
import { pickOne } from "./pick.js";

const tools = new Intl.ListFormat("en", { type: "conjunction" });

const toolList = (harnesses: readonly Harness[]) =>
  tools.format(harnesses.map((harness) => adapters[harness].name));

const harnessesOf = (assets: readonly AdoptedAsset[]) =>
  assets.map(({ harness }) => harness);

/**
 * Sets aside what the developer chose to replace with a workspace asset. The
 * sync that asked is done by then, so a failure is reported, not thrown.
 */
export async function setAsideAfterSync(
  targets: readonly SetAsideTarget[],
  options: {
    setAside: (target: SetAsideTarget) => Promise<SetAsideResult>;
    write: (message: string) => void;
  },
) {
  const { setAside, write } = options;

  write("");
  for (const target of targets) {
    const { name, asset } = target;
    try {
      const result = await setAside(target);
      write(
        `${ok("✔")} ${bold(name)} now comes from ${asset.origin} in every tool BarnDog manages.`,
      );

      if (result.setAside.length) {
        write(
          `  ${dim(`Yours from ${toolList(harnessesOf(result.setAside))} is backed up. To get it back:`)} ${bold(`barndog restore ${name}`)}`,
        );
      }
    } catch (error) {
      for (const line of renderAdoptionFailure(
        error,
        "barndog sync",
        `Your ${name} wasn't replaced`,
      )) {
        write(line);
      }
    }
  }
}

const inItsPlace = ({ replacedBy }: Restorable) =>
  replacedBy ? `replaced by ${replacedBy}'s` : "managed by BarnDog";

const day = (time: string) => time.slice(0, "YYYY-MM-DD".length);

export function renderRestorable(list: readonly Restorable[]): string[] {
  if (!list.length) {
    return [dim("BarnDog has no originals of yours to restore.")];
  }

  return table(
    list.map((item) => [
      bold(item.name),
      assetKinds[item.kind].one,
      toolList(item.harnesses),
      inItsPlace(item),
      dim(day(item.createdAt)),
    ]),
    { header: ["Name", "Kind", "Goes back to", "Now", "Since"] },
  );
}

export const chooseRestorable = (list: readonly Restorable[]) =>
  pickOne(
    "Which original do you want back?",
    list.map((item) => ({
      name: item.name,
      value: item.key,
      columns: [
        assetKinds[item.kind].one,
        toolList(item.harnesses),
        inItsPlace(item),
      ],
    })),
    { empty: "BarnDog has no originals of yours to restore." },
  );

export function renderRestore(result: RestoreResult): string[] {
  const name = result.restored[0]?.name ?? "";

  return [
    `${ok("✔")} Your ${bold(name)} is back in ${toolList(harnessesOf(result.restored))}.`,
    ...result.disabled.map(
      ({ kind, name: asset, origin }) =>
        `  ${bold(asset)} from ${origin} is disabled. ${dim("To bring it back:")} ${bold(`barndog ${assetKinds[kind].command} enable ${asset} --origin ${origin}`)}`,
    ),
  ];
}
