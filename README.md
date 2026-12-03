# Tasks Things View

A clean, Things/Todoist-style sidebar for tasks managed by the
[Tasks](https://github.com/obsidian-tasks-group/obsidian-tasks) plugin.

- Switchable views (Today, Upcoming, Anytime, Logbook by default), each defined by a normal Tasks query.
- Things-style date groups (Overdue, Today, Tomorrow, weekdays, months), or group by note, heading, priority or tag.
- Click the circle to complete (click again within the delay to undo). Recurring tasks, done dates and custom statuses all go through Tasks itself.
- Click a task to open its note at that line (Ctrl/Cmd-click for a new tab). Double-click or right-click → **Edit task…** opens Tasks' own edit dialog.
- **+** opens Tasks' create dialog and adds the task to your inbox note.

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
| Tasks' saved `globalFilter` setting | Internal to Tasks | The global-filter tag just shows up as a chip |

Task objects from Tasks are copied into our own `TaskItem` shape in one function (`normalizeTask`), so a
change to Tasks' task objects is fixed in one place. Writes to notes go through `vault.process` and only
replace a line that still matches what Tasks read; otherwise the change is refused with a notice.

After updating Tasks or Obsidian, check the Tasks changelog for API changes, then run `npm test` and try
the test vault.
