/**
 * Grouping, date labels and text clean-up. Pure logic (moment objects are
 * passed in), so it is unit-tested without Obsidian.
 */
import type { moment } from 'obsidian';
import type { TaskItem } from './tasksAdapter';

type Moment = moment.Moment;

export type GroupBy = 'none' | 'dueDate' | 'date' | 'note' | 'heading' | 'priority' | 'tag' | 'doneDate';

export const GROUP_BY_LABELS: Record<GroupBy, string> = {
    none: 'No grouping',
    dueDate: 'Due date (Overdue, Today, Tomorrow…)',
    date: 'Scheduled or due date, whichever is first',
    note: 'Note',
    heading: 'Note and heading',
    priority: 'Priority',
    tag: 'First tag',
    doneDate: 'Completion date',
};

export interface TaskGroup {
    key: string;
    title: string;
    /** Extra style hint, e.g. 'overdue'. */
    tone?: 'overdue' | 'today';
    tasks: TaskItem[];
}

const PRIORITY_TITLES = ['Highest priority', 'High priority', 'Medium priority', 'Normal', 'Low priority', 'Lowest priority'];

/**
 * The date a task is planned for, Things-style: the earlier of its scheduled
 * and due dates. A start date ("not before") is only used when there is
 * neither, so an early start date doesn't pull a task into Today.
 */
export function whenDate(task: TaskItem): Moment | null {
    const planned = [task.scheduled, task.due].filter((d): d is Moment => d !== null);
    if (planned.length) return planned.reduce((a, b) => (b.isBefore(a) ? b : a));
    return task.start;
}

export function noteName(path: string): string {
    const file = path.split('/').pop() ?? path;
    return file.replace(/\.md$/i, '');
}

/** Where a task lives: its note's name, or "Reminders · List" for an Apple Reminder. */
export function sourceName(task: TaskItem): string {
    return task.reminder ? `Reminders · ${task.reminder.listTitle}` : noteName(task.path);
}

/** Grouping key for a task's source: one group per note, or per Reminders list. */
function sourceKey(task: TaskItem): string {
    return task.reminder ? `reminders://list/${task.reminder.listId}` : task.path;
}

/**
 * Groups tasks while keeping the order Tasks returned (its sort order).
 * `extraDays` (for date groupings) adds empty groups for those days, so a day
 * with calendar events but no tasks still gets its header.
 */
export function groupTasks(tasks: TaskItem[], groupBy: GroupBy, today: Moment, extraDays: readonly Moment[] = []): TaskGroup[] {
    if (groupBy === 'none') return tasks.length ? [{ key: 'all', title: '', tasks }] : [];

    const groups = new Map<string, TaskGroup & { order: number }>();
    for (const task of tasks) {
        const { key, title, order, tone } = groupKey(task, groupBy, today);
        let group = groups.get(key);
        if (!group) {
            group = { key, title, order, tone, tasks: [] };
            groups.set(key, group);
        }
        group.tasks.push(task);
    }
    if (groupBy === 'date' || groupBy === 'dueDate') {
        for (const day of extraDays) {
            const bucket = dateBucket(day, today);
            if (!groups.has(bucket.key)) groups.set(bucket.key, { ...bucket, tasks: [] });
        }
    }
    // Date-like groups sort by their order; others keep first-seen order.
    const list = [...groups.values()];
    if (groupBy === 'date' || groupBy === 'dueDate' || groupBy === 'priority' || groupBy === 'doneDate') {
        list.sort((a, b) => a.order - b.order);
    }
    return list.map(({ order: _order, ...g }) => g);
}

function groupKey(
    task: TaskItem,
    groupBy: GroupBy,
    today: Moment,
): { key: string; title: string; order: number; tone?: TaskGroup['tone'] } {
    switch (groupBy) {
        case 'note':
            return { key: sourceKey(task), title: sourceName(task), order: 0 };
        case 'heading': {
            const title = task.heading ? `${sourceName(task)} › ${task.heading}` : sourceName(task);
            return { key: `${sourceKey(task)}#${task.heading ?? ''}`, title, order: 0 };
        }
        case 'priority':
            return { key: `p${task.priority}`, title: PRIORITY_TITLES[task.priority], order: task.priority };
        case 'tag': {
            const tag = task.tags[0];
            return tag ? { key: tag, title: tag, order: 0 } : { key: '~none', title: 'No tag', order: 0 };
        }
        case 'doneDate': {
            const d = task.done;
            if (!d) return { key: '~none', title: 'No completion date', order: Number.MAX_SAFE_INTEGER };
            const day = d.clone().startOf('day');
            return { key: day.format('YYYY-MM-DD'), title: relativeDayTitle(day, today), order: -day.valueOf() };
        }
        case 'dueDate':
            return dateBucket(task.due, today);
        case 'date':
        default:
            return dateBucket(whenDate(task), today);
    }
}

/** Things-style buckets: Overdue, Today, Tomorrow, the next weekdays, then months. */
export function dateBucket(
    date: Moment | null,
    today: Moment,
): { key: string; title: string; order: number; tone?: TaskGroup['tone'] } {
    if (!date) return { key: '~none', title: 'No date', order: Number.MAX_SAFE_INTEGER };
    const start = today.clone().startOf('day');
    const day = date.clone().startOf('day');
    const diff = day.diff(start, 'days');
    if (diff < 0) return { key: 'overdue', title: 'Overdue', order: -1, tone: 'overdue' };
    if (diff === 0) return { key: 'today', title: 'Today', order: 0, tone: 'today' };
    if (diff === 1) return { key: 'tomorrow', title: 'Tomorrow', order: 1 };
    if (diff < 7) return { key: day.format('YYYY-MM-DD'), title: day.format('dddd'), order: diff };
    const month = day.clone().startOf('month');
    const title = month.year() === start.year() ? month.format('MMMM') : month.format('MMMM YYYY');
    return { key: month.format('YYYY-MM'), title, order: 1000 + month.diff(start.clone().startOf('month'), 'months') };
}

function relativeDayTitle(day: Moment, today: Moment): string {
    const diff = day.diff(today.clone().startOf('day'), 'days');
    if (diff === 0) return 'Today';
    if (diff === -1) return 'Yesterday';
    if (diff > -7 && diff < 0) return day.format('dddd');
    return day.year() === today.year() ? day.format('ddd, MMM D') : day.format('MMM D, YYYY');
}

/** Short label for a date chip: Today, Tomorrow, Fri, Mar 4, Mar 4 2027. */
export function shortDateLabel(date: Moment, today: Moment): string {
    const diff = date.clone().startOf('day').diff(today.clone().startOf('day'), 'days');
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Tomorrow';
    if (diff === -1) return 'Yesterday';
    if (diff > 1 && diff < 7) return date.format('ddd');
    return date.year() === today.year() ? date.format('MMM D') : date.format('MMM D, YYYY');
}

export function isOverdue(date: Moment | null, today: Moment): boolean {
    return !!date && date.clone().startOf('day').isBefore(today.clone().startOf('day'));
}

/**
 * Turns a task description into display text: removes tags (shown as chips
 * instead) and simplifies Markdown links to their visible text.
 */
export function displayTitle(description: string): string {
    return description
        .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
        .replace(/\[\[([^\]]+)\]\]/g, (_m, target: string) => (target.split('#').pop() ?? target).split('/').pop() ?? target)
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/(^|\s)#[^\s#,.;:!?()[\]{}"']+/gu, '$1')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

/** Tags to show as chips, minus hidden ones (case-insensitive). */
export function visibleTags(tags: readonly string[], hidden: readonly string[]): string[] {
    const hiddenSet = new Set(hidden.map((t) => normalizeTag(t)).filter(Boolean));
    return tags.filter((t) => !hiddenSet.has(normalizeTag(t)));
}

export function normalizeTag(tag: string): string {
    const t = tag.trim().toLowerCase();
    if (!t) return '';
    return t.startsWith('#') ? t : `#${t}`;
}
