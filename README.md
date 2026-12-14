# Tasks Things View

A clean, Things/Todoist-style sidebar for tasks managed by the
[Tasks](https://github.com/obsidian-tasks-group/obsidian-tasks) plugin.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/window-dark.png"><img src="docs/screenshots/window-light.png" alt="Tasks Things View in the right sidebar, next to a note"></picture>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/sidebar-today-dark.png"><img src="docs/screenshots/sidebar-today-light.png" alt="The Today view" width="24%"></picture><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/sidebar-upcoming-dark.png"><img src="docs/screenshots/sidebar-upcoming-light.png" alt="The Upcoming view" width="24%"></picture><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/sidebar-anytime-dark.png"><img src="docs/screenshots/sidebar-anytime-light.png" alt="The Anytime view" width="24%"></picture><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/sidebar-logbook-dark.png"><img src="docs/screenshots/sidebar-logbook-light.png" alt="The Logbook view" width="24%"></picture>

<sub>Screenshots from a demo vault of made-up tasks (Primary theme, Maple Mono). Retake them with <code>scripts/screenshots/take.sh</code>.</sub>

- Switchable views (Today, Upcoming, Anytime, Logbook by default), each defined by a normal Tasks query.
- Default views: **Today** (scheduled or due by today), **Upcoming** (everything with a due date, grouped by due date), **Anytime** (no start or due date) and **Logbook** (your 100 most recently completed tasks, newest first; cancelled tasks left out).
- Settings in tabs: General, Views, and on a Mac, Reminders and Calendar.
- Date groups (Overdue, Today, Tomorrow, weekdays, months), or group by note, heading, priority or tag.
- Click the circle to complete (click again within the delay to undo). Recurring tasks, done dates and custom statuses all go through Tasks itself.
- Click a task to open its note at that line (Ctrl/Cmd-click for a new tab). Double-click or right-click → **Edit task…** opens Tasks' own edit dialog.
- Right-click a task to set any status from your Tasks settings (Todo, In Progress, Cancelled, custom ones); choose which ones appear in this plugin's settings. When Tasks' own toggle reaches that status it is used, so completing a recurring task creates the next one; other changes follow Tasks' rules for done and cancelled dates.
- **+** opens Tasks' create dialog and adds the task to your inbox note or today's daily note (pick the default in settings; right-click **+** to use the other one once). The daily note's name, folder and template come from Periodic Notes or the core Daily notes plugin, and a missing note is created from that template. Commands: **New task**, **New task in inbox note**, **New task in today's daily note**.

- **Apple Reminders** (macOS only, optional): your reminders appear in the same views, labelled with their list (for example *Reminders · Chores*). Complete them with the circle; click one to edit its title, notes, list, due date and time, or priority; right-click to open it in Reminders, delete it, or **move it to your notes**: it becomes a task in your inbox or daily note (wherever new tasks go), keeping its priority, due date and repeat rule, with its time and notes on indented lines, and the reminder is then marked completed or deleted (a setting; repeating reminders are always deleted, since the repeat moves with the task). **+** can add a reminder too. Changes made on your iPhone or in the Reminders app show up within a second or two. On iOS, Windows and Linux reminders are simply left out.

- **Calendar events** (macOS only, optional, read-only): like Things, Today starts with a box of today's events and each of Upcoming's next 7 days starts with that day's events: time, title and calendar colour, plus location and a **Join** link for Zoom, Meet, Teams, Webex and FaceTime meetings. Click an event to open it in Calendar. Events come from every calendar the Calendar app shows (iCloud, Google, Exchange…); pick which ones in settings. Holiday calendars and declined or cancelled events are hidden by default.

Requires **Tasks 8.7.0+** (for its `queryTasks` API) and Obsidian 1.13.1+.

## Apple Reminders and Calendar

Obsidian isn't allowed to read Reminders or Calendar itself, so a small helper app does it: **Tasks Things View Helper**.
Turn on **Show Apple Reminders** and/or **Show calendar events** in the plugin settings and click **Download and install**. The plugin downloads the
helper from the GitHub release for its version, checks that it is signed with this project's certificate, and puts it in
`~/Library/Application Support/TasksThingsView/`. macOS asks once whether it may access your reminders, and once for your
calendars (only if you turn calendar events on). Calendar events are only ever read; the helper sees exactly the
calendars the Calendar app shows, as current as the Calendar app's own sync.

- It uses only Apple's public Reminders framework (EventKit). Reminders stays the only copy of your reminders: nothing
  is written into your vault, so there is nothing to sync or merge.
- It starts with Obsidian and quits about 15 seconds after the last Obsidian window closes. While it runs, its menu bar
  icon shows its status and **Show Reminders…** lists everything it can see.
- Which reminders each view shows: Today = due by today, Upcoming = with a due date, Anytime = without a due date,
  Logbook = completed in the last 90 days. Change this per view, and hide whole lists, in settings.
- Repeating reminders behave as in the Reminders app: completing one moves it to its next date. The repeat rule itself
  is changed in the Reminders app.
- To remove it: turn the setting off, then delete the `TasksThingsView` folder above and, if you like, the helper's
  entry under System Settings → Privacy & Security → Reminders.

## Install with BRAT

1. Install and enable [BRAT](https://github.com/TfTHacker/obsidian42-brat).
2. Run **BRAT: Add a beta plugin for testing** and enter `Tigertenzin/obsidian-tasks-things-view`.
3. Enable **Tasks Things View** in Settings → Community plugins, then click the check-circle icon in the ribbon.

## Releasing

Bump `version` in `manifest.json`, `package.json` and `versions.json`, commit, then push an annotated tag
with the same version (no `v`), e.g. `git tag -a 0.1.1 -m "What changed" && git push --follow-tags`.
The GitHub Action builds, tests and attaches `main.js`, `manifest.json` and `styles.css` to the release. A macOS job
also builds the Reminders helper (`helper/build.sh`), signs it with the self-signed certificate stored in the repository
secrets `HELPER_CERT_P12` and `HELPER_CERT_PASSWORD`, and attaches `TasksThingsViewHelper.zip`. The certificate's SHA-1
must equal `HELPER_CERT_SHA1` in `src/remindersClient.ts`; macOS ties the Reminders permission to that certificate, so
keep using the same one or everyone is asked again.

## Development

```bash
npm install
npm run dev              # rebuilds main.js on save
npm test                 # unit tests
npm run build            # type-check + production build
npm run install-plugin   # copy into ./test-vault (or: npm run install-plugin -- /path/to/vault)
helper/build.sh          # macOS only: builds helper/build/Tasks Things View Helper.app (ad-hoc signed)
```

For local helper testing, copy the built app into `~/Library/Application Support/TasksThingsView/`; the plugin starts it
from there. An ad-hoc signed build needs Reminders access granted again after each rebuild.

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
| The Reminders helper (`src/remindersClient.ts` ↔ `helper/`), EventKit | Ours, plus Apple's public API | Views show a one-line notice and keep showing your tasks; the helper is restarted up to three times |

Task objects from Tasks are copied into our own `TaskItem` shape in one function (`normalizeTask`), so a
change to Tasks' task objects is fixed in one place. Writes to notes go through `vault.process` and only
replace a line that still matches what Tasks read; otherwise the change is refused with a notice.

After updating Tasks or Obsidian, check the Tasks changelog for API changes, run `npm test`, run
`scripts/check-default-queries.sh` (parses the default views' queries with Tasks' real query parser), and
try the test vault.
