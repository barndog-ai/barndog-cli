import { words } from "../shared/patterns.js";
import { Option, type Command } from "commander";
import { type CommandContext } from "./context.js";
import { assetListOptions, type ListOptions } from "../ui/asset-list.js";
import { runSetInstall } from "../ui/scope-install.js";
import {
  type ListedSubscription,
  type SetsList,
} from "../features/environment/operations.js";
import { LOCAL_OWNER } from "../features/workspace/overlay.js";
import { runSelection } from "../ui/selection.js";
import { pickOne } from "../ui/pick.js";
import {
  bold,
  dim,
  off,
  hint,
  json,
  ok,
  ownerLabel,
  section,
  table,
} from "../ui/format.js";
import { requireArguments } from "./arguments.js";
import { writeKept } from "../ui/keep.js";

const setDescriptions = {
  install: "Subscribe to a scope's shared assets",
  remove: "Unsubscribe from a scope",
  enable: "Turn a paused subscription back on",
  disable: "Pause a subscription without removing it",
};

/** What the picker offers when a `sets` command is run without a scope. */
const setPickers: Record<
  keyof typeof setDescriptions,
  {
    message: string;
    offers: (subscription: ListedSubscription | undefined) => boolean;
    empty: string;
  }
> = {
  install: {
    message: "Choose a scope to subscribe to",
    offers: (subscription) => !subscription,
    empty: "You're already subscribed to every scope.",
  },
  remove: {
    message: "Choose a subscription to remove",
    offers: (subscription) => Boolean(subscription),
    empty: "You have no subscriptions yet.",
  },
  enable: {
    message: "Choose a paused subscription to turn back on",
    offers: (subscription) => subscription?.enabled === false,
    empty: "None of your subscriptions are paused.",
  },
  disable: {
    message: "Choose a subscription to pause",
    offers: (subscription) => subscription?.enabled === true,
    empty: "None of your subscriptions are active.",
  },
};

/** Options of the `sets` subcommands, as Commander parses them. */
type SetOptions = {
  owner?: string;
  mode?: "recommended" | "optional" | "all";
  overrides?: "preserve" | "clear";
  decisions?: string;
};

export function registerSets(program: Command, context: CommandContext) {
  const sets = program
    .command("sets")
    .description(
      "Subscribe to everything a team, repository or the organization shares",
    );

  const load = () => context.listSets();
  const label = (scope: { type: string; slug?: string; id: string }) =>
    ownerLabel(scope);

  const isEmpty = (subscription: ListedSubscription) =>
    subscription.enabled && subscription.assetCount === 0;

  // A disabled set says so even when empty: that is the choice you can change.
  const state = (subscription: ListedSubscription) => {
    if (!subscription.enabled) {
      return off("disabled");
    }

    return isEmpty(subscription) ? dim("empty") : ok("enabled");
  };

  assetListOptions(
    sets
      .command("list")
      .description(
        "Show your subscriptions and the scopes you can subscribe to",
      ),
  ).action(async (options: ListOptions) => {
    const result = await load();
    if (context.mode.json) {
      return context.write(json(result));
    }

    const subscribed = result.subscriptions.map((subscription) => ({
      subscription,
      scope: result.available.find(
        (s) =>
          s.id === subscription.scope.id && s.type === subscription.scope.type,
      ),
    }));

    context.write(`${section("Subscribed")} ${dim(`(${subscribed.length})`)}`);
    context.write(
      subscribed.length
        ? table(
            subscribed.map(({ subscription, scope }) => [
              bold(
                scope
                  ? label(scope)
                  : `${subscription.scope.type}/${subscription.scope.id}`,
              ),
              scope?.name ?? dim("unavailable"),
              subscription.mode,
              state(subscription),
            ]),
            { header: ["Scope", "Name", "Mode", "State"] },
          ).join("\n")
        : dim("  None yet."),
    );

    const empty = subscribed.filter(({ subscription }) =>
      isEmpty(subscription),
    );

    if (empty.length) {
      context.write(
        dim(
          empty.every(({ scope }) => scope && label(scope) === LOCAL_OWNER)
            ? "  empty: nothing to install now. Assets you add to local install automatically."
            : "  empty: no Skills, MCP servers or Hooks to install right now. Knowledge isn't counted.",
        ),
      );
    }

    const terms = words(options.search?.toLowerCase() ?? "");

    const available = result.available
      .filter(
        (scope) =>
          !result.subscriptions.some(
            (s) => s.scope.id === scope.id && s.scope.type === scope.type,
          ),
      )
      .filter(
        (scope) =>
          (!options.owner ||
            scope.type === options.owner ||
            label(scope) === options.owner.replace(":", "/")) &&
          terms.every((term) =>
            `${label(scope)} ${scope.name ?? ""}`.toLowerCase().includes(term),
          ),
      )
      .sort((a, b) => label(a).localeCompare(label(b)));

    // A local folder is one set of its own; others come from Git or a server.
    if (result.available.every((scope) => label(scope) === LOCAL_OWNER)) {
      context.write("");
      context.write(
        "Your local folder is the only set a local workspace has, so there's nothing else to subscribe to.",
      );

      context.write(
        hint("barndog init", "Tip") +
          dim(
            "  connect a Git repository or BarnDog server to subscribe to what your organization and teams share",
          ),
      );

      return;
    }

    const start = (options.page - 1) * options.limit;
    const page = available.slice(start, start + options.limit);
    context.write("");
    context.write(`${section("Available")} ${dim(`(${available.length})`)}`);
    context.write(
      page.length
        ? table(
            page.map((scope) => [bold(label(scope)), scope.name ?? ""]),
            { header: ["Scope", "Name"] },
          ).join("\n")
        : dim("  Nothing else to subscribe to."),
    );

    if (start + options.limit < available.length) {
      context.write(hint(`barndog sets list --page ${options.page + 1}`));
    }

    if (available.length) {
      context.write("");
      context.write(
        hint("barndog sets install", "Tip") + dim("  to subscribe"),
      );
    }
  });

  const chooseScope = async (
    message: string,
    filter: (
      scope: SetsList["available"][number],
      subscription: ListedSubscription | undefined,
    ) => boolean,
    empty: string,
  ) => {
    const result = await load();

    return pickOne(
      message,
      result.available
        .filter((scope) =>
          filter(
            scope,
            result.subscriptions.find(
              (s) => s.scope.id === scope.id && s.scope.type === scope.type,
            ),
          ),
        )
        .sort((a, b) => label(a).localeCompare(label(b)))
        .map((scope) => ({
          value: label(scope),
          name: label(scope),
          columns: [dim(scope.name)],
        })),
      { empty },
    );
  };

  for (const action of ["install", "remove", "enable", "disable"] as const) {
    const command = sets
      .command(`${action} [scope]`)
      .description(setDescriptions[action])
      .option(
        "--owner <owner>",
        "Scope, such as org, team/engineering or repo/web-app",
      );

    if (action === "install") {
      command
        .addOption(
          new Option(
            "--mode <mode>",
            "Which assets to include; asks when omitted",
          ).choices(["recommended", "optional", "all"]),
        )
        .addOption(
          new Option(
            "--overrides <choice>",
            "Keep or clear your existing exclusions",
          ).choices(["preserve", "clear"]),
        )
        .option("--decisions <file>", "JSON per-asset override choices");
    }

    command.action(async (scope: string | undefined, options: SetOptions) => {
      let owner = scope ?? options.owner;
      if (!owner) {
        requireArguments(context, `barndog sets ${action} <scope>`);
        const { message, offers, empty } = setPickers[action];
        owner = await chooseScope(message, (_, s) => offers(s), empty);
      }

      return action === "install"
        ? runSetInstall(context, { ...options, owner })
        : runSelection(context, (resolution) =>
            context.changeSet(action, { ...options, owner, resolution }),
          );
    });
  }

  sets
    .command("keep <scope>")
    .description(
      "Make your own copies of what a set installed before it stopped being shared with you, and unsubscribe",
    )
    .action(async (scope: string) => {
      writeKept(context, await context.keepSet(scope));
    });

  const switchCommand = (name: string, { hidden }: { hidden: boolean }) =>
    sets
      .command(`${name} [scope]`, { hidden })
      .description(
        "Switch to another team or repository, replacing your current one of that type",
      )
      .addOption(
        new Option("--mode <mode>", "Which assets to include")
          .choices(["recommended", "optional", "all"])
          .default("recommended"),
      )
      .addOption(
        new Option(
          "--overrides <choice>",
          "Keep or clear your existing exclusions",
        ).choices(["preserve", "clear"]),
      )
      .option("--decisions <file>", "JSON per-asset override choices")
      .action(async (scope: string | undefined, options: SetOptions) => {
        let owner =
          scope && name === "switch-team" && !scope.includes("/")
            ? `team/${scope}`
            : scope;

        if (!owner) {
          requireArguments(
            context,
            "barndog sets switch <team/slug|repo/slug>",
          );

          owner = await chooseScope(
            "Switch to",
            (candidate, subscription) =>
              !subscription &&
              (candidate.type === "team" || candidate.type === "repo"),
            "There is no other team or repository to switch to.",
          );
        }

        await runSelection(context, (resolution) =>
          context.switchSet({ ...options, owner, resolution }),
        );
      });

  switchCommand("switch", { hidden: false });
  switchCommand("switch-team", { hidden: true });
}
