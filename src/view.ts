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
            const list = groupEl.createDiv({ cls: 'ttv-group-tasks markdown-rendered' });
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
        setTooltip(add, this.plugin.settings.addTarget === 'daily' ? "New task in today's daily note" : 'New task in inbox note');
        add.addEventListener('click', () => this.plugin.addTask());
        add.addEventListener('contextmenu', (evt) => {
            evt.preventDefault();
            const menu = new Menu();
            const current = this.plugin.settings.addTarget;
            menu.addItem((i) => i.setTitle('New task in inbox note').setIcon('inbox').setChecked(current === 'inbox').onClick(() => this.plugin.addTask('inbox')));
            menu.addItem((i) =>
                i.setTitle("New task in today's daily note").setIcon('calendar-days').setChecked(current === 'daily').onClick(() => this.plugin.addTask('daily')),
            );
            menu.showAtMouseEvent(evt);
        });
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
        // Same markup Obsidian uses for task lists, so the theme's checkbox
        // (including custom statuses like [/] or [-]) is what you see.
        const row = parent.createDiv({ cls: 'ttv-task task-list-item' });
        row.dataset.priority = String(task.priority);
        row.dataset.status = String(task.statusType).toLowerCase();
        const isDone = task.statusType === 'DONE' || task.statusType === 'CANCELLED';
        if (isDone) row.addClass('is-done');
        if (task.statusType === 'CANCELLED') row.addClass('is-cancelled');

        const check = row.createEl('input', {
            type: 'checkbox',
            cls: 'task-list-item-checkbox',
            attr: { 'aria-label': isDone ? 'Mark not done' : 'Complete task' },
        });
        setTaskState(row, check, task.statusSymbol);
        check.addEventListener('click', (e) => {
            e.stopPropagation();
            this.onCheck(row, check, task);
        });

        const content = row.createDiv({ cls: 'ttv-content' });
        const title = displayTitle(task.description) || task.description;
        content.createDiv({ cls: 'ttv-task-title', text: title });

        const meta = content.createDiv({ cls: 'ttv-meta' });
        this.renderPriorityChip(meta, task);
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

    private renderPriorityChip(meta: HTMLElement, task: TaskItem): void {
        const p = PRIORITY_CHIPS[task.priority];
        if (!p) return;
        const chip = meta.createSpan({ cls: `ttv-chip ttv-chip-priority is-${p.tone}` });
        setIcon(chip, p.icon);
        setTooltip(chip, p.label);
    }

    private renderDateChip(meta: HTMLElement, task: TaskItem, today: moment.Moment, isDone: boolean): void {
        if (isDone && task.done) {
            meta.createSpan({ cls: 'ttv-chip ttv-chip-date', text: shortDateLabel(task.done, today) });
            return;
        }
        // Scheduled (when you plan to do it), due (deadline), and a start
        // date only while it is still in the future ("not before").
        if (task.scheduled) this.dateChip(meta, task.scheduled, 'calendar', 'Scheduled', today, false);
        if (task.due) this.dateChip(meta, task.due, 'flag', 'Due', today, true);
        if (task.start && task.start.isAfter(today, 'day')) {
            this.dateChip(meta, task.start, 'play', 'Starts', today, false, 'Starts ');
        }
    }

    private dateChip(
        meta: HTMLElement,
        date: moment.Moment,
        icon: string,
        label: string,
        today: moment.Moment,
        isDeadline: boolean,
        prefix = '',
    ): void {
        const chip = meta.createSpan({ cls: 'ttv-chip ttv-chip-date' });
        if (isDeadline) chip.addClass('is-deadline');
        if (isDeadline && isOverdue(date, today)) chip.addClass('is-overdue');
        else if (date.isSame(today, 'day')) chip.addClass('is-today');
        setIcon(chip.createSpan({ cls: 'ttv-chip-glyph' }), icon);
        chip.createSpan({ text: prefix + shortDateLabel(date, today) });
        setTooltip(chip, `${label} ${date.format('dddd, MMMM D, YYYY')}`);
    }

    private onCheck(row: HTMLElement, check: HTMLInputElement, task: TaskItem): void {
        const key = `${task.path}:${task.lineNumber}`;
        const existing = this.pending.get(key);
        if (existing !== undefined) {
            // Second click during the delay: undo.
            window.clearTimeout(existing);
            this.pending.delete(key);
            row.removeClass('is-completing');
            setTaskState(row, check, task.statusSymbol);
            return;
        }
        row.addClass('is-completing');
        // Show the state it is about to become (checked, or unchecked when un-completing).
        const isChecked = task.statusSymbol !== ' ';
        setTaskState(row, check, isChecked && task.statusType !== 'IN_PROGRESS' ? ' ' : 'x');
        const timer = window.setTimeout(async () => {
            const ok = await this.plugin.toggleTask(task);
            this.pending.delete(key);
            if (ok) {
                // Let the row fold away; the list redraws when Tasks re-reads the note.
                row.addClass('is-leaving');
            } else {
                row.removeClass('is-completing');
                setTaskState(row, check, task.statusSymbol);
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
        menu.addSeparator();
        const hidden = new Set(this.plugin.settings.hiddenStatuses);
        for (const status of this.plugin.tasksSettings.statuses) {
            const current = status.symbol === task.statusSymbol;
            if (hidden.has(status.symbol) && !current) continue;
            menu.addItem((i) =>
                i
                    .setTitle(`${status.name}  [${status.symbol}]`)
                    .setIcon(STATUS_ICONS[status.type] ?? 'circle')
                    .setChecked(current)
                    .onClick(() => {
                        if (!current) void this.plugin.setStatus(task, status);
                    }),
            );
        }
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

const STATUS_ICONS: Record<string, string> = {
    TODO: 'circle',
    DONE: 'circle-check',
    IN_PROGRESS: 'circle-dot',
    CANCELLED: 'circle-slash',
    ON_HOLD: 'circle-pause',
    NON_TASK: 'circle-off',
};

const PRIORITY_CHIPS: Record<number, { icon: string; label: string; tone: string } | undefined> = {
    0: { icon: 'chevrons-up', label: 'Highest priority', tone: 'high' },
    1: { icon: 'chevron-up', label: 'High priority', tone: 'high' },
    2: { icon: 'chevron-up', label: 'Medium priority', tone: 'medium' },
    4: { icon: 'chevron-down', label: 'Low priority', tone: 'low' },
    5: { icon: 'chevrons-down', label: 'Lowest priority', tone: 'low' },
};

/** Mirrors Obsidian's own task markup: data-task on the item and checkbox, checked unless [ ]. */
function setTaskState(row: HTMLElement, check: HTMLInputElement, symbol: string): void {
    const checked = symbol !== ' ';
    row.dataset.task = symbol;
    check.dataset.task = symbol;
    check.checked = checked;
    row.toggleClass('is-checked', checked);
}
