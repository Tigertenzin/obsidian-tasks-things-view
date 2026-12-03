# Tasks Things View

A clean, Things/Todoist-style sidebar for tasks managed by the
[Tasks](https://github.com/obsidian-tasks-group/obsidian-tasks) plugin.

- Switchable views (Today, Upcoming, Anytime, Logbook by default), each defined by a normal Tasks query.
- Default views: **Today** (scheduled or due by today), **Upcoming** (everything with a due date, grouped by due date), **Anytime** (no start or due date) and **Logbook** (your 100 most recently completed tasks, newest first; cancelled tasks left out).
- Date groups (Overdue, Today, Tomorrow, weekdays, months), or group by note, heading, priority or tag.
- Click the circle to complete (click again within the delay to undo). Recurring tasks, done dates and custom statuses all go through Tasks itself.
- Click a task to open its note at that line (Ctrl/Cmd-click for a new tab). Double-click or right-click → **Edit task…** opens Tasks' own edit dialog.
- Right-click a task to set any status from your Tasks settings (Todo, In Progress, Cancelled, custom ones); choose which ones appear in this plugin's settings. When Tasks' own toggle reaches that status it is used, so completing a recurring task creates the next one; other changes follow Tasks' rules for done and cancelled dates.
- **+** opens Tasks' create dialog and adds the task to your inbox note or today's daily note (pick the default in settings; right-click **+** to use the other one once). The daily note's name, folder and template come from Periodic Notes or the core Daily notes plugin, and a missing note is created from that template. Commands: **New task**, **New task in inbox note**, **New task in today's daily note**.

Requires **Tasks 8.7.0+** (for its `queryTasks` API) and Obsidian 1.13.1+.

## Install with BRAT

1. Install and enable [BRAT](https://github.com/TfTHacker/obsidian42-brat).
2. Run **BRAT: Add a beta plugin for testing** and enter `Tigertenzin/obsidian-tasks-things-view`.
3. Enable **Tasks Things View** in Settings → Community plugins, then click the check-circle icon in the ribbon.

## Releasing

Bump `version` in `manifest.json`, `package.json` and `versions.json`, commit, then push an annotated tag
with the same version (no `v`), e.g. `git tag -a 0.1.1 -m "What changed" && git push --follow-tags`.
The GitHub Action builds, tests and attaches `main.js`, `manifest.json` and `styles.css` to the release.

## Development

```bash
npm install
npm run dev              # rebuilds main.js on save
npm test                 # unit tests
npm run build            # type-check + production build
npm run install-plugin   # copy into ./test-vault (or: npm run install-plugin -- /path/to/vault)
```

`test-vault/` is a throwaway vault with sample tasks and a copy of Tasks. Open it in Obsidian with
"Open folder as vault", enable community plugins, and reload after each install.

## Staying compatible with Tasks and Obsidian updates

All contact with Tasks lives in [`src/tasksAdapter.ts`](src/tasksAdapter.ts):

| Dependency | Kind | If it breaks |
|---|---|---|
| `apiV1.queryTasks`, `executeToggleTaskDoneCommand`, `editTaskLineModal`, `createTaskLineModal` | Public Tasks API | Sidebar shows a clear message instead of crashing |
| `obsidian-tasks-plugin:cache-update` event | Internal to Tasks | Falls back to Obsidian's file-change events (refresh is ~1s slower) |
| Periodic Notes' `settings.daily`, core Daily notes' `instance.options` (in `src/dailyNote.ts`) | Internal to those plugins | Falls back to `.obsidian/daily-notes.json`, then to `YYYY-MM-DD` in the vault root |
| Tasks' saved settings (global filter, statuses, task format, done/cancelled date options) | Internal to Tasks | Defaults are used: the global-filter tag shows as a chip, and the status menu offers Todo, Done, In Progress and Cancelled |

Task objects from Tasks are copied into our own `TaskItem` shape in one function (`normalizeTask`), so a
change to Tasks' task objects is fixed in one place. Writes to notes go through `vault.process` and only
replace a line that still matches what Tasks read; otherwise the change is refused with a notice.

After updating Tasks or Obsidian, check the Tasks changelog for API changes, run `npm test`, run
`scripts/check-default-queries.sh` (parses the default views' queries with Tasks' real query parser), and
try the test vault.
