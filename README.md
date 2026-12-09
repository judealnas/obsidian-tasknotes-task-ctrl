# TaskNotes Task Control

Stage tasks and control TaskNotes’ regular timers from a dockable Obsidian pane. Keep tasks beside your notes, track elapsed time or run a countdown, and start, pause, resume, stop, or complete tasks from their cards.

This branch provides **0.7.0-beta.3**, with staging and focus actions in the TaskNotes menu and automatic focus when you add tasks from the Focused picker. Installation instructions below use the published stable version, **0.6.0**. To test this beta in BRAT, select `0.7.0-beta.3`.

![Staged task cards with nested subtasks, an expanded parent list, and countdown controls](docs/assets/panel.png)

![Countdown and paused stopwatch cards in the Timers pane, with bulk controls](docs/assets/timers.png)

## Requirements

- **Obsidian 1.12.2 or later.**
- **TaskNotes 4.10.0 or later**, installed and enabled, for regular timers.
- **TaskNotes 4.13.0 or later** with the required API capabilities for staging and recurring completion. Relationships and task creation also depend on the corresponding TaskNotes capabilities.

If TaskNotes is missing, disabled, or too old, the pane explains the issue and connects when it becomes available. Recorded desktop recurrence checks used TaskNotes 4.18.2; the minimum version does not mean every supported version was tested. Physical mobile behavior and audible notification playback remain unverified.

## Installation

### BRAT

1. Install and enable TaskNotes and BRAT from **Settings → Community plugins → Browse**.
2. Run **BRAT: Add a beta plugin for testing** from the command palette.
3. Enter `judealnas/obsidian-tasknotes-task-ctrl`.
4. Select release **0.6.0**. Use BRAT’s frozen-version option to stay on a specific release; Latest tracking can include prereleases.
5. Enable **TaskNotes Task Control** in Community plugins.

The BRAT command also installs stable releases. See the [BRAT guide](https://github.com/TfTHacker/obsidian42-brat/blob/main/BRAT-DEVELOPER-GUIDE.md) for tracking options.

### Manual installation

Download `main.js`, `manifest.json`, and `styles.css` from [release 0.6.0](https://github.com/judealnas/obsidian-tasknotes-task-ctrl/releases/tag/0.6.0). Put them in `<vault>/.obsidian/plugins/tasknotes-task-ctrl/`, then enable the plugin in Community plugins.

To build this release from source, check out tag `0.6.0`, run `npm ci` and `npm run build`, and copy the same three files from the repository root.

## Using the pane

Open the ribbon icon **Open TaskNotes Task Control** or run **Open timer pane**. The pane initially opens in the right sidebar. Opening it again reveals the existing pane wherever you moved it. Its position survives restarts.

The pane fills its sidebar or editor pane, including widths above 480 pixels. **Staged** and **Timers** have independent saved order and counts. Tabs and controls stay visible while cards scroll.

### Task titles and relationships

Click a task title to open its note; Ctrl/Cmd-click opens it in a new tab. Titles use TaskNotes’ link overlay when enabled, including its native status controls and menu. Scheduled dates are hidden in these title chips. If a title appears as a plain link after loading, click **Refresh task titles** beside the tabs to render titles again, including parent and subtask links.

Cards can show two collapsible lists:

- **Parents · N** lists parents supplied by TaskNotes. When listed parents are related, ancestors appear before descendants, from root toward nearest parent. The list does not recursively add missing ancestors.
- **Subtasks · 1 of 3 complete** lists immediate subtasks. The completion count appears when TaskNotes’ completed statuses are available.

Expansion stays open during refreshes of the same card. Right-click a relationship title for its TaskNotes menu. Empty or unavailable lists are omitted. The card’s **Complete** action applies to its main task.

Cards show staged date, calendar age, and contexts where available, for example **Nov 18 · today · @home**. Timer cards without a staged date show their contexts. Tags are not displayed.

### Staging tasks

In **Settings → TaskNotes Task Control**, click **Configure TaskNotes**. This registers `staged` as a TaskNotes **Date** field and `focused` as a **Boolean** field, both with **no default value**. Setup runs only when clicked and preserves existing fields, notes, and task form layouts. If the key conflicts or setup is unavailable, configure it under **TaskNotes → Task Properties → Custom User Fields**. Incorrect or unreadable configuration disables staging with an explanation.

With **Staged** selected:

- Click **+** for a searchable batch picker. Completed, archived, and already-staged tasks are hidden. Selections are appended in selection order, and the picker stays open.
- Alternatively, right-click a task and choose **Note actions → Stage task**. Staging an already-staged task preserves its date and order.
- Staging writes `staged: YYYY-MM-DD` through TaskNotes. Tasks remain staged until completed or unstaged. Future dates appear on that local calendar date. Midnight updates age and eligibility; it does not clear the list or write task notes.
- Use each card’s timer controls, or **✕** to unstage. Unstaging stops eligible regular timing or clears a saved pause, protects Pomodoro timing, and writes `staged: null`.

Staged subtasks appear beneath their nearest known staged ancestor. Guide lines show the branches. The chevron before a title folds its staged descendants independently of the **Subtasks** relationship list and the card’s **Show details** triangle.

Drag a card’s grip, or use Up/Down keys on it, to reorder cards with the same displayed parent. A parent moves with its descendants. Dragging near the pane edges scrolls the list. Mobile layouts provide **▲/▼** controls; screen readers announce the new position.

### Focusing staged tasks

Click **Configure TaskNotes** in **Settings → TaskNotes Task Control** to register `focused` as a TaskNotes **Boolean** field with no default. Use the eye button, or right-click a TaskNotes task and choose **Note actions > Focus task / Unfocus task**, to focus or unfocus a staged task. **All** shows the full staged list, and **Focused** shows its focused tasks. Focus is stored in TaskNotes and survives reopening the pane. The selected filter is remembered.

Focusing expands a card. Unfocusing makes it compact. Use **Show details** or **Hide details** to change the card’s display without changing its focus or filter membership. These controls work before focused field setup. Your display choice survives switching filters while the pane is open. A focus change or reopening the pane restores the display based on the task’s focus.

Tasks with a status that TaskNotes marks completed, and archived tasks, are hidden from Staged. Task Control keeps the staging and focus properties as they are when you complete a task elsewhere. If you reopen it to an incomplete status and it is still staged with `focused: true`, it appears focused again.

Right-click a TaskNotes task and open **Note actions**: unstaged tasks offer **Stage task** and **Stage & focus task**; staged tasks offer **Unstage task** and **Focus task** or **Unfocus task**. Unstaging clears focus.

### Adding and creating tasks

With **Staged → Focused** selected, **+** stages and focuses tasks you select or create. With **Staged → All** selected, **+** stages them.

With **Timers** selected, **+** adds an idle card without starting tracking. Completed tasks remain selectable at the end of the picker. Adding a running or paused task leaves it unchanged.

In either picker, **Enter** selects a result. **Shift+Enter** creates a task from the search query using TaskNotes’ natural-language parser, then stages it or adds an idle timer card. Include a title; a query containing only properties cannot create a task. Creation waits for parsing and happens inside the picker.

Idle cards and their order survive pane closure and restarts. **✕** on an idle Timers card removes only that local card, preserving staging and time entries. Cards follow note and folder renames and disappear when their notes are deleted. If saving fails, a Notice warns that the latest changes may not survive a restart.

### Stopwatch and countdown modes

Choose a mode on an idle card before pressing **Start**:

| Mode | Behavior |
| --- | --- |
| **Stopwatch** | Shows elapsed session time in `H:MM:SS`. |
| **Countdown** | Shows remaining time and stops the tracked entry when the duration expires. |

In this branch, enter a positive countdown duration as minutes, `mm:ss`, or `hh:mm:ss`: `70`, `70:00`, and `1:10:00` all mean 1 hour 10 minutes. Seconds must be below 60; minutes must also be below 60 when an hours component is present. This works both on task cards and in the default-duration setting. Published 0.6.0 accepts `mm:ss` and `hh:mm:ss` with minutes below 60. The initial default is **45 minutes**, configurable in settings. Mode and duration cannot be changed while running or paused.

**Pause** freezes the session; **Resume** continues from the remaining time. **Stop** returns a countdown to an editable duration containing the remaining time. After successful expiration, the original duration is available to run again. Unstarted duration edits are temporary; running and paused countdown records are saved.

Expiration works while the pane is closed, provided the plugin, Obsidian, and TaskNotes are running and available. It stops the matching regular entry and leaves the task incomplete. It cannot stop tracking while Obsidian is closed or suspended; an overdue countdown is handled when execution resumes and TaskNotes is available. Tracked time can therefore exceed the duration. Pomodoro-owned entries are protected.

### Timer controls and completion

- **Start** starts regular TaskNotes tracking. A failed start leaves the idle card available to retry.
- **Pause** closes the current TaskNotes entry and freezes the displayed session. **Resume** opens a new entry and continues that session.
- **Stop timer** stops the displayed entry. On a paused card, it clears the saved pause without another TaskNotes write.
- **Pause all**, **Resume all**, and **Stop all** act on eligible running or paused timers sequentially. They leave idle cards in place.
- **Complete** stops eligible regular timing before completing the task. If only part of the action succeeds, a Notice explains what still needs checking.

Pauses survive restarts and note moves. They clear when the note is deleted, the task is completed, or a Pomodoro starts on that task. Starting a paused stopwatch elsewhere in TaskNotes resumes its displayed session; starting a paused countdown externally clears its countdown record and tracks it as a stopwatch.

Recurring completion follows the occurrence resolved by TaskNotes, which can differ from the requested calendar date. Saved completion records protect against repeated or uncertain recurring writes. They are retained; refreshing the pane does not import external completion history.

Active Pomodoro timers are hidden and protected from bulk stop/pause actions. If ownership cannot be checked, the pane displays all timers with an explanation and disables affected write actions. Pane write controls are disabled while another pane action runs.

Several timers can run at once. New timer cards appear at the top; drag the grip or use its Up/Down keys to save a different order. The total includes the running session and sums raw entries to the second. TaskNotes rounds entries down to whole minutes, so totals can differ by up to a minute per entry. The pane also shows timers on archived tasks, which TaskNotes’ status bar hides.

## Settings

| Setting | Purpose |
| --- | --- |
| **Configure TaskNotes** | Register the Date field for staging and Boolean field for focusing. |
| **Completion status** | Use the first completed TaskNotes status or choose another. A removed selection falls back to the first; no completed statuses disables Complete. |
| **Default countdown duration** | Initial duration when selecting countdown on a card. |
| **Countdown notification** | **Off**, **In-app**, **Desktop**, or **Both**. Default: In-app. Desktop options require desktop notification support and permission. |
| **Play sound** and **Sound volume** | Enable the countdown tone and set its volume. Off notification delivery suppresses sound too. |
| **Test notification** | Preview the selected notification and sound settings. |

Desktop-only delivery has no automatic in-app fallback when desktop notifications are unavailable. Use Both if you also want an Obsidian Notice.

## Switch a vault between local and release builds

Requires Node.js 22 or later and Git. Install this plugin in the target vault first, then configure its location once:

```powershell
npm run vault:setup -- "C:\path\to\Your Vault"
```

This saves the path in Git-ignored `.vault-switch.local.json`. Setup checks the existing plugin ID and changes no vault files. It supports the standard `.obsidian` configuration folder and refuses linked or redirected vault/plugin directories.

Before switching, disable **TaskNotes Task Control** in Obsidian's Community plugins settings. Leave it disabled until the command finishes, then re-enable it. The commands check `.obsidian/community-plugins.json`; they do not control the running Obsidian process. Turn off BRAT automatic updates while using a local build.

```powershell
npm run vault:local                       # Build this checkout, including uncommitted changes
npm run vault:release -- 0.6.0              # Download this exact GitHub release
npm run vault:status                      # Identify the installed files
npm run vault:undo                        # Restore files from the previous switch
```

- Both sources replace only `main.js`, `manifest.json`, and `styles.css`. They preserve `data.json`, task notes, and other plugin files. The existing `npm run dev` and `npm run deploy` still target only the disposable dev-vault.
- Local switching runs the same TypeScript check and production bundler as `npm run build`. A failed build or invalid/incomplete download leaves the installed plugin untouched. Release downloads validate the plugin ID, exact manifest version, asset sizes, and GitHub-provided SHA-256 digests when available. `latest` is deliberately unsupported.
- Before replacement, the current plugin files and any `data.json` are backed up under Git-ignored `.vault-switch/`, separately for each vault. Backups can contain private saved state; keep this directory private. Backups are retained until you remove them yourself.
- Status compares file hashes and records the local Git commit plus whether the checkout had uncommitted changes. A matching version number alone does not identify a build. Files changed by BRAT or another tool are reported as unknown or changed. Status describes files on disk, not the code currently loaded by Obsidian.
- Undo restores the previous three plugin files, including a previously absent stylesheet. It leaves current saved data and task notes intact. Repeating undo switches back to the build it just replaced. A restored install that predates the switcher may have unknown build provenance.
- Replacement is atomic per file, not across all three files. Ordinary write failures trigger automatic restoration. An interrupted switch retains a recovery record: keep the plugin disabled and run `npm run vault:undo`. If a crashed process left `switch.lock`, first confirm no switch is running, then remove only the lock file named in the error and retry undo. Do not run other installers against the same vault during switching.

Keeping saved data does not guarantee that an older release can read a newer build's data. The backup is available for separate manual recovery; these commands never restore `data.json` automatically or reverse changes to TaskNotes task notes.

Run `npm run test:vault-switch` to exercise switching and recovery against temporary test vaults without opening Obsidian.

## Development

Develop only in the repo's `dev-vault/` folder, never in your real vault. The build scripts only ever write into `dev-vault/.obsidian/plugins/tasknotes-task-ctrl/` (and `main.js` at the repo root for `npm run build`). The vault-switch commands install into the vault you explicitly configure. Run development tests in the disposable dev vault.

1. Install Node.js 24 (used by the release workflow), then run `npm ci`.
2. `npm run seed` creates `dev-vault/` with four seed tasks in `TaskNotes/Tasks/`. Re-running it leaves existing notes alone. `npm run seed -- --reset` restores the seed notes to their tracked contents. Neither deletes anything or touches `dev-vault/.obsidian/`.
3. Open `dev-vault/` as a vault in Obsidian ("Open folder as vault"), and turn off Restricted mode when asked.
4. One-time manual installs into the dev vault:
   - TaskNotes (recorded recurrence checks use 4.18.2), from Settings → Community plugins → Browse.
   - Hot Reload 0.3.1 from https://github.com/pjeby/hot-reload/releases. It isn't in the community directory: download its `main.js` and `manifest.json` into `dev-vault/.obsidian/plugins/hot-reload/`.
5. In Settings → Community plugins, enable TaskNotes, Hot Reload and TaskNotes Task Control.
6. `npm run dev` builds in watch mode into the dev vault. Hot Reload reloads the plugin about 0.75 s after `main.js` or `styles.css` changes. A `manifest.json` change needs a manual plugin toggle off and on.
7. `npm run deploy` does a one-shot build into the dev vault.
8. `npm run check` is the definition of done: the build, `tsc -noEmit`, ESLint with eslint-plugin-obsidianmd at zero warnings, Vitest, vault-switch tests, and release-workflow tests must all pass.
9. Never commit `dev-vault/`. It is git-ignored because it holds third-party plugins and TaskNotes' `data.json`. Seed notes are tracked in `dev-vault-seed/` instead.

### Automated UAT (Windows dev only)

`scripts/uat/` starts a second Obsidian on the dev vault so Claude Code can run UAT through the browser DevTools protocol. It runs on a hidden Windows desktop with its own user-data dir under `%LOCALAPPDATA%\tasknotes-timer-pane-uat\userdata`. It never appears on screen and never takes focus, and it runs alongside your own Obsidian.

Before you start:

- Set up the main checkout's `dev-vault/` per the steps above, with TaskNotes and TaskNotes Task Control enabled once. You don't need to deploy a build first: `uat:start` builds the checkout you run it from and installs that build itself.
- Run `npm ci` in the checkout you want to test (the main checkout or a worktree) so it can build.
- Close `dev-vault` in your own Obsidian. The launcher refuses to start while your Obsidian has that vault open, because two instances on one vault would write conflicting changes.

Commands:

- `npm run uat:start` runs `npm run build` in the checkout that contains the script (the main checkout or a worktree), copies `main.js`, `manifest.json` and `styles.css` into the main checkout's `dev-vault/.obsidian/plugins/tasknotes-task-ctrl/`, and leaves `data.json` alone. Then it starts the instance, gets past the trust prompt and Restricted mode, and prints one `UAT Obsidian ready:` line with the TaskNotes version, API version, whether the pane loaded, `build=<checkout>@<commit>` (with `+dirty` when tracked files have uncommitted changes) and `mainjs=<hash>` of the installed `main.js`. If the build fails, nothing is installed or launched. Pass `-- -Vault <path> -Port <n>` to override the defaults.
- `npm run uat:start -- -SkipBuild` launches whatever build is already installed, with no build and no copy.
- `npm run uat:stop` stops only the UAT instance. Your own Obsidian is not touched.
- `npm run uat:smoke` starts and stops the instance while sampling the foreground window, and fails if the UAT instance ever had focus, if your own Obsidian processes changed, or if the installed `main.js` doesn't match the checkout's build.

The launcher only installs into a vault folder named `dev-vault`. It refuses any other `-Vault` unless you pass `-SkipBuild`, and it checks this before anything is built or copied.

To load a new build, run `npm run uat:start` again. It stops the previous instance first, so Hot Reload isn't needed. This replaces the dev vault's plugin build with the checkout's minified production build; run `npm run deploy` in the main checkout afterwards to go back to your own dev build.

The instance listens for DevTools connections on port 9333. That port is localhost-only but unauthenticated, so stop the instance when you're done. The `chrome-devtools` MCP server in `.mcp.json` connects to it; Claude Code needs one restart to load it. Like any Obsidian, the UAT instance saves its workspace layout into the vault's `.obsidian/` folder.

### Releasing

Beta releases come from a version branch named `x.y.z`; stable releases come from `master`.

Use a new, unused version for each release; the examples below use placeholders.

1. Merge feature and fix branches into the target version branch `x.y.z`.
2. For a beta, run `npm version x.y.z-beta.N --no-git-tag-version`, add `docs/releases/<tag>.md`, and run `npm run check`. Commit the version files, notes, and rebuilt `main.js`.
3. Tag that version-branch commit without a `v` prefix, then push the branch and tag together: `git push --atomic origin x.y.z refs/tags/x.y.z-beta.N`.
4. For stable publication, prepare version `x.y.z`, release notes, and the checked build on the version branch. Commit them, merge into `master`, and run `npm run check` on the resulting commit. Tag that `master` commit `x.y.z` and push `master` and the tag together.
