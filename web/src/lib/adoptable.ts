/**
 * What the coding tools have, as one row per asset rather than one per tool:
 * copies that match are one asset, listed with every tool that shares it.
 */
import type { Output } from "./api";
import { byName, harnessShort, kindList, type Harness } from "./labels";

export type Found = Output<"scanNative">["assets"][number];

/** One asset, in one tool or the same in several. */
export type Adoptable = {
  /** The copy that's adopted; the matching ones come along. */
  key: string;
  asset: Found;
  tools: Harness[];
  locations: string[];
  /** Tools that have another asset of this kind and name. */
  differsIn: Harness[];
};

/** The assets that exactly these tools share. */
export type ToolGroup = { id: string; tools: Harness[]; items: Adoptable[] };

const toolOrder = Object.keys(harnessShort) as Harness[];

const inOrder = (tools: readonly Harness[]) =>
  toolOrder.filter((tool) => tools.includes(tool));

/** Skills, then MCP servers, then Hooks, each by name. */
const byKindAndName = (a: Adoptable, b: Adoptable) =>
  kindList.indexOf(a.asset.kind) - kindList.indexOf(b.asset.kind) ||
  byName(a.asset.name, b.asset.name);

export function adoptables(found: readonly Found[]): Adoptable[] {
  const byKey = new Map(found.map((asset) => [asset.key, asset]));
  const listed = new Set<string>();
  const rows: Adoptable[] = [];

  for (const asset of found) {
    if (listed.has(asset.key)) {
      continue;
    }

    const same = asset.sameName.filter((other) => other.identical);
    const copies = [asset, ...same.flatMap(({ key }) => byKey.get(key) ?? [])];

    for (const copy of copies) {
      listed.add(copy.key);
    }

    rows.push({
      key: asset.key,
      asset,
      tools: inOrder(copies.map((copy) => copy.harness)),
      locations: copies.map((copy) => copy.location),
      differsIn: inOrder(
        asset.sameName
          .filter((other) => !other.identical)
          .map((other) => other.harness),
      ),
    });
  }

  return rows.sort(byKindAndName);
}

/** Groups by the tools that share them, the most widely shared first. */
export function groupByTools(rows: readonly Adoptable[]): ToolGroup[] {
  const groups = new Map<string, ToolGroup>();
  for (const row of rows) {
    const id = row.tools.join("+");
    const group = groups.get(id) ?? { id, tools: row.tools, items: [] };
    group.items.push(row);
    groups.set(id, group);
  }

  const order = ({ tools }: ToolGroup) =>
    tools.map((tool) => toolOrder.indexOf(tool)).join();

  return [...groups.values()].sort(
    (a, b) =>
      b.tools.length - a.tools.length || order(a).localeCompare(order(b)),
  );
}

/** The picked asset that replaces this one, as BarnDog installs one copy per name. */
export const replacedBy = (
  row: Adoptable,
  picked: readonly Adoptable[],
): Adoptable | undefined =>
  picked.find(
    (other) =>
      other.key !== row.key &&
      other.asset.kind === row.asset.kind &&
      other.asset.name === row.asset.name &&
      // Hooks never share a copy, whatever their names.
      row.differsIn.length > 0,
  );
