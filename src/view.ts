import { ItemView, Menu, moment, Notice, setIcon, setTooltip, TFile, WorkspaceLeaf } from 'obsidian';
import type ThingsViewPlugin from './main';
import type { TaskItem } from './tasksAdapter';
import type { ViewConfig } from './settings';
import { displayTitle, groupTasks, isOverdue, noteName, shortDateLabel, visibleTags } from './grouping';

export const VIEW_TYPE = 'tasks-things-view';

export class ThingsView extends ItemView {
    private bodyEl!: HTMLElement;
    private switcherEl!: HTMLElement;
    private headerEl!: HTMLElement;
    /** "viewId::groupKey" of collapsed groups (kept for the session). */
    private collapsed = new Set<string>();
    /** Tasks the user just checked: key -> timer before the write happens. */
    private pending = new Map<string, number>();

    constructor(
        leaf: WorkspaceLeaf,
        private readonly plugin: ThingsViewPlugin,
    ) {
        super(leaf);
    }

    getViewType(): string {
        return VIEW_TYPE;
    }

    getDisplayText(): string {
        return 'Tasks';
    }

    getIcon(): string {
        return 'circle-check-big';
    }

    async onOpen(): Promise<void> {
        const root = this.contentEl;
        root.empty();
        root.addClass('ttv-root');
        this.switcherEl = root.createDiv({ cls: 'ttv-switcher' });
        this.headerEl = root.createDiv({ cls: 'ttv-header' });
        this.bodyEl = root.createDiv({ cls: 'ttv-body' });
        this.render();
    }

    async onClose(): Promise<void> {
        for (const timer of this.pending.values()) window.clearTimeout(timer);
        this.pending.clear();
    }

    private get activeView(): ViewConfig {
        const s = this.plugin.settings;
        return s.views.find((v) => v.id === s.activeViewId) ?? s.views[0];
    }

    /** Full redraw. Cheap enough for a sidebar; keeps scroll position. */
    render(): void {
        if (!this.bodyEl) return;
        // Don't redraw under a task that is mid-completion; it would undo the animation.
        if (this.pending.size) return;

        this.renderSwitcher();
        const view = this.activeView;
        const scrollTop = this.bodyEl.scrollTop;
        this.bodyEl.empty();

        const status = this.plugin.tasks.check();
        if (!status.ok) {
            this.renderHeader(view, null);
            this.renderMessage('alert-triangle', status.reason);
            return;
        }

        const result = this.plugin.tasks.query(view.query);
        if (!result.ok) {
            this.renderHeader(view, null);
            this.renderMessage('alert-triangle', `This view's query has a problem:\n${result.error}`, true);
            return;
        }

        this.renderHeader(view, result.tasks.length);
        if (!result.tasks.length) {
            this.renderMessage(view.id === 'today' ? 'sun' : 'check-circle-2', 'Nothing here.');
            return;
        }

        const today = moment();
        for (const group of groupTasks(result.tasks, view.groupBy, today)) {
            const groupEl = this.bodyEl.createDiv({ cls: 'ttv-group' });
            const collapseKey = `${view.id}::${group.key}`;
            if (group.title) {
                const isCollapsed = this.collapsed.has(collapseKey);
                const head = groupEl.createDiv({ cls: 'ttv-group-header' });
                if (group.tone) head.addClass(`is-${group.tone}`);
                const chevron = head.createSpan({ cls: 'ttv-group-chevron' });
                setIcon(chevron, 'chevron-down');
                head.createSpan({ cls: 'ttv-group-title', text: group.title });
                head.createSpan({ cls: 'ttv-group-count', text: String(group.tasks.length) });
                groupEl.toggleClass('is-collapsed', isCollapsed);
                head.addEventListener('click', () => {
                    if (this.collapsed.has(collapseKey)) this.collapsed.delete(collapseKey);
                    else this.collapsed.add(collapseKey);
                    groupEl.toggleClass('is-collapsed', this.collapsed.has(collapseKey));
                });
            }
            const list = groupEl.createDiv({ cls: 'ttv-group-tasks' });
            for (const task of group.tasks) this.renderTask(list, task, view, today);
        }
        this.bodyEl.scrollTop = scrollTop;
    }

    private renderSwitcher(): void {
        this.switcherEl.empty();
        const s = this.plugin.settings;
        for (const view of s.views) {
            const btn = this.switcherEl.createEl('button', { cls: 'ttv-switch clickable-icon' });
            setIcon(btn, view.icon || 'list');
            setTooltip(btn, view.name, { placement: 'bottom' });
            btn.setAttr('aria-label', view.name);
            if (view.id === this.activeView.id) btn.addClass('is-active');
            btn.addEventListener('click', () => this.switchTo(view.id));
        }
    }

    async switchTo(viewId: string): Promise<void> {
        if (this.plugin.settings.activeViewId === viewId) return;
        this.plugin.settings.activeViewId = viewId;
        await this.plugin.saveSettings(false);
        this.bodyEl.scrollTop = 0;
        this.render();
    }

    private renderHeader(view: ViewConfig, count: number | null): void {
        this.headerEl.empty();
        const title = this.headerEl.createDiv({ cls: 'ttv-title' });
        const icon = title.createSpan({ cls: 'ttv-title-icon' });
        icon.dataset.view = view.id;
        setIcon(icon, view.icon || 'list');
        title.createSpan({ cls: 'ttv-title-text', text: view.name });
        if (count !== null) title.createSpan({ cls: 'ttv-title-count', text: String(count) });

        const actions = this.headerEl.createDiv({ cls: 'ttv-actions' });
        const add = actions.createEl('button', { cls: 'clickable-icon' });
        setIcon(add, 'plus');
        setTooltip(add, 'New task');
        add.addEventListener('click', () => this.plugin.addTask());
        const refresh = actions.createEl('button', { cls: 'clickable-icon' });
        setIcon(refresh, 'refresh-cw');
        setTooltip(refresh, 'Refresh');
        refresh.addEventListener('click', () => this.render());
    }

    private renderMessage(icon: string, text: string, isError = false): void {
        const el = this.bodyEl.createDiv({ cls: 'ttv-empty' });
        if (isError) el.addClass('is-error');
        setIcon(el.createDiv({ cls: 'ttv-empty-icon' }), icon);
        el.createDiv({ cls: 'ttv-empty-text', text });
    }

    private renderTask(parent: HTMLElement, task: TaskItem, view: ViewConfig, today: moment.Moment): void {
        const s = this.plugin.settings;
        const row = parent.createDiv({ cls: 'ttv-task' });
        row.dataset.priority = String(task.priority);
        row.dataset.status = String(task.statusType).toLowerCase();
        const isDone = task.statusType === 'DONE' || task.statusType === 'CANCELLED';
        if (isDone) row.addClass('is-done');
        if (task.statusType === 'CANCELLED') row.addClass('is-cancelled');

        const check = row.createEl('button', { cls: 'ttv-check', attr: { 'aria-label': isDone ? 'Mark not done' : 'Complete task' } });
        setIcon(check.createSpan({ cls: 'ttv-check-mark' }), 'check');
        check.addEventListener('click', (e) => {
            e.stopPropagation();
            this.onCheck(row, task);
        });

        const content = row.createDiv({ cls: 'ttv-content' });
        const title = displayTitle(task.description) || task.description;
        content.createDiv({ cls: 'ttv-task-title', text: title });

        const meta = content.createDiv({ cls: 'ttv-meta' });
        this.renderDateChip(meta, task, today, isDone);
        if (task.recurrence) {
            const r = meta.createSpan({ cls: 'ttv-chip ttv-chip-icon' });
            setIcon(r, 'repeat');
            setTooltip(r, task.recurrence);
        }
        if (s.showNoteName && view.groupBy !== 'note' && view.groupBy !== 'heading') {
            const note = meta.createSpan({ cls: 'ttv-chip ttv-chip-note' });
            setIcon(note.createSpan({ cls: 'ttv-chip-glyph' }), 'file-text');
            note.createSpan({ text: noteName(task.path) });
        }
        for (const tag of visibleTags(task.tags, this.plugin.hiddenTags())) {
            meta.createSpan({ cls: 'ttv-chip ttv-chip-tag', text: tag.replace(/^#/, '') });
        }
        if (!meta.childElementCount) meta.remove();

        row.addEventListener('click', (e) => this.openTask(task, e.ctrlKey || e.metaKey));
        row.addEventListener('dblclick', (e) => {
            e.preventDefault();
            this.plugin.editTask(task);
        });
        row.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            this.showMenu(e, task);
        });
    }

    private renderDateChip(meta: HTMLElement, task: TaskItem, today: moment.Moment, isDone: boolean): void {
        if (isDone && task.done) {
            meta.createSpan({ cls: 'ttv-chip ttv-chip-date', text: shortDateLabel(task.done, today) });
            return;
        }
        // Prefer the deadline (due); otherwise scheduled, otherwise start.
        const [date, icon, label] = task.due
            ? [task.due, 'flag', 'Due']
            : task.scheduled
              ? [task.scheduled, 'calendar', 'Scheduled']
              : task.start
                ? [task.start, 'play', 'Starts']
                : [null, '', ''];
        if (!date) return;
        const chip = meta.createSpan({ cls: 'ttv-chip ttv-chip-date' });
        if (task.due && isOverdue(task.due, today)) chip.addClass('is-overdue');
        else if (date.isSame(today, 'day')) chip.addClass('is-today');
        setIcon(chip.createSpan({ cls: 'ttv-chip-glyph' }), icon);
        chip.createSpan({ text: shortDateLabel(date, today) });
        setTooltip(chip, `${label} ${date.format('dddd, MMMM D, YYYY')}`);
    }

    private onCheck(row: HTMLElement, task: TaskItem): void {
        const key = `${task.path}:${task.lineNumber}`;
        const existing = this.pending.get(key);
        if (existing !== undefined) {
            // Second click during the delay: undo.
            window.clearTimeout(existing);
            this.pending.delete(key);
            row.removeClass('is-completing');
            return;
        }
        row.addClass('is-completing');
        const timer = window.setTimeout(async () => {
            const ok = await this.plugin.toggleTask(task);
            this.pending.delete(key);
            if (ok) {
                // Let the row fold away; the list redraws when Tasks re-reads the note.
                row.addClass('is-leaving');
            } else {
                row.removeClass('is-completing');
            }
            this.plugin.requestRefresh(1500);
        }, this.plugin.settings.completeDelayMs);
        this.pending.set(key, timer);
    }

    private async openTask(task: TaskItem, newTab: boolean): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(task.path);
        if (!(file instanceof TFile)) {
            new Notice(`Could not find ${task.path}`);
            return;
        }
        const leaf = this.app.workspace.getLeaf(newTab ? 'tab' : false);
        await leaf.openFile(file, { eState: { line: task.lineNumber }, active: true });
    }

    private showMenu(e: MouseEvent, task: TaskItem): void {
        const menu = new Menu();
        menu.addItem((i) =>
            i
                .setTitle('Edit task…')
                .setIcon('pencil')
                .onClick(() => this.plugin.editTask(task)),
        );
        menu.addItem((i) =>
            i
                .setTitle(task.statusType === 'DONE' ? 'Mark not done' : 'Complete')
                .setIcon('check')
                .onClick(async () => {
                    await this.plugin.toggleTask(task);
                    this.plugin.requestRefresh(1500);
                }),
        );
        menu.addSeparator();
        menu.addItem((i) =>
            i
                .setTitle('Open note')
                .setIcon('file-text')
                .onClick(() => this.openTask(task, false)),
        );
        menu.addItem((i) =>
            i
                .setTitle('Open in new tab')
                .setIcon('file-plus')
                .onClick(() => this.openTask(task, true)),
        );
        menu.showAtMouseEvent(e);
    }
}
