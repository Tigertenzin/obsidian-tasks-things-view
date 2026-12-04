/**
 * Apple Reminders as sidebar tasks. Pure logic (moment is passed in), so it
 * is unit-tested without Obsidian or the helper app.
 */
import type { moment } from 'obsidian';
import type { PriorityRank, TaskItem } from './tasksAdapter';

type Moment = moment.Moment;
type MomentFn = (input: string, format?: string, strict?: boolean) => Moment;

/** A reminder as the helper app sends it (see helper/Sources/ReminderStore.swift). */
export interface Reminder {
    id: string;
    externalId: string;
    title: string;
    notes: string;
    listId: string;
    listTitle: string;
    listColor: string;
    completed: boolean;
    /** ISO date-time. */
    completionDate?: string;
    /** YYYY-MM-DD */
    dueDate?: string;
    /** HH:mm, for reminders with a time. */
    dueTime?: string;
    /** EventKit priority: 0 none, 1–4 high, 5 medium, 6–9 low. */
    priority: number;
    recurrence?: string;
    url?: string;
}

export interface ReminderList {
    id: string;
    title: string;
    color: string;
    source: string;
    writable: boolean;
    isDefault: boolean;
}

/** Which reminders a view shows. */
export type ReminderFilter = 'none' | 'today' | 'upcoming' | 'anytime' | 'open' | 'logbook';

export const REMINDER_FILTER_LABELS: Record<ReminderFilter, string> = {
    none: 'None',
    today: 'Due by today',
    upcoming: 'With a due date',
    anytime: 'Without a due date',
    open: 'All open reminders',
    logbook: 'Recently completed',
};

/** What the default views show, by view id. Other views show none until set. */
export const DEFAULT_REMINDER_FILTERS: Record<string, ReminderFilter> = {
    today: 'today',
    upcoming: 'upcoming',
    anytime: 'anytime',
    logbook: 'logbook',
};

/** Completed reminders are fetched back this far (for the Logbook). */
export const COMPLETED_DAYS = 90;
/** The Logbook shows at most this many completed reminders, like its Tasks query. */
export const LOGBOOK_LIMIT = 100;

/** Priority choices in the edit dialog, with the value the Reminders app uses. */
export const PRIORITY_CHOICES = [
    { label: 'None', value: 0 },
    { label: 'Low', value: 9 },
    { label: 'Medium', value: 5 },
    { label: 'High', value: 1 },
] as const;

/** EventKit priority → the sidebar's rank (1 high, 2 medium, 3 none, 4 low). */
export function priorityRank(priority: number): PriorityRank {
    if (priority >= 1 && priority <= 4) return 1;
    if (priority === 5) return 2;
    if (priority >= 6 && priority <= 9) return 4;
    return 3;
}

/** Snaps any EventKit priority to one of PRIORITY_CHOICES. */
export function priorityChoice(priority: number): number {
    const rank = priorityRank(priority);
    return rank === 1 ? 1 : rank === 2 ? 5 : rank === 4 ? 9 : 0;
}

/** The pseudo path that marks a sidebar task as a reminder. */
export const REMINDER_PATH_PREFIX = 'reminders://';

export function isReminderTask(task: TaskItem): boolean {
    return task.reminder !== undefined;
}

export function reminderToTask(r: Reminder, m: MomentFn): TaskItem {
    const due = r.dueDate ? m(r.dueTime ? `${r.dueDate} ${r.dueTime}` : r.dueDate, r.dueTime ? 'YYYY-MM-DD HH:mm' : 'YYYY-MM-DD', true) : null;
    const done = r.completionDate ? m(r.completionDate) : null; // ISO 8601, read as local time
    return {
        path: `${REMINDER_PATH_PREFIX}${r.id}`,
        lineNumber: -1,
        originalMarkdown: '',
        description: r.title,
        heading: null,
        statusType: r.completed ? 'DONE' : 'TODO',
        statusSymbol: r.completed ? 'x' : ' ',
        priority: priorityRank(r.priority),
        due: due && due.isValid() ? due : null,
        scheduled: null,
        start: null,
        done: done && done.isValid() ? done : null,
        recurrence: r.recurrence ?? '',
        tags: [],
        reminder: r,
    };
}

/** The reminders a view shows, already sorted the way the view sorts tasks. */
export function filterReminders(all: readonly Reminder[], filter: ReminderFilter, hiddenLists: readonly string[], today: string): Reminder[] {
    if (filter === 'none') return [];
    const hidden = new Set(hiddenLists);
    const visible = all.filter((r) => !hidden.has(r.listId));
    const open = visible.filter((r) => !r.completed);
    switch (filter) {
        case 'today':
            return sortOpen(open.filter((r) => r.dueDate !== undefined && r.dueDate <= today), 'priority');
        case 'upcoming':
            return sortOpen(open.filter((r) => r.dueDate !== undefined), 'due');
        case 'anytime':
            return sortOpen(open.filter((r) => r.dueDate === undefined), 'priority');
        case 'open':
            return sortOpen(open, 'due');
        case 'logbook':
            return visible
                .filter((r) => r.completed)
                .sort((a, b) => (b.completionDate ?? '').localeCompare(a.completionDate ?? ''))
                .slice(0, LOGBOOK_LIMIT);
    }
}

function dueKey(r: Reminder): string {
    return r.dueDate ? `${r.dueDate} ${r.dueTime ?? '99:99'}` : '9999';
}

function sortOpen(list: Reminder[], first: 'priority' | 'due'): Reminder[] {
    const byPriority = (a: Reminder, b: Reminder) => priorityRank(a.priority) - priorityRank(b.priority);
    const byDue = (a: Reminder, b: Reminder) => dueKey(a).localeCompare(dueKey(b));
    const byTitle = (a: Reminder, b: Reminder) => a.title.localeCompare(b.title);
    return [...list].sort((a, b) =>
        first === 'priority' ? byPriority(a, b) || byDue(a, b) || byTitle(a, b) : byDue(a, b) || byPriority(a, b) || byTitle(a, b),
    );
}

/**
 * Adds a view's reminders to its Tasks results. The Logbook interleaves them
 * by completion time; other views list reminders after the notes' tasks
 * (grouping then sorts date groups and keeps each list together).
 */
export function mergeReminderTasks(tasks: TaskItem[], reminders: TaskItem[], filter: ReminderFilter): TaskItem[] {
    if (!reminders.length) return tasks;
    if (filter !== 'logbook') return [...tasks, ...reminders];
    const time = (t: TaskItem) => t.done?.valueOf() ?? 0;
    // Tasks' done dates have no time: count them as the end of that day.
    const key = (t: TaskItem) => (t.reminder ? time(t) : t.done ? t.done.clone().endOf('day').valueOf() : 0);
    return [...tasks, ...reminders].sort((a, b) => key(b) - key(a));
}

/** Numeric dotted-version comparison: -1, 0 or 1. */
export function compareVersions(a: string, b: string): number {
    const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
    const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (d) return d < 0 ? -1 : 1;
    }
    return 0;
}

export interface TaskLineOptions {
    /** Tasks' task format: 'dataview' writes [due:: …] fields; anything else writes emoji. */
    taskFormat: string;
    /** Tasks' global filter (e.g. #task), added so Tasks picks the task up. */
    globalFilter: string;
}

const PRIORITY_FIELDS: Record<number, { emoji: string; name: string } | undefined> = {
    1: { emoji: '⏫', name: 'high' },
    2: { emoji: '🔼', name: 'medium' },
    4: { emoji: '🔽', name: 'low' },
};

/**
 * A Tasks line for a reminder being moved into a note, in Tasks' field order:
 * description, priority, recurrence, due. Tasks has no due times, and the
 * reminder's notes have no field, so both go on indented lines underneath.
 */
export function reminderToTaskLine(r: Reminder, opts: TaskLineOptions): string {
    let description = r.title.replace(/\s+/g, ' ').trim() || 'Untitled reminder';
    const filter = opts.globalFilter.trim();
    if (filter && !description.split(' ').includes(filter)) description += ` ${filter}`;

    const dataview = opts.taskFormat === 'dataview';
    const fields: string[] = [];
    const priority = PRIORITY_FIELDS[priorityRank(r.priority)];
    if (priority) fields.push(dataview ? `[priority:: ${priority.name}]` : priority.emoji);
    if (r.recurrence) fields.push(dataview ? `[repeat:: ${r.recurrence}]` : `🔁 ${r.recurrence}`);
    if (r.dueDate) fields.push(dataview ? `[due:: ${r.dueDate}]` : `📅 ${r.dueDate}`);

    const lines = [`- [ ] ${[description, ...fields].join(dataview ? '  ' : ' ')}`];
    const extra: string[] = [];
    if (r.dueTime) extra.push(`Due at ${r.dueTime}`);
    for (const note of r.notes.split(/\r?\n/)) if (note.trim()) extra.push(note.trim());
    if (r.url && !r.notes.includes(r.url)) extra.push(r.url);
    for (const text of extra) lines.push(`\t- ${text}`);
    return lines.join('\n');
}
