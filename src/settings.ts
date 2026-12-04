import { App, PluginSettingTab, Setting, setIcon } from 'obsidian';
import type ThingsViewPlugin from './main';
import { GROUP_BY_LABELS, type GroupBy } from './grouping';
import { DEFAULT_VIEWS, reminderFilterFor, type ViewConfig } from './defaults';
import { REMINDER_FILTER_LABELS, type ReminderFilter } from './reminders';
import { RemindersClient } from './remindersClient';
import { isCalendarShown, type TimeFormat } from './calendar';
export { DEFAULT_VIEWS, reminderFilterFor, upgradeDefaultQueries, type ViewConfig } from './defaults';

/** Where "New task" puts tasks. */
export type AddTarget = 'inbox' | 'daily' | 'reminders';

export interface ThingsViewSettings {
    views: ViewConfig[];
    activeViewId: string;
    /** Default destination for "New task" and the + button. */
    addTarget: AddTarget;
    /** Optional heading in the daily note to add tasks under. */
    dailyHeading: string;
    /** Note where "New task" adds tasks. */
    inboxPath: string;
    /** Optional heading in the inbox note to add tasks under. */
    inboxHeading: string;
    /** Hide Tasks' global filter tag (e.g. #task) from rows. */
    hideGlobalFilter: boolean;
    /** Extra tags to hide from rows, comma-separated. */
    hiddenTags: string;
    showNoteName: boolean;
    /** Status symbols left out of the right-click menu. */
    hiddenStatuses: string[];
    /** How long a checked task lingers before it is written and leaves the list. */
    completeDelayMs: number;
    /** Show Apple Reminders (macOS desktop only, through the helper app). */
    remindersEnabled: boolean;
    /** Reminders list ids left out of every view. */
    remindersHiddenLists: string[];
    /** List for new reminders ('' = the Reminders app's default list). */
    remindersDefaultList: string;
    /** What "Move to note" does with the reminder once the task is written. */
    remindersMoveAction: ReminderMoveAction;
    /** Show calendar events (macOS desktop only, through the helper app; read-only). */
    calendarEnabled: boolean;
    calendarInToday: boolean;
    calendarInUpcoming: boolean;
    calendarShowLocation: boolean;
    calendarShowLinks: boolean;
    calendarShowDeclined: boolean;
    calendarTimeFormat: TimeFormat;
    /** Calendar id → shown, where it differs from the default (holidays hidden, others shown). */
    calendarOverrides: Record<string, boolean>;
}

/** After a reminder is moved into a note: complete it (dated today) or delete it. */
export type ReminderMoveAction = 'complete' | 'delete';

export const DEFAULT_SETTINGS: ThingsViewSettings = {
    views: DEFAULT_VIEWS,
    activeViewId: 'today',
    addTarget: 'inbox',
    dailyHeading: '',
    inboxPath: 'Inbox.md',
    inboxHeading: '',
    hideGlobalFilter: true,
    hiddenTags: '',
    showNoteName: true,
    hiddenStatuses: [],
    completeDelayMs: 700,
    remindersEnabled: false,
    remindersHiddenLists: [],
    remindersDefaultList: '',
    remindersMoveAction: 'complete',
    calendarEnabled: false,
    calendarInToday: true,
    calendarInUpcoming: true,
    calendarShowLocation: false,
    calendarShowLinks: true,
    calendarShowDeclined: false,
    calendarTimeFormat: '12h',
    calendarOverrides: {},
};

const STATUS_TYPE_LABELS: Record<string, string> = {
    TODO: 'To do',
    DONE: 'Done',
    IN_PROGRESS: 'In progress',
    CANCELLED: 'Cancelled',
    ON_HOLD: 'On hold',
    NON_TASK: 'Not a task',
};

type SettingsTab = 'general' | 'views' | 'reminders' | 'calendar';

export function newViewId(): string {
    return `view-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export class ThingsViewSettingTab extends PluginSettingTab {
    private expanded = new Set<string>();
    /** The open settings tab (kept while Obsidian runs). */
    private tab: SettingsTab = 'general';
    private remindersEl: HTMLElement | null = null;
    private unsubscribe: (() => void) | null = null;

    constructor(
        app: App,
        private readonly plugin: ThingsViewPlugin,
    ) {
        super(app, plugin);
    }

    display(): void {
        // Re-read Tasks' statuses in case they changed, then redraw once.
        void this.plugin.reloadTasksSettings().then((changed) => {
            if (changed) this.render();
        });
        this.unsubscribe?.();
        this.unsubscribe = this.plugin.reminders.subscribe(() => this.renderReminders());
        this.render();
    }

    hide(): void {
        this.unsubscribe?.();
        this.unsubscribe = null;
    }

    private render(): void {
        const { containerEl } = this;
        containerEl.empty();
        const s = this.plugin.settings;

        const status = this.plugin.tasks.check();
        if (!status.ok) {
            containerEl.createDiv({ cls: 'ttv-settings-warning', text: status.reason });
        }

        const tabs = this.tabs();
        if (!tabs.some((t) => t.id === this.tab)) this.tab = 'general';
        const bar = containerEl.createDiv({ cls: 'ttv-settings-tabs' });
        for (const tab of tabs) {
            const btn = bar.createEl('button', { cls: 'ttv-settings-tab', text: tab.name });
            if (tab.id === this.tab) btn.addClass('is-active');
            btn.addEventListener('click', () => {
                if (this.tab === tab.id) return;
                this.tab = tab.id;
                this.render();
            });
        }
        const body = containerEl.createDiv({ cls: 'ttv-settings-body' });
        this.remindersEl = null;
        if (this.tab === 'views') this.renderViews(body);
        else if (this.tab === 'reminders' || this.tab === 'calendar') {
            this.remindersEl = body;
            this.renderReminders();
        } else this.renderGeneral(body);
    }

    private tabs(): { id: SettingsTab; name: string }[] {
        const tabs: { id: SettingsTab; name: string }[] = [
            { id: 'general', name: 'General' },
            { id: 'views', name: 'Views' },
        ];
        if (RemindersClient.supported) tabs.push({ id: 'reminders', name: 'Reminders' }, { id: 'calendar', name: 'Calendar' });
        return tabs;
    }

    private renderGeneral(containerEl: HTMLElement): void {
        const s = this.plugin.settings;
        new Setting(containerEl).setName('Adding tasks').setHeading();

        new Setting(containerEl)
            .setName('New tasks go to')
            .setDesc('Where the + button and "New task" put tasks. Right-click + to pick another one for a single task.')
            .addDropdown((d) => {
                d.addOption('inbox', 'Inbox note').addOption('daily', "Today's daily note");
                if (RemindersClient.supported && s.remindersEnabled) d.addOption('reminders', 'Apple Reminders');
                d.setValue(s.addTarget).onChange(async (v) => {
                    s.addTarget = v === 'daily' || v === 'reminders' ? v : 'inbox';
                    await this.plugin.saveSettings(false);
                });
            });

        new Setting(containerEl)
            .setName('Inbox note')
            .setDesc('Where "New task" puts tasks. Created if it does not exist.')
            .addText((t) =>
                t
                    .setPlaceholder('Inbox.md')
                    .setValue(s.inboxPath)
                    .onChange(async (v) => {
                        s.inboxPath = v.trim() || DEFAULT_SETTINGS.inboxPath;
                        await this.plugin.saveSettings(false);
                    }),
            );

        new Setting(containerEl)
            .setName('Inbox heading')
            .setDesc('Optional. New tasks go under this heading in the inbox note.')
            .addText((t) =>
                t
                    .setPlaceholder('Tasks')
                    .setValue(s.inboxHeading)
                    .onChange(async (v) => {
                        s.inboxHeading = v;
                        await this.plugin.saveSettings(false);
                    }),
            );

        new Setting(containerEl)
            .setName('Daily note heading')
            .setDesc(
                'Optional. New tasks go under this heading in today\'s daily note. The note\'s name, folder and template come from Periodic Notes or the core Daily notes plugin; a missing note is created from that template.',
            )
            .addText((t) =>
                t
                    .setPlaceholder('Tasks')
                    .setValue(s.dailyHeading)
                    .onChange(async (v) => {
                        s.dailyHeading = v;
                        await this.plugin.saveSettings(false);
                    }),
            );

        new Setting(containerEl).setName('Appearance').setHeading();

        new Setting(containerEl)
            .setName('Hide the Tasks global filter')
            .setDesc('Hide the global filter tag (for example #task) from task rows.')
            .addToggle((t) =>
                t.setValue(s.hideGlobalFilter).onChange(async (v) => {
                    s.hideGlobalFilter = v;
                    await this.plugin.saveSettings();
                }),
            );

        new Setting(containerEl)
            .setName('Hidden tags')
            .setDesc('Other tags to hide from rows, comma-separated.')
            .addText((t) =>
                t
                    .setPlaceholder('#someday, #waiting')
                    .setValue(s.hiddenTags)
                    .onChange(async (v) => {
                        s.hiddenTags = v;
                        await this.plugin.saveSettings();
                    }),
            );

        new Setting(containerEl)
            .setName('Show note name')
            .setDesc('Show which note a task lives in, under its title.')
            .addToggle((t) =>
                t.setValue(s.showNoteName).onChange(async (v) => {
                    s.showNoteName = v;
                    await this.plugin.saveSettings();
                }),
            );

        new Setting(containerEl)
            .setName('Completion delay')
            .setDesc('Milliseconds a checked task stays visible (and can be unchecked) before it is saved.')
            .addSlider((sl) =>
                sl
                    .setLimits(0, 2000, 100)
                    .setValue(s.completeDelayMs)
                    .setDynamicTooltip()
                    .onChange(async (v) => {
                        s.completeDelayMs = v;
                        await this.plugin.saveSettings(false);
                    }),
            );

        new Setting(containerEl)
            .setName('Right-click menu')
            .setDesc('Statuses come from your Tasks settings. Choose which ones the menu offers.')
            .setHeading();
        for (const status of this.plugin.tasksSettings.statuses) {
            new Setting(containerEl)
                .setName(`${status.name}  [${status.symbol}]`)
                .setDesc(STATUS_TYPE_LABELS[status.type] ?? status.type)
                .addToggle((t) =>
                    t.setValue(!s.hiddenStatuses.includes(status.symbol)).onChange(async (show) => {
                        s.hiddenStatuses = s.hiddenStatuses.filter((x) => x !== status.symbol);
                        if (!show) s.hiddenStatuses.push(status.symbol);
                        await this.plugin.saveSettings(false);
                    }),
                );
        }

    }

    private renderViews(containerEl: HTMLElement): void {
        const s = this.plugin.settings;
        new Setting(containerEl)
            .setName('Views')
            .setDesc('Each view is a Tasks query, written exactly like a ```tasks block.')
            .setHeading()
            .addButton((b) =>
                b
                    .setButtonText('Add view')
                    .setCta()
                    .onClick(async () => {
                        const view: ViewConfig = {
                            id: newViewId(),
                            name: 'New view',
                            icon: 'list',
                            query: 'not done\nsort by due',
                            groupBy: 'none',
                        };
                        s.views.push(view);
                        this.expanded.add(view.id);
                        await this.plugin.saveSettings();
                        this.render();
                    }),
            )
            .addExtraButton((b) =>
                b
                    .setIcon('rotate-ccw')
                    .setTooltip('Restore default views')
                    .onClick(async () => {
                        if (!confirm('Replace all views with the defaults?')) return;
                        s.views = structuredClone(DEFAULT_VIEWS);
                        s.activeViewId = s.views[0].id;
                        await this.plugin.saveSettings();
                        this.render();
                    }),
            );

        s.views.forEach((view, index) => this.renderView(containerEl, view, index));
    }

    private renderView(containerEl: HTMLElement, view: ViewConfig, index: number): void {
        const s = this.plugin.settings;
        const box = containerEl.createDiv({ cls: 'ttv-settings-view' });
        const open = this.expanded.has(view.id);

        const head = new Setting(box).setName(view.name || '(unnamed)');
        const iconEl = createSpan({ cls: 'ttv-settings-view-icon' });
        setIcon(iconEl, view.icon || 'list');
        head.nameEl.prepend(iconEl);
        head.addExtraButton((b) =>
            b
                .setIcon('arrow-up')
                .setTooltip('Move up')
                .setDisabled(index === 0)
                .onClick(async () => {
                    [s.views[index - 1], s.views[index]] = [s.views[index], s.views[index - 1]];
                    await this.plugin.saveSettings();
                    this.render();
                }),
        )
            .addExtraButton((b) =>
                b
                    .setIcon('arrow-down')
                    .setTooltip('Move down')
                    .setDisabled(index === s.views.length - 1)
                    .onClick(async () => {
                        [s.views[index + 1], s.views[index]] = [s.views[index], s.views[index + 1]];
                        await this.plugin.saveSettings();
                        this.render();
                    }),
            )
            .addExtraButton((b) =>
                b
                    .setIcon('trash-2')
                    .setTooltip('Delete view')
                    .setDisabled(s.views.length <= 1)
                    .onClick(async () => {
                        if (!confirm(`Delete the view "${view.name}"?`)) return;
                        s.views.splice(index, 1);
                        if (s.activeViewId === view.id) s.activeViewId = s.views[0].id;
                        await this.plugin.saveSettings();
                        this.render();
                    }),
            )
            .addExtraButton((b) =>
                b
                    .setIcon(open ? 'chevron-up' : 'chevron-down')
                    .setTooltip(open ? 'Collapse' : 'Edit')
                    .onClick(() => {
                        if (open) this.expanded.delete(view.id);
                        else this.expanded.add(view.id);
                        this.render();
                    }),
            );

        if (!open) return;

        new Setting(box).setName('Name').addText((t) =>
            t.setValue(view.name).onChange(async (v) => {
                view.name = v;
                await this.plugin.saveSettings();
            }),
        );

        new Setting(box)
            .setName('Icon')
            .setDesc('Any Lucide icon name, e.g. star, inbox, calendar-days, briefcase, home.')
            .addText((t) =>
                t.setValue(view.icon).onChange(async (v) => {
                    view.icon = v.trim();
                    setIcon(iconEl, view.icon || 'list');
                    await this.plugin.saveSettings();
                }),
            );

        new Setting(box).setName('Group by').addDropdown((d) => {
            for (const [value, label] of Object.entries(GROUP_BY_LABELS)) d.addOption(value, label);
            d.setValue(view.groupBy).onChange(async (v) => {
                view.groupBy = v as GroupBy;
                await this.plugin.saveSettings();
            });
        });

        if (RemindersClient.supported && s.remindersEnabled) {
            new Setting(box)
                .setName('Apple Reminders')
                .setDesc('Which reminders this view shows besides its tasks.')
                .addDropdown((d) => {
                    for (const [value, label] of Object.entries(REMINDER_FILTER_LABELS)) d.addOption(value, label);
                    d.setValue(reminderFilterFor(view)).onChange(async (v) => {
                        view.reminders = v as ReminderFilter;
                        await this.plugin.saveSettings();
                    });
                });
        }

        const querySetting = new Setting(box)
            .setName('Tasks query')
            .setDesc('Filters, sorting and limits, one per line. Grouping is set above, so "group by" lines are not needed.');
        querySetting.settingEl.addClass('ttv-settings-query');
        const errorEl = box.createDiv({ cls: 'ttv-settings-query-error' });
        const validate = (q: string) => {
            const r = this.plugin.tasks.query(q);
            errorEl.setText(r.ok ? `✓ ${r.tasks.length} matching task${r.tasks.length === 1 ? '' : 's'}` : r.error);
            errorEl.toggleClass('is-error', !r.ok);
        };
        querySetting.addTextArea((t) => {
            t.inputEl.rows = 6;
            t.inputEl.spellcheck = false;
            t.setValue(view.query).onChange(async (v) => {
                view.query = v;
                validate(v);
                await this.plugin.saveSettings();
            });
        });
        validate(view.query);
    }

    /** The Reminders and Calendar section; redrawn on its own when the helper's status changes. */
    private renderReminders(): void {
        const el = this.remindersEl;
        if (!el) return;
        el.empty();
        const s = this.plugin.settings;
        const client = this.plugin.reminders;
        const changed = async () => {
            await this.plugin.saveSettings();
            this.plugin.syncHelper();
            this.render();
        };

        const onReminders = this.tab === 'reminders';
        el.createDiv({
            cls: 'ttv-settings-intro',
            text: onReminders
                ? 'Shows your Apple Reminders alongside your tasks, on this Mac only. A small helper app reads and saves them while Obsidian is open.'
                : 'Shows events from the calendars in the Calendar app, on this Mac only. A small helper app reads them (never changes them) while Obsidian is open.',
        });
        if (onReminders) {
            new Setting(el)
                .setName('Show Apple Reminders')
                .setDesc('Today, Upcoming, Anytime and Logbook include matching reminders. Choose per view under Views.')
                .addToggle((t) =>
                    t.setValue(s.remindersEnabled).onChange(async (v) => {
                        s.remindersEnabled = v;
                        if (!v && s.addTarget === 'reminders') s.addTarget = 'inbox';
                        await changed();
                    }),
                );
        } else {
            new Setting(el)
                .setName('Show calendar events')
                .setDesc(
                    'Events from every calendar the Calendar app shows (iCloud, Google, Exchange…), read-only: a box at the top of Today, and each of the next 7 days in Upcoming. Click an event to open it in Calendar.',
                )
                .addToggle((t) =>
                    t.setValue(s.calendarEnabled).onChange(async (v) => {
                        s.calendarEnabled = v;
                        await changed();
                    }),
                );
        }
        if (!(onReminders ? s.remindersEnabled : s.calendarEnabled)) return;

        const status = client.status;
        const row = new Setting(el).setName('Helper app');
        const run = (target: Setting, label: string, action: () => Promise<unknown> | void, cta = false) =>
            target.addButton((b) => {
                b.setButtonText(label).onClick(async () => {
                    b.setDisabled(true);
                    try {
                        await action();
                    } catch {
                        // The status line shows what went wrong.
                    } finally {
                        b.setDisabled(false);
                    }
                });
                if (cta) b.setCta();
            });

        switch (status.state) {
            case 'not-installed':
                row.setDesc("Not installed. It is downloaded from this plugin's GitHub release and checked before it is installed.");
                run(row, 'Download and install', () => client.install(), true);
                break;
            case 'installing':
                row.setDesc('Installing…');
                break;
            case 'starting':
                row.setDesc('Starting…');
                break;
            case 'stopped':
                row.setDesc('Stopped from its menu bar icon.');
                run(row, 'Start', () => client.start(), true);
                break;
            case 'error':
                row.setDesc(status.message ?? 'Something went wrong.');
                run(row, 'Try again', () => {
                    client.stop();
                    this.plugin.syncHelper();
                });
                if (client.isInstalled()) run(row, 'Reinstall', () => client.install());
                break;
            case 'connected':
                row.setDesc(`Running (version ${status.version}).`);
                run(row, 'Show helper window', () => client.showHelperWindow());
                if (client.updateAvailable) run(row, 'Update helper', () => client.install(), s.calendarEnabled && !client.supportsCalendar);
                break;
            default:
                row.setDesc('Off.');
                run(row, 'Start', () => this.plugin.syncHelper());
        }
        if (status.state !== 'connected') return;

        if (onReminders) this.renderReminderOptions(el, run);
        else this.renderCalendarOptions(el, run);
    }

    private renderReminderOptions(el: HTMLElement, run: (target: Setting, label: string, action: () => Promise<unknown> | void, cta?: boolean) => void): void {
        const s = this.plugin.settings;
        const client = this.plugin.reminders;
        const status = client.status;
        const access = new Setting(el).setName('Access');
        if (status.access === 'granted') {
            const open = client.reminders.filter((r) => !r.completed).length;
            access.setDesc(`Allowed. ${open} open reminder${open === 1 ? '' : 's'} in ${client.lists.length} list${client.lists.length === 1 ? '' : 's'}.`);
        } else if (status.access === 'notDetermined') {
            access.setDesc(
                'Waiting for Reminders access. Click Allow access, then allow it in the macOS dialog. If no dialog shows, turn on "Tasks Things View Helper" in Privacy Settings → Reminders; this updates by itself within a few seconds.',
            );
            run(access, 'Allow access', () => client.requestAccess(), true);
            run(access, 'Open Privacy Settings', () => client.openPrivacySettings('reminders'));
        } else {
            access.setDesc('Reminders access is turned off for the helper. Turn on "Tasks Things View Helper" under Privacy & Security → Reminders.');
            run(access, 'Open Privacy Settings', () => client.openPrivacySettings(), true);
        }

        if (!client.ready || !client.lists.length) return;

        new Setting(el)
            .setName('List for new reminders')
            .addDropdown((d) => {
                d.addOption('', 'Reminders default');
                for (const list of client.lists) if (list.writable) d.addOption(list.id, list.title);
                d.setValue(client.lists.some((l) => l.id === s.remindersDefaultList) ? s.remindersDefaultList : '').onChange(async (v) => {
                    s.remindersDefaultList = v;
                    await this.plugin.saveSettings(false);
                });
            });

        new Setting(el)
            .setName('After moving a reminder to a note')
            .setDesc(
                'Right-click a reminder → Move to… adds it as a task where new tasks go, then does this to the reminder. A repeating reminder is always deleted, because its repeat moves with the task.',
            )
            .addDropdown((d) =>
                d
                    .addOption('complete', 'Mark it completed')
                    .addOption('delete', 'Delete it')
                    .setValue(s.remindersMoveAction)
                    .onChange(async (v) => {
                        s.remindersMoveAction = v === 'delete' ? 'delete' : 'complete';
                        await this.plugin.saveSettings(false);
                    }),
            );

        new Setting(el).setName('Lists to show').setDesc('Turn a list off to leave its reminders out of every view.');
        for (const list of client.lists) {
            const setting = new Setting(el).setName(list.title).addToggle((t) =>
                t.setValue(!s.remindersHiddenLists.includes(list.id)).onChange(async (show) => {
                    s.remindersHiddenLists = s.remindersHiddenLists.filter((id) => id !== list.id);
                    if (!show) s.remindersHiddenLists.push(list.id);
                    await this.plugin.saveSettings();
                }),
            );
            setting.settingEl.addClass('ttv-settings-list');
            const dot = createSpan({ cls: 'ttv-list-dot' });
            if (list.color) dot.style.setProperty('--ttv-list-color', list.color);
            setting.nameEl.prepend(dot);
            if (list.source) setting.setDesc(list.source);
        }
    }

    private renderCalendarOptions(el: HTMLElement, run: (target: Setting, label: string, action: () => Promise<unknown> | void, cta?: boolean) => void): void {
        const s = this.plugin.settings;
        const client = this.plugin.reminders;
        const status = client.status;
        const access = new Setting(el).setName('Access');
        if (!client.supportsCalendar) {
            access.setDesc('The installed helper is too old to read calendars. Update it to version ' + this.plugin.manifest.version + '.');
            run(access, 'Update helper', () => client.install(), true);
            return;
        }
        if (status.calendarAccess === 'granted') {
            access.setDesc(
                status.calendarError
                    ? `Allowed, but reading events failed: ${status.calendarError}`
                    : `Allowed. ${client.calendars.length} calendar${client.calendars.length === 1 ? '' : 's'}, the same ones the Calendar app shows.`,
            );
        } else if (status.calendarAccess === 'notDetermined') {
            access.setDesc(
                'Waiting for Calendar access. Click Allow access, then Allow Full Access in the macOS dialog (it may ask twice). If no dialog shows, turn on "Tasks Things View Helper" in Privacy Settings → Calendars; this updates by itself within a few seconds.',
            );
            run(access, 'Allow access', () => client.requestCalendarAccess(), true);
            run(access, 'Open Privacy Settings', () => client.openPrivacySettings('calendars'));
            return;
        } else {
            access.setDesc('Calendar access is turned off for the helper. Turn on "Tasks Things View Helper" under Privacy & Security → Calendars.');
            run(access, 'Open Privacy Settings', () => client.openPrivacySettings('calendars'), true);
            return;
        }

        const toggle = (name: string, desc: string, key: 'calendarInToday' | 'calendarInUpcoming' | 'calendarShowLocation' | 'calendarShowLinks' | 'calendarShowDeclined') =>
            new Setting(el)
                .setName(name)
                .setDesc(desc)
                .addToggle((t) =>
                    t.setValue(s[key]).onChange(async (v) => {
                        s[key] = v;
                        await this.plugin.saveSettings();
                    }),
                );
        toggle('In Today', 'A box with today\'s events above the tasks.', 'calendarInToday');
        toggle('In Upcoming', "Each of the next 7 days starts with that day's events.", 'calendarInUpcoming');
        new Setting(el)
            .setName('Time format')
            .addDropdown((d) =>
                d
                    .addOption('12h', '12-hour (7:00 AM)')
                    .addOption('24h', '24-hour (07:00)')
                    .setValue(s.calendarTimeFormat)
                    .onChange(async (v) => {
                        s.calendarTimeFormat = v === '24h' ? '24h' : '12h';
                        await this.plugin.saveSettings();
                    }),
            );
        toggle('Location', "Show an event's location after its title.", 'calendarShowLocation');
        toggle('Meeting links', 'Show a video icon that joins Zoom, Google Meet, Teams, Webex and FaceTime meetings.', 'calendarShowLinks');
        toggle('Declined and cancelled events', 'Show events you declined or that were cancelled (struck through).', 'calendarShowDeclined');

        new Setting(el).setName('Calendars to show').setDesc('Holiday calendars start out hidden.');
        let source: string | null = null;
        for (const cal of client.calendars) {
            if (cal.source !== source) {
                source = cal.source;
                el.createDiv({ cls: 'ttv-settings-source', text: source || 'Other' });
            }
            const setting = new Setting(el).setName(cal.title).addToggle((t) =>
                t.setValue(isCalendarShown(cal, s.calendarOverrides)).onChange(async (show) => {
                    // Store only differences from the default, so new calendars follow it.
                    if (show === !cal.isHoliday) delete s.calendarOverrides[cal.id];
                    else s.calendarOverrides[cal.id] = show;
                    await this.plugin.saveSettings();
                }),
            );
            setting.settingEl.addClass('ttv-settings-list');
            const dot = createSpan({ cls: 'ttv-list-dot' });
            if (cal.color) dot.style.setProperty('--ttv-list-color', cal.color);
            setting.nameEl.prepend(dot);
        }
    }
}
