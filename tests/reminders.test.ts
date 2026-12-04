import moment from 'moment';
import { describe, expect, it } from 'vitest';
import {
    compareVersions,
    filterReminders,
    mergeReminderTasks,
    priorityChoice,
    priorityRank,
    reminderToTask,
    reminderToTaskLine,
    type Reminder,
} from '../src/reminders';
import { groupTasks, sourceName } from '../src/grouping';
import { reminderFilterFor } from '../src/defaults';
import type { TaskItem } from '../src/tasksAdapter';

const m = (input: string, format?: string, strict?: boolean) => moment(input, format, strict);
const TODAY = '2026-12-04';

function rem(partial: Partial<Reminder>): Reminder {
    return {
        id: partial.id ?? Math.random().toString(36), externalId: '', title: 'r', notes: '', listId: 'L1', listTitle: 'Chores',
        listColor: '#FF0000', completed: false, priority: 0, ...partial,
    };
}

describe('priorities', () => {
    it('maps EventKit priorities to sidebar ranks', () => {
        expect([0, 1, 4, 5, 6, 9].map(priorityRank)).toEqual([3, 1, 1, 2, 4, 4]);
        expect([0, 3, 5, 7].map(priorityChoice)).toEqual([0, 1, 5, 9]);
    });
});

describe('reminderToTask', () => {
    it('parses dates, times and completion', () => {
        const t = reminderToTask(rem({ dueDate: '2026-12-05', dueTime: '14:30', recurrence: 'every week' }), m);
        expect(t.due?.format('YYYY-MM-DD HH:mm')).toBe('2026-12-05 14:30');
        expect(t.statusSymbol).toBe(' ');
        expect(t.recurrence).toBe('every week');
        expect(t.path.startsWith('reminders://')).toBe(true);
        const done = reminderToTask(rem({ completed: true, completionDate: '2026-12-03T10:00:00Z' }), m);
        expect(done.statusType).toBe('DONE');
        expect(done.done?.isValid()).toBe(true);
    });
    it('names its source after the list', () => {
        expect(sourceName(reminderToTask(rem({}), m))).toBe('Reminders · Chores');
    });
});

describe('filterReminders', () => {
    const all = [
        rem({ id: 'overdue', dueDate: '2026-12-01' }),
        rem({ id: 'today', dueDate: TODAY, priority: 1 }),
        rem({ id: 'later', dueDate: '2026-12-20' }),
        rem({ id: 'nodate' }),
        rem({ id: 'hidden', listId: 'L2', dueDate: TODAY }),
        rem({ id: 'done1', completed: true, completionDate: '2026-12-02T08:00:00Z' }),
        rem({ id: 'done2', completed: true, completionDate: '2026-12-03T08:00:00Z' }),
    ];
    const ids = (filter: Parameters<typeof filterReminders>[1]) => filterReminders(all, filter, ['L2'], TODAY).map((r) => r.id);

    it('matches the default views', () => {
        expect(ids('today')).toEqual(['today', 'overdue']); // priority first
        expect(ids('upcoming')).toEqual(['overdue', 'today', 'later']);
        expect(ids('anytime')).toEqual(['nodate']);
        expect(ids('logbook')).toEqual(['done2', 'done1']);
        expect(ids('none')).toEqual([]);
        expect(ids('open')).toHaveLength(4);
    });
});

describe('views', () => {
    it('defaults reminders by view id', () => {
        const base = { name: '', icon: '', query: '', groupBy: 'none' as const };
        expect(reminderFilterFor({ ...base, id: 'today' })).toBe('today');
        expect(reminderFilterFor({ ...base, id: 'view-x' })).toBe('none');
        expect(reminderFilterFor({ ...base, id: 'today', reminders: 'none' })).toBe('none');
    });

    it('groups reminders by list next to notes', () => {
        const note: TaskItem = {
            path: 'Projects/Home.md', lineNumber: 0, originalMarkdown: '- [ ] x', description: 'x', heading: null,
            statusType: 'TODO', statusSymbol: ' ', priority: 3, due: null, scheduled: null, start: null, done: null, recurrence: '', tags: [],
        };
        const tasks = mergeReminderTasks([note], [reminderToTask(rem({}), m), reminderToTask(rem({}), m)], 'today');
        expect(groupTasks(tasks, 'note', moment(TODAY)).map((g) => [g.title, g.tasks.length])).toEqual([
            ['Home', 1],
            ['Reminders · Chores', 2],
        ]);
    });

    it('interleaves the Logbook by completion time', () => {
        const note = (day: string): TaskItem => ({
            path: 'a.md', lineNumber: 0, originalMarkdown: '', description: day, heading: null, statusType: 'DONE', statusSymbol: 'x',
            priority: 3, due: null, scheduled: null, start: null, done: moment(day), recurrence: '', tags: [],
        });
        const r = reminderToTask(rem({ title: 'r', completed: true, completionDate: '2026-12-03T12:00:00Z' }), m);
        const merged = mergeReminderTasks([note('2026-12-04'), note('2026-12-01')], [r], 'logbook');
        expect(merged.map((t) => t.description)).toEqual(['2026-12-04', 'r', '2026-12-01']);
    });
});

describe('compareVersions', () => {
    it('compares dotted versions numerically', () => {
        expect(compareVersions('0.4.0', '0.10.0')).toBe(-1);
        expect(compareVersions('1.0', '1.0.0')).toBe(0);
        expect(compareVersions('0.4.1', '0.4.0')).toBe(1);
    });
});

describe('reminderToTaskLine', () => {
    const emoji = { taskFormat: 'tasksPluginEmoji', globalFilter: '#task' };
    it('writes Tasks emoji fields in order', () => {
        const r = rem({ title: 'Pay  rent', priority: 1, recurrence: 'every month', dueDate: '2026-12-31' });
        expect(reminderToTaskLine(r, emoji)).toBe('- [ ] Pay rent #task ⏫ 🔁 every month 📅 2026-12-31');
    });
    it('keeps time, notes and link on indented lines', () => {
        const r = rem({ title: 'Call', dueDate: '2026-12-05', dueTime: '18:30', notes: 'line one\n\nline two', url: 'https://x.y' });
        expect(reminderToTaskLine(r, emoji).split('\n')).toEqual([
            '- [ ] Call #task 📅 2026-12-05',
            '\t- Due at 18:30',
            '\t- line one',
            '\t- line two',
            '\t- https://x.y',
        ]);
    });
    it('writes Dataview fields and skips an empty or present global filter', () => {
        const r = rem({ title: 'Buy #task milk', priority: 9, dueDate: '2026-12-05' });
        expect(reminderToTaskLine(r, { taskFormat: 'dataview', globalFilter: '#task' })).toBe(
            '- [ ] Buy #task milk  [priority:: low]  [due:: 2026-12-05]',
        );
        expect(reminderToTaskLine(rem({ title: 'Plain' }), { taskFormat: 'tasksPluginEmoji', globalFilter: '' })).toBe('- [ ] Plain');
    });
});
