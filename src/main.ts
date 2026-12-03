import { normalizePath, Notice, Plugin, TFile, type WorkspaceLeaf } from 'obsidian';
import { TasksAdapter } from './tasksAdapter';
import { appendTaskLine, replaceTaskLine } from './lineWriter';
import { DEFAULT_SETTINGS, DEFAULT_VIEWS, ThingsViewSettingTab, upgradeDefaultQueries, type ThingsViewSettings } from './settings';
import { ThingsView, VIEW_TYPE } from './view';
import { normalizeTag } from './grouping';
import { applyStatus, toggleReaches, DEFAULT_STATUSES, type StatusOption } from './statusChange';
import type { TaskItem, TasksSettingsSnapshot } from './tasksAdapter';

export default class ThingsViewPlugin extends Plugin {
    settings!: ThingsViewSettings;
    tasks!: TasksAdapter;
    /** Last-read Tasks settings (global filter, statuses, date options). */
    tasksSettings: TasksSettingsSnapshot = {
        globalFilter: '',
        statuses: DEFAULT_STATUSES,
        taskFormat: 'tasksPluginEmoji',
        setDoneDate: true,
        setCancelledDate: true,
    };
    private refreshTimer: number | null = null;
    private lastDay = '';

    async onload(): Promise<void> {
        this.tasks = new TasksAdapter(this.app);
        await this.loadSettings();

        this.registerView(VIEW_TYPE, (leaf) => new ThingsView(leaf, this));
        this.addRibbonIcon('circle-check-big', 'Open Tasks sidebar', () => this.activateView());
        this.addSettingTab(new ThingsViewSettingTab(this.app, this));

        this.addCommand({ id: 'open', name: 'Open sidebar', callback: () => this.activateView() });
        this.addCommand({ id: 'new-task', name: 'New task', callback: () => this.addTask() });
        this.addCommand({ id: 'refresh', name: 'Refresh', callback: () => this.refreshViews() });

        // Primary refresh signal: Tasks says its cache changed (internal event).
        this.registerEvent(this.tasks.onCacheUpdate(() => this.requestRefresh(100)));
        // Fallback in case that event is ever renamed: Obsidian's own events.
        this.registerEvent(this.app.metadataCache.on('changed', () => this.requestRefresh(1200)));
        this.registerEvent(this.app.vault.on('delete', () => this.requestRefresh(1200)));
        this.registerEvent(this.app.vault.on('rename', () => this.requestRefresh(1200)));

        // Re-label dates (Today/Tomorrow…) after midnight.
        this.lastDay = window.moment().format('YYYY-MM-DD');
        this.registerInterval(
            window.setInterval(() => {
                const day = window.moment().format('YYYY-MM-DD');
                if (day !== this.lastDay) {
                    this.lastDay = day;
                    this.refreshViews();
                }
            }, 60_000),
        );

        this.app.workspace.onLayoutReady(async () => {
            await this.loadTasksSettings();
            this.refreshViews();
        });
    }

    onunload(): void {
        if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    }

    async loadSettings(): Promise<void> {
        const saved = (await this.loadData()) as Partial<ThingsViewSettings> | null;
        this.settings = Object.assign({}, DEFAULT_SETTINGS, saved ?? {});
        if (!Array.isArray(this.settings.hiddenStatuses)) this.settings.hiddenStatuses = [];
        if (!Array.isArray(this.settings.views) || !this.settings.views.length) {
            this.settings.views = structuredClone(DEFAULT_VIEWS);
        } else {
            this.settings.views = structuredClone(this.settings.views);
            if (upgradeDefaultQueries(this.settings.views)) await this.saveData(this.settings);
        }
    }

    async saveSettings(refresh = true): Promise<void> {
        await this.saveData(this.settings);
        if (refresh) this.requestRefresh(250);
    }

    /** Tags never shown as chips: the Tasks global filter plus user-hidden tags. */
    hiddenTags(): string[] {
        const extra = this.settings.hiddenTags.split(',').map(normalizeTag).filter(Boolean);
        if (this.settings.hideGlobalFilter && this.tasksSettings.globalFilter.startsWith('#')) extra.push(this.tasksSettings.globalFilter);
        return extra;
    }

    private async loadTasksSettings(): Promise<void> {
        this.tasksSettings = await this.tasks.settings();
    }

    /** Re-reads Tasks' settings; true if anything changed. */
    async reloadTasksSettings(): Promise<boolean> {
        const before = JSON.stringify(this.tasksSettings);
        await this.loadTasksSettings();
        return JSON.stringify(this.tasksSettings) !== before;
    }

    async activateView(): Promise<void> {
        const { workspace } = this.app;
        let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE)[0] ?? null;
        if (!leaf) {
            leaf = workspace.getRightLeaf(false);
            if (!leaf) return;
            await leaf.setViewState({ type: VIEW_TYPE, active: true });
        }
        await workspace.revealLeaf(leaf);
    }

    /** Debounced redraw of every open sidebar. */
    requestRefresh(delayMs: number): void {
        if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
        this.refreshTimer = window.setTimeout(() => {
            this.refreshTimer = null;
            this.refreshViews();
        }, delayMs);
    }

    refreshViews(): void {
        // Pick up a changed Tasks global filter without needing a restart.
        void this.loadTasksSettings().then(() => {
            for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
                const view = leaf.view;
                if (view instanceof ThingsView) view.render();
            }
        });
    }

    /** Completes / un-completes via Tasks, so recurrence and done dates follow your Tasks settings. */
    async toggleTask(task: TaskItem): Promise<boolean> {
        try {
            const replacement = this.tasks.toggleDone(task.originalMarkdown, task.path);
            return await this.writeLine(task, replacement);
        } catch (e) {
            new Notice(`Could not complete task: ${e instanceof Error ? e.message : String(e)}`);
            return false;
        }
    }

    /**
     * Sets any status (Todo, In Progress, Cancelled, custom…). Uses Tasks' own
     * toggle when that reaches the chosen status (so recurrence works);
     * otherwise changes the line following Tasks' rules.
     */
    async setStatus(task: TaskItem, to: StatusOption): Promise<boolean> {
        if (to.symbol === task.statusSymbol) return true;
        try {
            const from: StatusOption = { symbol: task.statusSymbol, name: '', type: String(task.statusType) };
            let replacement: string | null = null;
            try {
                const toggled = this.tasks.toggleDone(task.originalMarkdown, task.path);
                if (toggleReaches(toggled, to)) replacement = toggled;
            } catch {
                // Fall through to our own change.
            }
            if (replacement === null) {
                const t = this.tasksSettings;
                replacement = applyStatus(task.originalMarkdown, from, to, {
                    taskFormat: t.taskFormat,
                    setDoneDate: t.setDoneDate,
                    setCancelledDate: t.setCancelledDate,
                    today: window.moment().format('YYYY-MM-DD'),
                });
            }
            const ok = await this.writeLine(task, replacement);
            if (ok) this.requestRefresh(1500);
            return ok;
        } catch (e) {
            new Notice(`Could not change status: ${e instanceof Error ? e.message : String(e)}`);
            return false;
        }
    }

    /** Opens Tasks' own edit dialog, then writes the result back. */
    async editTask(task: TaskItem): Promise<void> {
        try {
            const updated = await this.tasks.editLine(task.originalMarkdown);
            if (!updated || updated === task.originalMarkdown) return;
            if (await this.writeLine(task, updated)) this.requestRefresh(1500);
        } catch (e) {
            new Notice(`Could not edit task: ${e instanceof Error ? e.message : String(e)}`);
        }
    }

    /** Opens Tasks' create dialog and adds the task to the inbox note. */
    async addTask(): Promise<void> {
        try {
            const line = await this.tasks.createLine();
            if (!line.trim()) return;
            const path = normalizePath(this.settings.inboxPath || DEFAULT_SETTINGS.inboxPath);
            let file = this.app.vault.getAbstractFileByPath(path);
            if (!file) {
                const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
                if (folder && !this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
                file = await this.app.vault.create(path, '');
            }
            if (!(file instanceof TFile)) throw new Error(`${path} is not a note.`);
            await this.app.vault.process(file, (data) => appendTaskLine(data, line, this.settings.inboxHeading));
            new Notice(`Task added to ${file.basename}`);
            this.requestRefresh(1500);
        } catch (e) {
            new Notice(`Could not add task: ${e instanceof Error ? e.message : String(e)}`);
        }
    }

    /** Replaces the task's line in its note, refusing if the note changed underneath us. */
    private async writeLine(task: TaskItem, replacement: string): Promise<boolean> {
        const file = this.app.vault.getAbstractFileByPath(task.path);
        if (!(file instanceof TFile)) {
            new Notice(`Could not find ${task.path}`);
            return false;
        }
        let error: string | null = null;
        await this.app.vault.process(file, (data) => {
            const result = replaceTaskLine(data, task, replacement);
            if (result.ok) return result.content;
            error = result.error;
            return data;
        });
        if (error) {
            new Notice(error);
            this.requestRefresh(100);
            return false;
        }
        return true;
    }
}
