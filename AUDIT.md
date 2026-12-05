# AGENTS.md compliance audit — 2026-11-17

Every tracked file was read line by line, except `pnpm-lock.yaml` and `LICENSE`. That covers all 152 source files under `src/`, all 75 test files in `src/tests/` (untracked work in progress included), and all 18 config, CI, script and doc files. Sixteen reviewers did the reading, on top of the earlier whole-tree searches. ✔ = checked against the code by hand; the rest are reviewer findings with the quoted code, not re-run.

**Baseline:** commit `d84c526`, plus uncommitted work that was going on during the audit (an OpenCode harness touching 33 tracked files, and new tests). Some line numbers may have shifted since, and new OpenCode source added after the source pass was only checked where the test and config reviewers ran into it.

Paths in sections 1–3 are relative to `src/`; sections 4–5 give repository-relative paths.

## 1. Behavior bugs

### Data loss or a stuck machine

- ✔ `features/collaboration/workspace-store.ts:264` — the recovery-snapshot check uses `startsWith(… + "/")`, but the snapshot path comes from `join()`. On Windows it never matches, so every interrupted working-copy update fails with "no recovery snapshot". Use `isInside()`.
- ✔ `features/collaboration/workspace-git.ts:461` — `push --origin` catches any `CliError` from `findGit()` (Cloud record, edits left by an interrupted update), then saves a fresh record with `base: []` over the existing one. Catch `NoWorkingCopyError` only, as `workspace.ts:479` does.
- ✔ `features/auth/credentials.ts:129` — the credentials lock is a bare `mkdir` with no stale recovery. After a crash, every `login`/`logout` says "Another sign-in or sign-out is running" until the user deletes the folder, and nothing tells them to. Use `withPidLock()`.
- ✔ `shared/lock.ts:31-59` — `withPidLock` has the same problem: a crash between `mkdir` and writing `pid` leaves a lock with no PID, and every later run throws the "starting" message with no hint. Two processes that both see a dead PID can both take the lock, and `rm` without `force` can throw `ENOENT`.
- ✔ `features/environment/transaction.ts:304` — `journalSchema.parse(JSON.parse(text))` on `pending-sync.json`. A truncated journal throws a raw `SyntaxError`, and recovery runs before every locked command, so every command fails.
- ✔ `features/workspace/snapshot.ts:181` — `git cat-file --batch` answers `<hash> missing` for an absent object. `size` becomes `NaN` and every later blob in the batch is silently wrong.
- `features/mcps/import.ts:427` — the backup is named `${basename}-${Date.now()}.bak` inside a per-server loop. Two servers patched in the same millisecond share one backup, and the second is a copy of the already-patched file.
- `features/mcps/import.ts:407` — `if (await fileText(target).catch(() => null))` treats an empty existing file as free and overwrites it. It also hides `EACCES`.
- `features/imports/local.ts:188` — re-adding a deleted asset as a fork keeps the old import record, so `update` keeps following the repo.

### Flags and modes ignored

- ✔ `commands/sync.ts:29` — `sync --auto` ignores `--dry-run`, `--config` and `--verbose` and swallows every error. `sync --auto --dry-run` really syncs.
- ✔ `ui/scope-install.ts:51`, `ui/selection.ts:38`, `ui/auth.ts:60`, `ui/onboarding.ts:169` — these check `process.stdin/stdout.isTTY` instead of `context.mode.interactive`, so `--no-interactive`, `CI` and (in scope-install) `--json` still prompt. `init` doesn't pass the mode at all.
- ✔ `ui/add-skills.ts:62`, `ui/add-hook.ts:162` — `fetchRemote(…, { allowPrompt: true })` is hard-coded, so `skills add` and `hooks add` can hang on a Git credential prompt in CI.
- ✔ `features/collaboration/workspace-github.ts:245` — `push --new` is refused when the pull request changed on GitHub, because the head check runs before `if (options.new) pull = undefined`.
- `commands/asset-list.ts:55` — with `--json`, a failed catalog fetch is dropped: the caller gets a partial list and exit 0.

### Wrong result

- ✔ `features/mcps/index.ts:246` — `mcp auth` logs in with `asset.name`, not the installed key. After a clash rename, `claude/codex mcp login` targets a server that doesn't exist.
- ✔ `features/migration/move.ts:224` — `item.path.includes(`/${name}`)` matches substrings, so `local move foo` finds `foobar`.
- ✔ `features/doctor/index.ts:72,83,94,134,39` — doctor returns early on a config, session or Git-access failure, against its own comment "Every check runs; one failure never hides the others". `failure()` (line 22) also drops `CliError.command`, so destructive fixes show only the prose hint.
- ✔ `features/hooks/test.ts:193` — the 1 MiB cap is one counter for stdout and stderr together, though it is documented as per stream. `chunk.toString()` per chunk also breaks multi-byte characters.
- ✔ `platform.ts:207` — `programOutput` decodes per chunk (multi-byte characters become U+FFFD) and compares `maxBytes` against UTF-16 length.
- `features/collaboration/workspace.ts:387` — `markResolved` compares paths with `===`, so a differently-cased path or a path through a symlink reports "isn't an unresolved conflict".
- `features/collaboration/workspace.ts:483-517` — an unregistered folder's record is saved before the kind and name checks, so a rejected push still registers the folder.
- `ui/onboarding.ts:198` — the `--local/--repo/--server` conflict is reported after the user answers "Set up again?".
- `ui/onboarding.ts:342` — `.catch(() => 0)` turns an unreadable local folder into "0 local assets" and skips the keep/move question.
- `features/inventory/index.ts:224` — origin labels are split on `/` to recover the scope ID. This only works because the scope has no slug.
- `commands/asset-install.ts:99`, `commands/sets.ts:99` — `origin.replace(":", "/")` instead of `splitOrigin()`. `commands/asset-install.ts:237` rebuilds `{type, slug}` from a label, giving `org-<name>` suggestions.
- `features/native/configuration.ts:363` — a Cursor `hooks.json` that exists but has no `"version"` is rejected as "a version BarnDog doesn't support".
- `features/environment/sync.ts:106` — `followImports(…).catch(() => [])` hides every import failure.
- `features/auth/session.ts:210` — `authStatus` turns any server-selection failure into "not signed in".

### Raw errors where the user needs a fix

- ✔ `config/state.ts:61-91` — a damaged `state.json` gives a raw `SyntaxError` or a plain `Error`.
- ✔ `features/auth/transport.ts:39` — `new URL(value)` is unguarded, so `login --server foo` prints just "Invalid URL".
- `features/hooks/test.ts:138` — a `--input` file that isn't JSON gives a raw `SyntaxError`.
- `features/environment/operations.ts:150`, `features/mcps/index.ts:62`, `ui/add-mcp.ts:27` — `--decisions`, `mcp create --file` and `mcp add --file` use raw `readFile` and `JSON.parse`.
- `features/collaboration/workspace-store.ts:255,276`, `features/workspace/packages.ts:104` — working-copy records and the cache manifest are read with unguarded `JSON.parse`.
- `features/workspace/format.ts:127` — a hand-edited `barndog.yaml` gives a raw `YAMLParseError`.
- `features/mcps/import.ts:348` — invalid Codex TOML throws a raw `TomlError`, which breaks `mcp add` for every tool.
- `features/mcps/index.ts:252` — a missing `claude`/`codex` binary rejects with a raw `spawn ENOENT`.
- `features/workspace/setup.ts:220` — `writeFile(…, { flag: "wx" })` after an interrupted earlier run gives a raw `EEXIST` that no command fixes.
- `features/environment/transaction.ts:137,151,354`, `features/onboarding/environment.ts:66`, `features/collaboration/workspace-git.ts:85` — plain `Error`s for states the user can cause, such as a hand-edited journal or backup, or a workspace that hasn't been fetched.

### Fixes that don't work as printed

- ✔ `features/native/configuration.ts:259,268` — `barndog mcp rename <name>` is missing `--as`, and `:268` also needs `--origin`. `features/environment/operations.ts:336` has the same gap for `rename`.
- ✔ `config/settings.ts:166` — `mv … && barndog init` is POSIX-only and changes files, so it belongs in `command` via `fixSteps()`.
- ✔ `features/collaboration/workspace-github.ts:239` and `commands/capabilities.ts:107` — `&&` fails in Windows PowerShell 5.
- `features/workspace/git.ts:316` — the identity hint sets only `user.email` (Git also needs `user.name`), uses POSIX quoting, and changes global config without the `command` option.
- `features/workspace/git.ts:292`, `features/workspace/repo-source.ts:289`, `features/workspace/setup.ts:159` — `git clone ${url}` clones into the current folder and leaves the URL unquoted.
- `ui/assets.ts:225` — the next-page hint quotes the search with `JSON.stringify`, which isn't shell-safe.
- `platform.ts:138` — `fixSteps` joins with `; ` on Windows, so `barndog sync` runs even when `Remove-Item` failed.

### Windows details to check on a Windows machine

- `platform.ts:251` — the `bash` PATH fallback can resolve `System32\bash.exe` (WSL).
- `platform.ts:177` — `exit $LASTEXITCODE` can exit 0 when the program wasn't found.
- `features/workspace/git.ts:94,145` — `core.hooksPath=/dev/null` on Windows.

## 2. Rule violations

### Errors (`CliError` message and hint)

- 80 messages have two or more sentences, usually "what happened. what to do."; 89 have no hint. Full list: `/private/tmp/claude-501/-Users-yurii--claude-spares-spare-ILr1C3/943440c9-4fa8-4583-ad53-e5efab7722a6/scratchpad/clierrors.txt`. `errors.ts:228-281` (server refusal text) does the same.
- Lock messages tell the user to delete something in prose, with no `command`: `features/environment/transaction.ts:428`, `shared/lock.ts:43,58`.
- Markdown backticks in messages: `features/migration/migrate.ts:248`, `commands/availability.ts:166,173`.

### Terminal output

- `barndog …` commands printed without bold:
  - `ui/environment-onboarding.ts:55,113`
  - `ui/collaboration.ts:248,271`
  - `ui/connection.ts:115`
  - `ui/auth.ts:83`
  - `ui/add-hook.ts:134`
  - `ui/clash.ts:65`
  - `commands/status.ts:66,92`
  - `program.ts:304`
- Markdown backticks in output: `ui/add-asset.ts:45`, `program.ts:152`.
- Exit codes set outside `cli.ts`: `ui/auth.ts:181`, `commands/capabilities.ts:187`, `commands/hooks.ts:77`.
- Colors outside the theme: `"cyan"` at `program.ts:568`; the unnamed 256-color fallback at `ui/theme.ts:43`.
- Inquirer used in `commands/`: `commands/asset-share.ts:2,47` (`ask`, also imported by `asset-install.ts`).

### One typed function per operation

- Typed results are thrown away: `commands/collaboration.ts:47` (`Promise<unknown>`); `renderCollaboration`, `renderMcp` and `print` then work out the type from the shape with `"x" in` checks.
- One handler for several operations:
  - `commands/collaboration.ts:256` (versions, show and diff, with required `from`/`to` typed for all three)
  - `commands/mcp.ts:18` (create and update)
  - `commands/asset-share.ts:60` (fork and promote)
  - `commands/sets.ts:207` (`name === "switch-team"`)
  - `features/discovery/index.ts:119` (`copyToScope("promote" | "fork")`, whose variants use different routes and bodies)
- String results that should be unions:
  - `ui/add-skills.ts:83,199` (`!== "move"`)
  - `ui/add-mcp.ts:88` (`"paste"`)
  - `features/mcps/import.ts:374` (`label.includes("project")` decides user vs project scope)

### Types

- `kind: string` where a union exists:
  - `features/environment/writes.ts:268`
  - `features/environment/settle-names.ts:20`
  - `features/workspace/overlay.ts:19`, the root cause, since it is in the persisted schema
  - `MoveOptions`, `MoveRow`, `MigrationRow`
  - the `ui/output.ts` `Row`
  - `features/imports/local.ts:86,169,278,308` (inline `"skill" | "hook"`)
- `features/environment/events.ts:9,15,24,30` — `SyncEvent` writes out the kind unions (`"mcp" | "hook" | "knowledge" | "sync"`, `"skill" | "mcp" | "hook"`) instead of using `AssetKind` and the native-kind type from `harnesses/registry.ts` (`nativeKinds`).
- Option types copied inline instead of shared: `features/collaboration/workspace*.ts` (`PushOptions`, `PackageTarget`, `WorkingCopyTarget`).
- One type with two names: `EnvironmentChoices = OnboardingChoices` (`features/onboarding/environment.ts:113`).
- Lists repeated without `satisfies`: modes, overrides and GitHub options in `commands/sets.ts`, `commands/asset-install.ts` and `commands/github.ts`.
- `"key" in` checks on loosely typed data:
  - `features/collaboration/workspace-store.ts:220,234`
  - `features/collaboration/index.ts:338`
  - `features/collaboration/results.ts:26`
  - `features/collaboration/workspace-github.ts:149`
  - `ui/add-mcp.ts:118`
  - `errors.ts:338`
  - `features/repositories/context.ts:41`

### Typed API client

- `schema.parse((await client.GET(…)).data)` instead of `parsed()`:
  - `features/auth/session.ts:102,122,217,233`
  - `features/server/connection.ts:54`
  - `features/server/origin.ts:74,79`
  - `features/hooks/catalog.ts:16`
  - `features/skills/catalog.ts:23,35`

### Harness adapters and the asset-kind registry

- `features/mcps/import.ts:327` — `harnessServers()` reads each tool's file by harness ID.
- `features/native/configuration.ts:228,252` — `toml ? "mcp_servers" : "mcpServers"` and Codex-only TOML logic.
- `config/settings.ts:97` and `features/hooks/test.ts:90` — harness names written out by hand.
- `"hook.yaml"`/`"SKILL.md"` written 16 times outside `assetKinds[kind].manifest`; the `hook.yaml` read-and-parse is copied in `features/hooks/test.ts:83`, `features/environment/stage.ts:228` and `features/hooks/divergence.ts:35`.
- Folder names written by hand:
  - `features/workspace/format.ts:408,426,449,477,585` (`skills`, `hooks`, `mcp`, `knowledge`)
  - `features/mcps/import.ts:406,454,456` (`"org/mcp"`, while `assetPath()` exists)
  - `ui/environment-onboarding.ts:66`
  - `features/collaboration/workspace-git.ts:134`
- `commands/collaboration.ts:259` branches on a display word.

### Regexes (named, documented, table-tested)

- Inline or untested:
  - `features/repositories/context.ts:42` (Git error output)
  - `features/imports/local.ts:241` (duplicates `splitFrontMatter()`)
  - `ui/format.ts:68,254`
  - `features/environment/names.ts:129`
  - `features/knowledge/index.ts:219`
  - `features/workspace/format.ts:450,454,524` (`/\.ya?ml$/` three times)
  - `features/workspace/snapshot.ts:66`
  - `features/imports/discover.ts:258`
  - `features/imports/remote.ts:103`
- Logic copied in several places: stripping `.git` from a URL (`features/migration/move.ts:116`, `ui/onboarding.ts:291`); splitting search terms (`commands/sets.ts:86`, `ui/asset-list.ts:76`, `ui/pick.ts:56`).

### Shared helpers, files and the feature tiers

- `features/repositories/context.ts:24` is a second Git runner, with inline `5000` and `65536`.
- `features/github/pulls.ts:7` imports `features/workspace/` from the same tier.
- `toolNames()` lives in `features/hooks/adapt.ts` and is reimplemented in `features/hooks/divergence.ts:28`.
- Duplicate helpers:
  - `publishedId`: `features/collaboration/workspace-github.ts:40`, `features/collaboration/workspace.ts:70`
  - the definitive-refusal status list: `features/collaboration/workspace.ts:682`, `features/collaboration/workspace-github.ts:311`
  - the Git environment-scrubbing block: `features/workspace/git.ts:79,135`
  - the command-group lookup in four `commands/` files
  - `addCommand` in two `commands/` files
  - `commandPath` written out again at `program.ts:624`
  - `RuntimeContext` built three times (`program.ts`, `entry/knowledge-startup.ts`, `entry/mcp-launch.ts`)
  - document-to-summary mappings in `features/knowledge/index.ts` and `features/catalog/index.ts`
- Missing files handled by hand:
  - `features/environment/auto-sync.ts:35`
  - `features/mcps/import.ts:343`
  - `features/hooks/divergence.ts:35,47`
  - `features/imports/folder.ts:120`
  - `platform.ts:111,418`
- Raw `readFile` where `fileText()` belongs:
  - `features/collaboration/index.ts:600,625,630`
  - `features/hooks/test.ts:83,133`
  - `features/github/pulls.ts:93`
  - `features/mcps/import.ts:426`
- `state.json` is serialized in `features/environment/writes.ts:285`, away from its schema in `config/state.ts`.
- `packageManifest` is a path builder outside `barndogPaths()` (`config/paths.ts:68`).

### Numbers without names

- `limit: 100` instead of `PAGE_SIZE`: `features/skills/catalog.ts:38`, `features/hooks/catalog.ts:19`.
- Timeouts: `features/workspace/publish.ts:200,296,331`, `features/workspace/git.ts:285`.
- Picker sizes in `ui/`, and `0o600` in `shared/files.ts:33`.
- The magic-number lint rule misses these because it runs with `detectObjects: false`.

### Names and comments

- Unclear positional arguments:
  - `synchronize(undefined, runtime, undefined, …)` at 12 call sites
  - `knowledgeList(true, …)`
  - `serverFetch(…, false)`
  - `remoteHead(…, true)`, `fetchBranch(…, true)`
  - `apply(…, undefined, true)`
  - `adoptMoved(…, bool)`
  - `convertServer(x, undefined, true)`
  - `adaptHook(…, undefined, …)`
  - `switchCommand(…, bool)`
  - `context.setup(true, …)`
- Doc comments attached to the wrong declaration:
  - `features/onboarding/environment.ts:147`
  - `features/inventory/index.ts:53`
  - `ui/hook-compatibility.ts:15`
  - `features/server/catalog.ts:22`
  - `program.ts:185`
- Stale comment: `features/hooks/test.ts:70` says "POSIX shell".
- Leftover no-ops: `{ ...{}, runtime }` in `features/collaboration/workspace-git.ts:556,613` and `features/migration/move.ts:342`; `{ ...runtime, cwd: cwd }`; the nested spread at `features/imports/local.ts:335`.
- Dead branch: `target === "me" ? "me" : target` (`commands/asset-share.ts:166`).
- A local `parsed` shadows the import (`features/mcps/index.ts:189`).

## 3. Judgement calls

- One job per module:
  - `features/collaboration/workspace.ts` (768 lines; Git imports `markResolved` from the Cloud file)
  - `features/workspace/format.ts`
  - `ui/onboarding.ts`
  - `program.ts` (help visibility could be its own file)
  - `features/inventory/index.ts` `inventory()`
  - `features/asset-selection/index.ts:215` `applySelectionAction`
  - `features/imports/discover.ts`
- Global state that can't be injected: the `clashPrompt` singleton (`features/environment/sync.ts:65`, set at `program.ts:618`).
- An undocumented `status` field in `--json` errors (`ui/output.ts:309`), which is public surface.
- Instruction hints are rendered bold, as if they were commands (`ui/output.ts:289`).
- `.default("skill")` on `github --kind` (`commands/github.ts:63,131`) vs "never default a package kind to Skill".
- `readSettings(home).catch(() => null)` in `commands/availability.ts:52,111` hides a corrupt config.
- Extra server round trips: `selectOrigin` twice (`features/collaboration/workspace.ts:489,521`); `connection()` twice (`features/github/connections.ts`); `GET /v1/context` + parse in four places.
- Smaller items: `fileExecutable` reads whole files on Windows; `FRONT_MATTER` misses an empty block; `writeAtomic` has no retry for Windows `EPERM`; `DesktopApp.name` serves three platforms; no 260-character path check on Windows.

## 4. Tests (`src/tests/`)

[untracked] marks files that are new work in progress.

### Bugs and risks

- ✔ `src/tests/setup.ts:24` — only `CLAUDE_CONFIG_DIR` and `CODEX_HOME` are cleared. The new OpenCode harness refuses a custom `XDG_CONFIG_HOME` the same way, so a developer's own `XDG_CONFIG_HOME` decides whether sync tests pass. Also clear `XDG_DATA_HOME` and `XDG_DATA_DIRS`, which Linux detection reads.
- ✔ `src/tests/auth.test.ts:263` — the redirect test uses the real global `fetch` and redirects to `https://example.com/stolen`. If redirect rejection regressed, the test would send the bearer token to the internet, and the bare `rejects.toThrow()` would still pass.
- ✔ `src/tests/opencode.test.ts:46` [untracked] — `skillDirectory()` uses `resolve()` but the test expects `join()`. On Windows these give `C:\fixture\…` vs `\fixture\…`, so this probably fails on the Windows CI leg.
- `src/tests/cli-contract.test.ts:762` — on failure, the lock-holding child process is never killed, and the test polls with `sleep`.
- `src/tests/git-workspace.test.ts:777` — polls for a file while the detached `sync --auto` child may still be writing, then `rm`s the folder, so the two can race.
- `src/tests/git-workspace.test.ts:106` — `GIT_AUTHOR_*`/`GIT_COMMITTER_*` are set on `process.env` at module load and never restored.
- `src/tests/global-setup.ts:7` — the build runs with `stdio: "ignore"`, so a `tsc` failure kills every suite with no cause shown. It also loads the developer's `.env`, so a custom `BARNDOG_DEFAULT_SERVER` gets built into the `dist/` that tests run.
- Seven `process.chdir` calls instead of `server.run(args, { cwd })` or `testRuntime({ cwd })`: `src/tests/cloud-commands.test.ts:671`, `src/tests/cloud-flows.test.ts:242,271,350,467,489`, `src/tests/git-workspace.test.ts:810`.
- Real platform or environment used where the test should supply one:
  - `src/tests/onboarding.test.ts:55` (a Windows developer with Cursor installed fails it)
  - `src/tests/program-output.test.ts:6` (`process.cwd()` as home)
  - `src/tests/errors.test.ts:151` (shared `tmpdir()` as home)
  - `src/tests/ui-auth.test.ts:31` (`/unused` as home) [untracked]
  - `createProgram` with no runtime in `src/tests/set-commands.test.ts:44` and `src/tests/workspace-commands.test.ts:17,102` [untracked]
- Mocks not reset between tests, so results depend on test order:
  - `src/tests/asset-picker-commands.test.ts` [untracked]
  - `src/tests/set-commands.test.ts:56` [untracked]
  - `src/tests/doctor-failures.test.ts:37`
  - `src/tests/mcp-launch-entry.test.ts:49`
  - `src/tests/mcp-auth-process.test.ts:11`
- `expect` inside an HTTP server callback, where a failure hangs the request or becomes an unhandled error: `src/tests/remote.test.ts:36`, `src/tests/repository-onboarding.test.ts:91`, `src/tests/setup-connected.test.ts:103,145`.
- `mkdtemp` runs before cleanup is registered, so a throw leaks the folder and the `fetch` stub: `src/tests/cli-contract.test.ts:531,594`.

### Tests that can't fail, or check the wrong thing

- ✔ `src/tests/errors.test.ts:61` — `friendlyHint(error)).not.toBe("")` passes for `undefined`. The test only proves the code isn't echoed; completeness actually comes from the exhaustive `Record` in `errors.ts`.
- ✔ `src/tests/paths.test.ts` — `setupClone()` (`~/.barndog/git/.setup-<id>.git`) isn't pinned, though AGENTS.md says the test pins every path.
- ✔ `src/tests/git-workspace.test.ts:2418` — accepts either `dev-local-audit` or `org-org-audit` as the Hook folder.
- `src/tests/sync.test.ts:42` — says `--config` "is read instead", but only checks that `config.yaml` didn't change.
- `src/tests/pick.test.ts:48` [untracked] — the assertion repeats the implementation.
- `src/tests/set-commands.test.ts:76` [untracked] — the filter cases pass whatever the filter does.
- `src/tests/format-edge-values.test.ts:10` — with colors off, every `badge` state gives the same output.
- `src/tests/mcp-import-edges.test.ts:43` [untracked] — the "defaults description" loop never checks the description.
- `src/tests/cloud-commands.test.ts:648` — says "merged" but nothing is merged or asserted.
- `src/tests/migration-behavior.test.ts:188` — says "without writes" but only checks that no POST was sent.
- No assertions at all: `src/tests/ui-auth.test.ts:217,237` [untracked], `src/tests/setup-prompt-paths.test.ts:107` [untracked] (the review screen isn't inspected), `src/tests/selection-errors.test.ts:84,119`, `src/tests/ui-add-mcp.test.ts:134` [untracked], `src/tests/mcp-launch-entry.test.ts:79`.
- `toBeTruthy()` on output or JSON (`[]` and `{}` pass): `src/tests/cloud-flows.test.ts:108,154,155,171,246,247,353`; `src/tests/cli-contract.test.ts:327`.
- Bare `rejects.toThrow()`, which any error passes (about 40 cases):
  - `src/tests/remote.test.ts`, `src/tests/selection-errors.test.ts`, `src/tests/transaction-guards.test.ts`
  - `src/tests/working-copy-recovery.test.ts`, `src/tests/availability-behavior.test.ts`, `src/tests/lock.test.ts`
  - `src/tests/setup-connected.test.ts`, `src/tests/auto-sync.test.ts`, `src/tests/cloud-flows.test.ts:408`, `src/tests/auth.test.ts:263,298`
  - `src/tests/setup-prompt-paths.test.ts:246`, `src/tests/git-working-copy-errors.test.ts:93,119,155`
  - `src/tests/installed-names.test.ts:267`
- Wrong titles: `src/tests/git-workspace.test.ts:926` (claims `--local` and only tests `--repo`), `src/tests/pick.test.ts:53`, `src/tests/ui-environment.test.ts:169`, `src/tests/git-working-copy-errors.test.ts:398`.

### Rule violations

- **Fake servers built by hand instead of `cloud(t)` + `sample()`.** These replies can drift from the contract:
  - `src/tests/cli-contract.test.ts:566,628` (`vi.stubGlobal("fetch")`)
  - `src/tests/installed-names.test.ts:420`
  - `src/tests/git-workspace.test.ts:958,1507,1966`
  - `src/tests/remote.test.ts:44`
  - `src/tests/repository-onboarding.test.ts:90`
  - `src/tests/setup-connected.test.ts:73`
  - `src/tests/auto-sync.test.ts:42`

  `src/tests/cloud.ts:133,139,146` also writes some replies by hand.

- **`cloud(t)` used only as a temp home, with internal modules mocked:** `src/tests/inventory-states.test.ts`, `src/tests/doctor-failures.test.ts`.
- **`patterns.test.ts` is missing cases:**
  - `expandHome` `~\`
  - `URL_WITH_PASSWORD` host with a port, and an empty password
  - control characters `\r`, `\x00`, `\x7f`, `\x9f` and the `\xa0` boundary
  - `setYamlName` with CRLF
  - an empty front-matter block
  - `hookSettingsOwner` negatives for Codex and Cursor
  - `withoutCopyNumber("-2")`
  - `validAssetName` at 64 characters
  - `WINDOWS_DEVICE_NAME` with `prn`, `aux`, `com0`
  - `scriptLike` with uppercase names and dotfiles
  - `looksLocal("h:repo")`
  - `firstUrl` with trailing punctuation
- **Parsing tests without invalid input or defaults:** `src/tests/auth.test.ts:317` (`login`), `src/tests/native-delivery.test.ts:260` (GitHub options), `src/tests/repository-onboarding.test.ts:254` (`--no-browser` never checked).
- **Duplicated helpers:**
  - `plain()` vs `stripVTControlCharacters` (`src/tests/cli-contract.test.ts:58`)
  - `download()` vs `packageReply()` (`src/tests/cloud.ts:112`)
  - `write()` (`src/tests/opencode.test.ts:344` = `src/tests/git-workspace.test.ts:116`)
  - `setupLocal()` copied out (`src/tests/git-workspace.test.ts:1307,1357`)
  - `installed()` defined twice (`src/tests/platform.test.ts:250,282`)
  - the "pull into copy" setup about 8 times in `src/tests/cloud-*.test.ts`
  - no shared temp-folder helper (62 `mkdtemp` calls)
  - IDs, `SERVER` and the inventory fixture repeated instead of imported from `src/tests/cloud.ts`
- **Hard-coded paths:** `.barndog/...` instead of `barndogPaths()` in `src/tests/cli-contract.test.ts`, `src/tests/installed-names.test.ts`, `src/tests/sync.test.ts`, `src/tests/state.test.ts`; `.claude` in `src/tests/ui-add-mcp.test.ts:75`; `60000` instead of `MILLISECONDS_PER_MINUTE` (`src/tests/git-working-copy-errors.test.ts:325`).
- **Smaller items:**
  - config edited as text instead of with `saveSettings` (`src/tests/cli-contract.test.ts:364`)
  - `assert` with nothing to narrow (`src/tests/onboarding.test.ts:289`)
  - shadowed names (`src/tests/cli-contract.test.ts:439`, `src/tests/asset-list.test.ts:177,290`)
  - duplicate import (`src/tests/hook-import-prompts.test.ts:3,12`)
  - `cloud(task.context as never)` (`src/tests/cloud-commands.test.ts:109,458`)
- **Judgement call:** `src/tests/git-workspace.test.ts` (3,162 lines) also tests `friendlyMessage`, `parseLocation`, `--help`, `stableId`, `checkRepositoryUrl` and `finish-build.mjs`; these belong in other test files.

## 5. Config, CI, scripts and docs

### Bugs and gaps

- ✔ `eslint.config.js:55` — `curly` and the blank-line rule apply only to `**/*.{js,ts}`, so `.mjs` isn't checked. `scripts/finish-build.mjs:16` has an `if` without braces.
- ✔ `eslint.config.js:108` — `no-nested-ternary`, `max-params`, `one-var`, `no-magic-numbers` and `complexity` skip `src/tests/**`. AGENTS.md states them for all code, and tests break all three of the first ones.
- `eslint.config.js:118` — `no-magic-numbers` runs with `detectObjects: false`, so `{ timeout: 5000 }` passes.
- `eslint.config.js` — the feature tiers aren't enforced by any rule. `github/` already imports `workspace/` from the same tier (`src/features/github/pulls.ts:7`). The layer rules don't stop `harnesses/` importing `entry/` or `program.ts`.
- `.github/workflows/release.yml` — runs on any `v*` tag without checking the commit is on `main` or that CI passed. It runs `pnpm test`, not `test:coverage`, and on Linux only.
- `pnpm-workspace.yaml` — the "refuses packages under a day old" behavior relies on pnpm's default; there's no `minimumReleaseAge` setting.
- `vitest.config.ts` — no global `restoreMocks`/`unstubEnvs`, which feeds the mock-leak bugs above.

### Doc/code mismatches

- ✔ AGENTS.md (Commands vs Architecture) — "mocks or local HTTP fixtures for the BarnDog API" allows the hand-built servers that the Architecture section forbids. Pick one rule.
- AGENTS.md, OpenCode paragraph (uncommitted) — names `mcp.path` as the MCP file; it's `mcp.file` (`path` is the key path inside it). The `opencode.ts` doc comment says `XDG_CONFIG_HOME`, but paths are fixed to `~/.config/opencode`.
- AGENTS.md — "`as` casts and `!` are rejected"; only _unsafe_ assertions are (`as const` passes).
- README — says Git workspaces "require" `gh`; `gh`/`glab` are optional and only open the review.
- `.env.example` — says `npm run build`; should be `pnpm build`.
- `package.json` — the description and keywords don't mention OpenCode, though README now does.

### Checked and holding

- CI runs lint, format, typecheck, knip and coverage on macOS, Linux and Windows.
- The release workflow checks the tag against `package.json`, publishes with provenance in the `npm` environment, and sends prerelease versions to `next`.
- `packageManager` is pinned, `@barndog-ai/*` is the only exemption, and no `package-lock.json` is tracked.
- Every script AGENTS.md lists exists, and knip runs twice.
- `finish-build.mjs` handles `BARNDOG_DEFAULT_SERVER` and the executable bit.
- Coverage thresholds (94.1/90/94.7/94.3) sit just below the totals (94.3/90.11/94.89/94.41).
- All ~70 files and identifiers named in AGENTS.md exist.
