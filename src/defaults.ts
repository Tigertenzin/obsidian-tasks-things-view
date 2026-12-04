/** Default views and upgrades of saved views. Pure, so it is unit-tested. */
import type { GroupBy } from './grouping';
import { DEFAULT_REMINDER_FILTERS, type ReminderFilter } from './reminders';

export interface ViewConfig {
    id: string;
    name: string;
    /** Lucide icon name, as used across Obsidian (e.g. "star", "calendar"). */
    icon: string;
    /** A Tasks query: exactly what you would write in a ```tasks block. */
    query: string;
    groupBy: GroupBy;
    /**
     * Which Apple Reminders the view adds (macOS). Unset means the default for
     * the view's id (see DEFAULT_REMINDER_FILTERS), so views saved before
     * reminders existed get them too.
     */
    reminders?: ReminderFilter;
}

export function reminderFilterFor(view: ViewConfig): ReminderFilter {
    return view.reminders ?? DEFAULT_REMINDER_FILTERS[view.id] ?? 'none';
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
        // Every open task with a due date, grouped by that date.
        query: 'not done\nhas due date\nsort by due\nsort by priority',
        groupBy: 'dueDate',
    },
    {
        id: 'anytime',
        name: 'Anytime',
        icon: 'layers',
        // No start date and no due date.
        query: 'not done\nno start date\nno due date\nsort by priority',
        groupBy: 'note',
    },
    {
        id: 'logbook',
        name: 'Logbook',
        icon: 'archive',
        // Completed tasks (not cancelled), most recently completed first.
        query: 'status.type is DONE\nsort by done reverse\nlimit 100',
        groupBy: 'doneDate',
    },
];

/**
 * Earlier default queries, by view id. A saved view still using one of these
 * unchanged is upgraded to the current default; edited views are left alone.
 */
export const PREVIOUS_DEFAULT_QUERIES: Record<string, string[]> = {
    today: ['not done\nhappens before tomorrow\nsort by priority\nsort by happens'],
    upcoming: [
        'not done\nhappens after today\nsort by happens\nsort by priority',
        'not done\n(scheduled after today) OR (due after today) OR (start after today)\n(no scheduled date) OR (scheduled after today)\n(no due date) OR (due after today)\nsort by priority',
    ],
    logbook: ['done\ndone after 14 days ago\nsort by done reverse'],
    anytime: [
        'not done\nno happens date\nsort by priority',
        'not done\nno scheduled date\nno due date\n(no start date) OR (start before tomorrow)\nsort by priority',
    ],
};

/** Earlier default grouping, by view id; upgraded along with the query. */
const PREVIOUS_DEFAULT_GROUP_BY: Record<string, GroupBy> = { upcoming: 'date' };

export function upgradeDefaultQueries(views: ViewConfig[]): boolean {
    let changed = false;
    for (const view of views) {
        const current = DEFAULT_VIEWS.find((d) => d.id === view.id);
        if (current && PREVIOUS_DEFAULT_QUERIES[view.id]?.includes(view.query)) {
            view.query = current.query;
            if (view.groupBy === (PREVIOUS_DEFAULT_GROUP_BY[view.id] ?? current.groupBy)) view.groupBy = current.groupBy;
            changed = true;
        }
    }
    return changed;
}

