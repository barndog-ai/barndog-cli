import type { RuntimeContext } from "../runtime.js";
import { confirmSharingUrlQuery } from "./mcp.js";
import { environmentChooser } from "./environment-onboarding.js";
import { authStatus, configuredServer } from "../features/auth/session.js";
import {
  chooseConnection,
  chooseLocalAssets,
  chooseMoveTarget,
  type LocalAssetChoice,
  type LocalAssetsPrompt,
  type SetupChoice,
} from "./connection.js";
import {
  cloudMoveTargets,
  moveLocalAssets,
} from "../features/migration/move.js";
import { localRepoSource } from "../features/workspace/repo-source.js";
import { renderMove } from "./move.js";
import {
  checkRepositoryUrl,
  cloneOrigin,
  RepositoryAccessError,
  type RemoteHead,
} from "../features/workspace/git.js";
import {
  cloneGitWorkspace,
  connectGitWorkspace,
  createGitWorkspace,
  inspectRepository,
  existingLocalWorkspace,
  localWorkspace,
} from "../features/workspace/setup.js";
import { CliError, friendlyMessage } from "../errors.js";
import { selectionState } from "../config/environment.js";
import { LoginRequiredError } from "../features/auth/transport.js";
import { runLogin } from "./auth.js";
import { interactiveTerminal } from "./pick.js";
import { print } from "./print.js";
import type {
  ChooseEnvironment,
  EnvironmentChoices,
} from "../features/onboarding/environment.js";
import { synchronize } from "../features/environment/sync.js";
import { cleanUpIfInterrupted } from "../features/environment/transaction.js";
import { displayPath, renderSyncOutput } from "./output.js";
import confirm from "@inquirer/confirm";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { basename } from "node:path";
import { styleText } from "node:util";
import type { DetectedHarness } from "../harnesses/registry.js";
import {
  readSettings,
  type GitWorkspace,
  type LocalWorkspace,
  type Settings,
} from "../config/settings.js";
import {
  initialize,
  type ChosenWorkspace,
} from "../features/onboarding/setup.js";
import { promptTheme, selected } from "./theme.js";
import { chooseHarnesses, type ChooseHarnesses } from "./harness-picker.js";
import {
  offerAdoptionAtSetup,
  type ChooseAdoption,
  type ConfirmAdoption,
} from "./adopt.js";
import {
  bold,
  dim,
  fields,
  heading,
  originLabel,
  table,
  warn,
} from "./format.js";
import { barndogPaths } from "../config/paths.js";

/** The source setup was last run with, offered as the default. */
function savedChoice(
  previous: Settings,
  server: string | undefined,
): SetupChoice | undefined {
  if (previous.gitWorkspace) {
    return { kind: "git", url: previous.gitWorkspace.url };
  }

  if (previous.localWorkspace) {
    return { kind: "local" };
  }

  return server ? { kind: "cloud", server } : undefined;
}

/** The source named by `--local`, `--repo` or `--server`, if any. */
function flagChoice(options: {
  local?: boolean;
  repo?: string;
  server?: string;
}): SetupChoice | undefined {
  if (options.local) {
    return { kind: "local" };
  }

  if (options.repo) {
    return { kind: "git", url: options.repo };
  }

  return options.server ? { kind: "cloud", server: options.server } : undefined;
}

/** Starting over always offers every source; a saved server is only the default. */
async function chooseSource(
  previous: Settings | null,
  runtime: RuntimeContext,
  choose: (current?: SetupChoice) => Promise<SetupChoice> = chooseConnection,
): Promise<SetupChoice> {
  const server = await configuredServer(runtime);
  if (!previous) {
    return server ? { kind: "cloud", server } : choose();
  }

  return choose(savedChoice(previous, server));
}

/**
 * Runs setup prompts and connection preparation, saves settings and applies the
 * chosen environment when confirmed.
 */
/** The bare clones `~/.barndog/git` holds, so setup can tell which one it made. */
function gitClones(home: string) {
  const folder = barndogPaths(home).git;

  return new Set(existsSync(folder) ? readdirSync(folder) : []);
}

/**
 * A clone made for this run shouldn't outlive a setup that didn't finish; one
 * that was already there belongs to an earlier setup and stays.
 */
function cloneCleanup(
  home: string,
  before: ReadonlySet<string>,
  workspaceId: string,
): { discard?: () => void; keep: () => void } {
  const paths = barndogPaths(home);
  if (before.has(basename(paths.bareClone(workspaceId)))) {
    return { keep: () => {} };
  }

  const discard = () => {
    rmSync(paths.bareClone(workspaceId), { recursive: true, force: true });
    rmSync(paths.fetchState(workspaceId), { force: true });
  };

  return { discard, keep: cleanUpIfInterrupted(discard) };
}

/** The setup choices that send local assets to the new workspace. */
const sharesLocalAssets: Record<LocalAssetChoice, boolean> = {
  keep: false,
  copy: true,
  move: true,
  leave: false,
};

/**
 * What setup does with a local folder beside a new Git or Cloud workspace:
 * keep it active (`keep`), and whether to share its assets afterwards.
 */
type LocalFolderPlan = {
  keep: LocalWorkspace | undefined;
  choice: LocalAssetChoice;
  share: boolean;
};

const noLocalFolder: LocalFolderPlan = {
  keep: undefined,
  choice: "keep",
  share: false,
};

/**
 * Offers the folder in use, else one `config.yaml` doesn't name (kept by
 * uninstall, or set aside at an earlier setup), since it still holds the
 * developer's assets. A folder that can't be read is left as it is, with a
 * warning; an empty one in use stays in use without a question.
 */
async function planLocalFolder(options: {
  active: LocalWorkspace | undefined;
  runtime: RuntimeContext;
  write: (message: string) => void;
  choose: (
    count: number,
    prompt: LocalAssetsPrompt,
  ) => Promise<LocalAssetChoice>;
}): Promise<LocalFolderPlan> {
  const { active, runtime, write } = options;
  const unreadable = (path: string) => (error: unknown) => {
    write(
      `${warn("!")} Couldn't read the local workspace at ${displayPath(path, runtime)}, so it stays as it is: ${friendlyMessage(error)}`,
    );

    return undefined;
  };

  const folder =
    active ??
    (await existingLocalWorkspace(runtime).catch(
      unreadable(barndogPaths(runtime.home).localWorkspace),
    ));

  if (!folder) {
    return noLocalFolder;
  }

  const count = await localRepoSource(folder, runtime)
    .model()
    .then((model) => model.assets.length + model.knowledge.length)
    .catch(unreadable(folder.path));

  if (!count) {
    // An unreadable or empty folder keeps whatever role it already had.
    return { ...noLocalFolder, keep: active };
  }

  const choice = await options.choose(count, {
    inactive: !active,
    folder: displayPath(folder.path, runtime),
  });

  return {
    keep: choice === "leave" ? undefined : folder,
    choice,
    share: sharesLocalAssets[choice],
  };
}

/** Why setup can't ask its questions: with a terminal present, CI is what turned them off. */
function noTerminalError(runtime: RuntimeContext) {
  if (runtime.env.CI && interactiveTerminal()) {
    return new CliError(
      "Setup needs to ask you questions, and the CI environment variable turns questions off.",
      "Unset CI, then run barndog init again.",
    );
  }

  return new CliError(
    "Setup needs an interactive terminal. Run it in your terminal, not from a script or pipe.",
    "barndog init",
  );
}

export async function runSetup(options: {
  restart?: boolean;
  server?: string;
  local?: boolean;
  repo?: string;
  browser?: boolean;
  chooseConnection?: (current?: SetupChoice) => Promise<SetupChoice>;
  confirmCreateRepo?: (url: string) => Promise<boolean>;
  confirmClone?: (url: string) => Promise<boolean>;
  chooseLocalAssets?: (
    count: number,
    options: LocalAssetsPrompt,
  ) => Promise<LocalAssetChoice>;
  chooseMoveTarget?: (
    targets: { value: string; name: string }[],
  ) => Promise<string>;
  confirmApply?: (settings: Settings) => Promise<boolean>;
  runtime: RuntimeContext;
  interactive?: boolean;
  write?: (message: string) => void;
  confirmRestart?: () => Promise<boolean>;
  choose?: ChooseHarnesses;
  chooseEnvironment?: ChooseEnvironment;
  chooseAdoption?: ChooseAdoption;
  confirmAdoption?: ConfirmAdoption;
  detected?: DetectedHarness[];
}): Promise<void> {
  const { runtime } = options;
  const { home } = runtime;
  const write = options.write ?? print;
  // Checked first, so a wrong command line fails before any question.
  if (
    [options.local, options.server, options.repo].filter(Boolean).length > 1
  ) {
    throw new CliError(
      "--local, --repo and --server can't be combined. Choose one.",
      "barndog init --help",
    );
  }

  const previous = await readSettings(home);
  if (previous) {
    write(`Configuration already exists at ${barndogPaths(home).settings}.`);
    write("");
    if (!options.restart) {
      write(`To start setup again, run ${styleText("bold", "barndog init")}.`);

      return;
    }
  }

  const interactive = options.interactive ?? interactiveTerminal();

  if (!interactive) {
    throw noTerminalError(runtime);
  }

  if (previous) {
    const confirmed = await (
      options.confirmRestart ??
      (() =>
        confirm({
          message:
            "Set up again? Your current selection on this machine will be replaced. Choosing a different source removes what's installed from the current one.",
          default: false,
          theme: promptTheme,
        }))
    )();

    if (!confirmed) {
      write("Setup cancelled. Configuration was not changed.");

      return;
    }
  }

  write(`\n${heading("setup")}\n`);

  const choice: SetupChoice =
    flagChoice(options) ??
    (await chooseSource(previous, options.runtime, options.chooseConnection));

  const server = choice.kind === "cloud" ? choice.server : undefined;
  let workspace: ChosenWorkspace | undefined;
  let discardWorkspace: (() => void) | undefined;
  let keepWorkspace = () => {};

  if (choice.kind === "local") {
    const fresh = !existsSync(barndogPaths(home).localWorkspace);
    const local = await localWorkspace(options.runtime);
    workspace = { kind: "local", local };
    // A folder made for this run shouldn't outlive a setup that didn't finish.
    if (fresh) {
      discardWorkspace = () =>
        rmSync(local.path, { recursive: true, force: true });

      keepWorkspace = cleanUpIfInterrupted(discardWorkspace);
    }
  }

  if (choice.kind === "git") {
    const clonesBefore = gitClones(home);
    const url = checkRepositoryUrl(
      await cloneOrigin(choice.url, options.runtime),
    );

    let head: RemoteHead = null;
    let cloned: GitWorkspace | null = null;
    try {
      head = await inspectRepository(url, options.runtime);
    } catch (error) {
      if (!(error instanceof RepositoryAccessError)) {
        throw error;
      }

      write(`${error.message}`);
      write(
        dim(
          "Git has to be able to clone this repo on this machine. Once it can, BarnDog manages it for you.",
        ),
      );

      const clone = await (
        options.confirmClone ??
        (() =>
          confirm({
            message: `Clone it now into ${barndogPaths(home).git}? Git will ask for anything it needs.`,
            default: true,
            theme: promptTheme,
          }))
      )(url);

      if (!clone) {
        throw error;
      }

      cloned = await cloneGitWorkspace(url, options.runtime);
    }

    if (!head && !cloned) {
      const create = await (
        options.confirmCreateRepo ??
        ((target: string) =>
          confirm({
            message: `${target} is empty. Set it up as a BarnDog workspace?`,
            default: true,
            theme: promptTheme,
          }))
      )(url);

      if (!create) {
        throw new CliError("Setup stopped. The repository was not changed.");
      }
    }

    const git =
      cloned ??
      (head
        ? await connectGitWorkspace(url, head.branch, options.runtime)
        : await createGitWorkspace(
            url,
            basename(url).replace(/\.git$/, "") || "Workspace",
            options.runtime,
          ));

    workspace = { kind: "git", git };
    ({ discard: discardWorkspace, keep: keepWorkspace } = cloneCleanup(
      home,
      clonesBefore,
      git.workspaceId,
    ));

    write(`${dim("Git repo")}  ${url}`);
    write(
      dim(
        "Anything merged to its default branch installs on every machine that selected it, including code that runs. Keeping the repo safe is the job of its maintainers and members, so protect the default branch.",
      ),
    );

    if (!head && !cloned) {
      write(
        dim(
          "Next, protect the default branch on your Git host and let members push other branches.",
        ),
      );
    }
  }

  if (server) {
    write(`${dim("Workspace")}  ${server}`);
    let session;
    try {
      session = await authStatus(options.runtime, server);
    } catch (error) {
      if (!(error instanceof LoginRequiredError)) {
        throw error;
      }

      await runLogin(
        {
          server,
          browser: options.browser !== false,
          runtime,
          force: true,
          interactive,
          duringSetup: true,
        },
        write,
      );

      session = await authStatus(options.runtime, server);
    }

    write(
      `${dim("Signed in")}  ${session.context.developer.name} · ${session.context.organization.name}`,
    );
  }

  const local =
    choice.kind === "local"
      ? noLocalFolder
      : await planLocalFolder({
          active: previous?.localWorkspace,
          runtime,
          write,
          choose: options.chooseLocalAssets ?? chooseLocalAssets,
        });

  const connected = Boolean(server || workspace);
  write("");
  let environmentChoices: EnvironmentChoices | undefined;
  const initialized = initialize({
    runtime,
    server,
    workspace,
    keepLocal: local.keep,
    chooseEnvironment: async (choices) => {
      environmentChoices = choices;

      return (options.chooseEnvironment ?? environmentChooser(write))(choices);
    },
    choose: options.choose ?? chooseHarnesses,
    detected: options.detected,
    confirm: async (settings) => {
      write("");
      write(bold("Review setup") + dim(" (applies to this whole machine)"));
      write("");
      for (const line of fields([
        ["Coding tools", settings.harnesses.join(", ") || "none"],
        [
          "Workspace",
          settings.connection?.server ??
            settings.gitWorkspace?.url ??
            settings.localWorkspace?.path,
        ],
      ])) {
        write(line);
      }

      if (settings.connection || settings.gitWorkspace) {
        const selection = selectionState(settings);
        write("");
        write(
          `${bold("Scope sets")} ${dim(`(${selection.subscriptions.length})`)}`,
        );

        write(
          selection.subscriptions.length
            ? table(
                selection.subscriptions.map((subscription) => {
                  const scope = environmentChoices?.scopes.find(
                    (scope) =>
                      scope.id === subscription.scope.id &&
                      scope.type === subscription.scope.type,
                  );

                  if (!scope && settings.localWorkspace) {
                    return ["local", "Your local assets", subscription.mode];
                  }

                  return [
                    scope
                      ? originLabel(scope)
                      : `${subscription.scope.type}/${subscription.scope.id}`,
                    scope?.name ?? "",
                    subscription.mode,
                  ];
                }),
                { header: ["Scope", "Name", "Mode"] },
              ).join("\n")
            : dim("  None."),
        );

        // Git setups rarely pick single assets, so only show a section with something in it.
        if (!settings.gitWorkspace || selection.individualAssetIds.length) {
          write("");
          write(
            `${bold("Individual assets")} ${dim(`(${selection.individualAssetIds.length})`)}`,
          );

          write(
            selection.individualAssetIds.length
              ? table(
                  selection.individualAssetIds.map((id) => {
                    const asset = environmentChoices?.catalog.assets.find(
                      (asset) => asset.id === id,
                    );

                    return asset
                      ? [asset.name, asset.kind, originLabel(asset.origin)]
                      : [id, "", ""];
                  }),
                  { header: ["Name", "Kind", "Origin"] },
                ).join("\n")
              : dim("  None."),
          );
        }
      }

      write("");

      return options.confirmApply
        ? options.confirmApply(settings)
        : confirm({
            message: connected
              ? "Save and install this environment?"
              : "Save this local setup?",
            default: true,
            theme: promptTheme,
          });
    },
    apply: connected
      ? async (settings) => {
          for (const line of renderSyncOutput(
            await synchronize(undefined, options.runtime, settings),
            options.runtime,
          )) {
            write(line);
          }
        }
      : undefined,
  });

  const result = await initialized
    .catch((error: unknown) => {
      discardWorkspace?.();
      throw error;
    })
    .finally(keepWorkspace);

  if (result.cancelled) {
    discardWorkspace?.();
    write(
      "Setup cancelled. Configuration and installed assets were not changed. Your sign-in is retained.",
    );

    return;
  }

  if (local.share) {
    const to =
      choice.kind === "cloud"
        ? await (options.chooseMoveTarget ?? chooseMoveTarget)(
            await cloudMoveTargets(options.runtime),
          )
        : undefined;

    write("");
    for (const line of renderMove(
      await moveLocalAssets(
        {
          to,
          keepLocal: local.choice === "copy",
          confirmUrlQuery: confirmSharingUrlQuery({
            interactive: true,
            write,
            fix: "barndog local move --all --allow-url-query",
          }),
        },
        options.runtime,
      ),
    )) {
      write(line);
    }
  }

  // Only a first setup asks: later runs already had the chance, and `barndog adopt` stays available.
  if (!previous) {
    await offerAdoptionAtSetup(runtime, {
      write,
      choose: options.chooseAdoption,
      confirm: options.confirmAdoption,
    });
  }

  write("");
  write(`${selected("✔")} Saved to ${result.configPath}`);
  write("");
  if (connected) {
    write(
      `${dim("Next:")} ${bold("barndog status")}  ${dim("see what's installed and where")}`,
    );

    write(
      choice.kind === "cloud"
        ? `      ${bold("barndog skills install")}  ${dim("add more (also mcp, hooks, sets)")}`
        : `      ${bold("barndog skills add <url>")}  ${dim("add from a repo (also hooks add, mcp add)")}`,
    );

    write(`      ${bold("barndog sync")}  ${dim("pick up published updates")}`);
    if (choice.kind === "local") {
      write(
        `      ${dim(`add assets under ${workspace?.kind === "local" ? workspace.local.path : ""}`)}`,
      );
    }
  } else {
    write(
      `${dim("Next:")} ${bold("barndog sync")}  ${dim("then connect a Git repo or Cloud Workspace later with barndog init")}`,
    );
  }
}
