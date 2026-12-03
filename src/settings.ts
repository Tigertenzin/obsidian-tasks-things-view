import { App, PluginSettingTab, Setting, setIcon } from 'obsidian';
import type ThingsViewPlugin from './main';
import { GROUP_BY_LABELS, type GroupBy } from './grouping';

export interface ViewConfig {
    id: string;
    name: string;
    /** Lucide icon name, as used across Obsidian (e.g. "star", "calendar"). */
    icon: string;
    /** A Tasks query: exactly what you would write in a ```tasks block. */
    query: string;
    groupBy: GroupBy;
}

export interface ThingsViewSettings {
    views: ViewConfig[];
    activeViewId: string;
    /** Note where "New task" adds tasks. */
    inboxPath: string;
    /** Optional heading in the inbox note to add tasks under. */
    inboxHeading: string;
    /** Hide Tasks' global filter tag (e.g. #task) from rows. */
    hideGlobalFilter: boolean;
    /** Extra tags to hide from rows, comma-separated. */
    hiddenTags: string;
    showNoteName: boolean;
    /** How long a checked task lingers before it is written and leaves the list. */
    completeDelayMs: number;
}

export const DEFAULT_VIEWS: ViewConfig[] = [
    {
        id: 'today',
        name: 'Today',
        icon: 'star',
        // Things-style Today: planned for today (scheduled) or due by today.
        // A start date alone only means "available from", so it doesn't count.
        query: 'not done\n(scheduled before tomorrow) OR (due before tomorrow)\nsort by priority\nsort by due',
        groupBy: 'note',
    },
    {
        id: 'upcoming',
        name: 'Upcoming',
        icon: 'calendar-days',
        // Everything with a future date that isn't already in Today.
        query:
            'not done\n(scheduled after today) OR (due after today) OR (start after today)\n(no scheduled date) OR (scheduled after today)\n(no due date) OR (due after today)\nsort by priority',
        groupBy: 'date',
    },
    {
        id: 'anytime',
        name: 'Anytime',
        icon: 'layers',
        // Available now, with no date planned.
        query: 'not done\nno scheduled date\nno due date\n(no start date) OR (start before tomorrow)\nsort by priority',
        groupBy: 'note',
    },
    {
        id: 'logbook',
        name: 'Logbook',
        icon: 'archive',
        query: 'done\ndone after 14 days ago\nsort by done reverse',
        groupBy: 'doneDate',
    },
];

/**
 * Earlier default queries, by view id. A saved view still using one of these
 * unchanged is upgraded to the current default; edited views are left alone.
 */
export const PREVIOUS_DEFAULT_QUERIES: Record<string, string[]> = {
    today: ['not done\nhappens before tomorrow\nsort by priority\nsort by happens'],
    upcoming: ['not done\nhappens after today\nsort by happens\nsort by priority'],
    anytime: ['not done\nno happens date\nsort by priority'],
};

export function upgradeDefaultQueries(views: ViewConfig[]): boolean {
    let changed = false;
    for (const view of views) {
        const current = DEFAULT_VIEWS.find((d) => d.id === view.id);
        if (current && PREVIOUS_DEFAULT_QUERIES[view.id]?.includes(view.query)) {
            view.query = current.query;
            changed = true;
        }
    }
    return changed;
}

export const DEFAULT_SETTINGS: ThingsViewSettings = {
    views: DEFAULT_VIEWS,
    activeViewId: 'today',
    inboxPath: 'Inbox.md',
    inboxHeading: '',
    hideGlobalFilter: true,
    hiddenTags: '',
    showNoteName: true,
    completeDelayMs: 700,
};

export function newViewId(): string {
    return `view-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export class ThingsViewSettingTab extends PluginSettingTab {
    private expanded = new Set<string>();

    constructor(
        app: App,
        private readonly plugin: ThingsViewPlugin,
    ) {
        super(app, plugin);
    }

    display(): void {
        const { containerEl } = this;
        containerEl.empty();
        const s = this.plugin.settings;

        const status = this.plugin.tasks.check();
        if (!status.ok) {
            containerEl.createDiv({ cls: 'ttv-settings-warning', text: status.reason });
        }

        new Setting(containerEl).setName('Adding tasks').setHeading();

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
                        this.display();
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
                        this.display();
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
                    this.display();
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
                        this.display();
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
                        this.display();
                    }),
            )
            .addExtraButton((b) =>
                b
                    .setIcon(open ? 'chevron-up' : 'chevron-down')
                    .setTooltip(open ? 'Collapse' : 'Edit')
                    .onClick(() => {
                        if (open) this.expanded.delete(view.id);
                        else this.expanded.add(view.id);
                        this.display();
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
}
