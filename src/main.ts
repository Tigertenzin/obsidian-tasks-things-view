import { normalizePath, Notice, Plugin, TFile, type WorkspaceLeaf } from 'obsidian';
import { TasksAdapter } from './tasksAdapter';
import { appendTaskLine, replaceTaskLine } from './lineWriter';
import { readDailyNoteConfig, dailyNotePath, renderDailyTemplate } from './dailyNote';
import { DEFAULT_SETTINGS, DEFAULT_VIEWS, ThingsViewSettingTab, upgradeDefaultQueries, type AddTarget, type ThingsViewSettings } from './settings';
import { ThingsView, VIEW_TYPE } from './view';
import { normalizeTag } from './grouping';
import { applyStatus, toggleReaches, DEFAULT_STATUSES, type StatusOption } from './statusChange';
import type { TaskItem, TasksSettingsSnapshot } from './tasksAdapter';
import { ICON_ID, registerIcon } from './icon';
import { RemindersClient } from './remindersClient';
import { ReminderModal } from './reminderModal';
import { reminderToTaskLine, type Reminder } from './reminders';

export default class ThingsViewPlugin extends Plugin {
    settings!: ThingsViewSettings;
    tasks!: TasksAdapter;
    reminders!: RemindersClient;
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
        this.reminders = new RemindersClient(this.manifest.version, () => this.requestRefresh(50));
        registerIcon();

        this.registerView(VIEW_TYPE, (leaf) => new ThingsView(leaf, this));
        this.addRibbonIcon(ICON_ID, 'Open Tasks sidebar', () => this.activateView());
        this.addSettingTab(new ThingsViewSettingTab(this.app, this));

        this.addCommand({ id: 'open', name: 'Open sidebar', callback: () => this.activateView() });
        this.addCommand({ id: 'new-task', name: 'New task', callback: () => this.addTask() });
        this.addCommand({ id: 'new-task-inbox', name: 'New task in inbox note', callback: () => this.addTask('inbox') });
        this.addCommand({ id: 'new-task-daily', name: "New task in today's daily note", callback: () => this.addTask('daily') });
        this.addCommand({ id: 'refresh', name: 'Refresh', callback: () => this.refresh() });
        this.addCommand({
            id: 'new-reminder',
            name: 'New Apple Reminder',
            checkCallback: (checking) => {
                if (!this.remindersActive) return false;
                if (!checking) this.newReminder();
                return true;
            },
        });
        this.addCommand({
            id: 'show-reminders-helper',
            name: 'Show the Reminders helper window',
            checkCallback: (checking) => {
                if (!this.remindersActive) return false;
                if (!checking) void this.reminders.showHelperWindow().catch((e) => this.notifyError('Could not open the helper', e));
                return true;
            },
        });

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
                    // The 7-day window of events moves on.
                    if (this.calendarActive) void this.reminders.reload().catch(() => undefined);
                }
            }, 60_000),
        );
        // Dim events once they're over.
        this.registerInterval(
            window.setInterval(() => {
                if (this.calendarActive) this.refreshViews();
            }, 5 * 60_000),
        );

        this.app.workspace.onLayoutReady(async () => {
            await this.loadTasksSettings();
            this.refreshViews();
            this.syncHelper();
        });
    }

    onunload(): void {
        if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
        // The helper quits by itself once no Obsidian window is connected.
        this.reminders.stop();
    }

    /** Reminders are turned on and this is desktop macOS. */
    get remindersActive(): boolean {
        return this.settings.remindersEnabled && RemindersClient.supported;
    }

    /** Calendar events are turned on and this is desktop macOS. */
    get calendarActive(): boolean {
        return this.settings.calendarEnabled && RemindersClient.supported;
    }

    /** Starts, refreshes or stops the helper to match what is turned on. */
    syncHelper(): void {
        if (!RemindersClient.supported) return;
        this.reminders.wants = { reminders: this.settings.remindersEnabled, calendar: this.settings.calendarEnabled };
        if (!this.remindersActive && !this.calendarActive) {
            this.reminders.stop();
            return;
        }
        if (this.reminders.status.state === 'connected') void this.reminders.connectAgain();
        else this.reminders.start();
    }

    /** Refresh button and command: re-read notes and reminders. */
    refresh(): void {
        this.refreshViews();
        if (this.remindersActive || this.calendarActive) {
            if (this.reminders.status.state === 'connected') void this.reminders.reload().catch(() => undefined);
            else if (this.reminders.status.state !== 'stopped') this.syncHelper();
        }
    }

    async loadSettings(): Promise<void> {
        const saved = (await this.loadData()) as Partial<ThingsViewSettings> | null;
        this.settings = Object.assign({}, DEFAULT_SETTINGS, saved ?? {});
        if (this.settings.addTarget !== 'daily' && this.settings.addTarget !== 'reminders') this.settings.addTarget = 'inbox';
        if (!Array.isArray(this.settings.remindersHiddenLists)) this.settings.remindersHiddenLists = [];
        if (this.settings.remindersMoveAction !== 'delete') this.settings.remindersMoveAction = 'complete';
        if (!this.settings.calendarOverrides || typeof this.settings.calendarOverrides !== 'object') this.settings.calendarOverrides = {};
        this.settings.calendarOverrides = { ...this.settings.calendarOverrides };
        if (this.settings.calendarTimeFormat !== '24h') this.settings.calendarTimeFormat = '12h';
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
        if (task.reminder) return this.setReminderCompleted(task.reminder, !task.reminder.completed);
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

    /** Opens Tasks' own edit dialog (or the reminder dialog), then writes the result back. */
    async editTask(task: TaskItem): Promise<void> {
        if (task.reminder) {
            this.editReminder(task.reminder);
            return;
        }
        try {
            const updated = await this.tasks.editLine(task.originalMarkdown);
            if (!updated || updated === task.originalMarkdown) return;
            if (await this.writeLine(task, updated)) this.requestRefresh(1500);
        } catch (e) {
            new Notice(`Could not edit task: ${e instanceof Error ? e.message : String(e)}`);
        }
    }

    /**
     * Opens Tasks' create dialog and adds the task to the inbox note or to
     * today's daily note (`where` defaults to the "New tasks go to" setting).
     */
    async addTask(where: AddTarget = this.settings.addTarget): Promise<void> {
        if (where === 'reminders') {
            if (this.remindersActive) {
                this.newReminder();
                return;
            }
            where = 'inbox';
        }
        try {
            const line = await this.tasks.createLine();
            if (!line.trim()) return;
            const file = await this.addLine(where, line);
            new Notice(`Task added to ${file.basename}`);
            this.requestRefresh(1500);
        } catch (e) {
            new Notice(`Could not add task: ${e instanceof Error ? e.message : String(e)}`);
        }
    }

    /** Adds task line(s) to the inbox note or today's daily note. */
    private addLine(where: 'inbox' | 'daily', line: string): Promise<TFile> {
        return where === 'daily'
            ? this.addToDailyNote(line)
            : this.appendToNote(normalizePath(this.settings.inboxPath || DEFAULT_SETTINGS.inboxPath), line, this.settings.inboxHeading, '');
    }

    /** Adds the line to today's daily note, creating it from your daily-note template if needed. */
    private async addToDailyNote(line: string): Promise<TFile> {
        const config = await readDailyNoteConfig(this.app);
        const now = window.moment();
        const path = normalizePath(dailyNotePath(config, now));
        let initial = '';
        if (!this.app.vault.getAbstractFileByPath(path) && config.template) {
            const template = this.app.metadataCache.getFirstLinkpathDest(normalizePath(config.template), '');
            if (!template) throw new Error(`Daily note template "${config.template}" not found.`);
            const title = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');
            initial = renderDailyTemplate(await this.app.vault.read(template), now, config, title);
        }
        return this.appendToNote(path, line, this.settings.dailyHeading, initial);
    }

    /**
     * Appends the line under `heading` in the note at `path`. A missing note is
     * created with `initial` plus the task in one write, so a template plugin
     * that processes new notes (e.g. Templater) sees the task already there.
     */
    private async appendToNote(path: string, line: string, heading: string, initial: string): Promise<TFile> {
        const existing = this.app.vault.getAbstractFileByPath(path);
        if (existing) {
            if (!(existing instanceof TFile)) throw new Error(`${path} is not a note.`);
            await this.app.vault.process(existing, (data) => appendTaskLine(data, line, heading));
            return existing;
        }
        const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
        if (folder && !this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
        return this.app.vault.create(path, appendTaskLine(initial, line, heading));
    }

    // ---------- Apple Reminders ----------

    async setReminderCompleted(reminder: Reminder, completed: boolean): Promise<boolean> {
        try {
            await this.reminders.update(reminder.id, { completed });
            return true;
        } catch (e) {
            this.notifyError('Could not update the reminder', e);
            return false;
        }
    }

    editReminder(reminder: Reminder): void {
        if (!this.reminders.ready) {
            new Notice('Apple Reminders is not available right now.');
            return;
        }
        new ReminderModal(this.app, {
            reminder,
            lists: this.reminders.lists,
            onSave: async (patch) => {
                try {
                    await this.reminders.update(reminder.id, patch);
                    return true;
                } catch (e) {
                    this.notifyError('Could not save the reminder', e);
                    return false;
                }
            },
            onDelete: () => this.deleteReminder(reminder),
            onOpenInReminders: () => void this.reminders.openInRemindersApp(reminder),
        }).open();
    }

    /** Opens the new-reminder dialog; from the Today view it starts out due today. */
    newReminder(): void {
        if (!this.reminders.ready) {
            new Notice('Apple Reminders is not available right now. Check the plugin settings.');
            return;
        }
        new ReminderModal(this.app, {
            lists: this.reminders.lists,
            defaultListId: this.settings.remindersDefaultList,
            defaultDue: this.settings.activeViewId === 'today' ? window.moment().format('YYYY-MM-DD') : undefined,
            onSave: async (patch) => {
                try {
                    const r = await this.reminders.create({ ...patch, title: patch.title ?? '' });
                    new Notice(`Reminder added to ${r.listTitle}`);
                    return true;
                } catch (e) {
                    this.notifyError('Could not add the reminder', e);
                    return false;
                }
            },
        }).open();
    }

    async deleteReminder(reminder: Reminder): Promise<boolean> {
        if (!confirm(`Delete the reminder "${reminder.title}" from Apple Reminders?`)) return false;
        try {
            await this.reminders.delete(reminder.id);
            return true;
        } catch (e) {
            this.notifyError('Could not delete the reminder', e);
            return false;
        }
    }

    /** Where "Move to note" puts a reminder: where new tasks go, or the inbox if that's Reminders itself. */
    get moveTarget(): 'inbox' | 'daily' {
        return this.settings.addTarget === 'daily' ? 'daily' : 'inbox';
    }

    /**
     * Turns a reminder into a task in the inbox or daily note, then completes or
     * deletes the reminder (per settings). The note is written first, so a
     * failure never loses the reminder.
     */
    async moveReminderToNote(reminder: Reminder): Promise<void> {
        const line = reminderToTaskLine(reminder, {
            taskFormat: this.tasksSettings.taskFormat,
            globalFilter: this.tasksSettings.globalFilter,
        });
        let file: TFile;
        try {
            file = await this.addLine(this.moveTarget, line);
        } catch (e) {
            this.notifyError('Could not move the reminder', e);
            return;
        }
        // Completing a repeating reminder would only move it to its next date.
        const remove = this.settings.remindersMoveAction === 'delete' || !!reminder.recurrence;
        try {
            if (remove) await this.reminders.delete(reminder.id);
            else await this.reminders.update(reminder.id, { completed: true });
            new Notice(`Moved "${reminder.title}" to ${file.basename}`);
        } catch (e) {
            this.notifyError(`Added "${reminder.title}" to ${file.basename}, but could not ${remove ? 'delete' : 'complete'} the reminder`, e);
        }
        this.requestRefresh(1500);
    }

    notifyError(what: string, e: unknown): void {
        new Notice(`${what}: ${e instanceof Error ? e.message : String(e)}`);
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
