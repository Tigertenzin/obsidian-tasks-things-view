import { App, PluginSettingTab, Setting, setIcon } from 'obsidian';
import type ThingsViewPlugin from './main';
import { GROUP_BY_LABELS, type GroupBy } from './grouping';
import { DEFAULT_VIEWS, type ViewConfig } from './defaults';
export { DEFAULT_VIEWS, upgradeDefaultQueries, type ViewConfig } from './defaults';

/** Where "New task" puts tasks. */
export type AddTarget = 'inbox' | 'daily';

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
}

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
};

const STATUS_TYPE_LABELS: Record<string, string> = {
    TODO: 'To do',
    DONE: 'Done',
    IN_PROGRESS: 'In progress',
    CANCELLED: 'Cancelled',
    ON_HOLD: 'On hold',
    NON_TASK: 'Not a task',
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
        // Re-read Tasks' statuses in case they changed, then redraw once.
        void this.plugin.reloadTasksSettings().then((changed) => {
            if (changed) this.render();
        });
        this.render();
    }

    private render(): void {
        const { containerEl } = this;
        containerEl.empty();
        const s = this.plugin.settings;

        const status = this.plugin.tasks.check();
        if (!status.ok) {
            containerEl.createDiv({ cls: 'ttv-settings-warning', text: status.reason });
        }

        new Setting(containerEl).setName('Adding tasks').setHeading();

        new Setting(containerEl)
            .setName('New tasks go to')
            .setDesc('Where the + button and "New task" put tasks. Right-click + to pick the other one for a single task.')
            .addDropdown((d) =>
                d
                    .addOption('inbox', 'Inbox note')
                    .addOption('daily', "Today's daily note")
                    .setValue(s.addTarget)
                    .onChange(async (v) => {
                        s.addTarget = v === 'daily' ? 'daily' : 'inbox';
                        await this.plugin.saveSettings(false);
                    }),
            );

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
