import moment from 'moment';
import { describe, expect, it } from 'vitest';
import { dateBucket, displayTitle, groupTasks, shortDateLabel, visibleTags } from '../src/grouping';
import { normalizePriority, normalizeTask, type TaskItem } from '../src/tasksAdapter';

const today = moment('2026-12-03'); // a Thursday

function task(partial: Partial<TaskItem>): TaskItem {
    return {
        path: 'Projects/Home.md', lineNumber: 0, originalMarkdown: '- [ ] x', description: 'x', heading: null,
        statusType: 'TODO', statusSymbol: ' ', priority: 3, due: null, scheduled: null, start: null, done: null,
        recurrence: '', tags: [], ...partial,
    };
}

describe('dates', () => {
    it('buckets like Things', () => {
        expect(dateBucket(moment('2026-12-01'), today).title).toBe('Overdue');
        expect(dateBucket(moment('2026-12-03'), today).title).toBe('Today');
        expect(dateBucket(moment('2026-12-04'), today).title).toBe('Tomorrow');
        expect(dateBucket(moment('2026-12-07'), today).title).toBe('Monday');
        expect(dateBucket(moment('2026-12-20'), today).title).toBe('December');
        expect(dateBucket(moment('2027-02-01'), today).title).toBe('February 2027');
        expect(dateBucket(null, today).title).toBe('No date');
    });
    it('labels chips', () => {
        expect(shortDateLabel(moment('2026-12-03'), today)).toBe('Today');
        expect(shortDateLabel(moment('2026-12-05'), today)).toBe('Sat');
        expect(shortDateLabel(moment('2026-12-25'), today)).toBe('Dec 25');
        expect(shortDateLabel(moment('2027-01-02'), today)).toBe('Jan 2, 2027');
    });
});

describe('groupTasks', () => {
    it('orders date groups and uses the earliest happens date', () => {
        const groups = groupTasks(
            [
                task({ description: 'later', due: moment('2026-12-20') }),
                task({ description: 'overdue', due: moment('2026-12-10'), scheduled: moment('2026-11-30') }),
                task({ description: 'tomorrow', start: moment('2026-12-04') }),
            ],
            'date',
            today,
        );
        expect(groups.map((g) => g.title)).toEqual(['Overdue', 'Tomorrow', 'December']);
    });
    it('groups by note in first-seen order', () => {
        const groups = groupTasks([task({ path: 'b.md' }), task({ path: 'a.md' }), task({ path: 'b.md' })], 'note', today);
        expect(groups.map((g) => [g.title, g.tasks.length])).toEqual([['b', 2], ['a', 1]]);
    });
});

describe('text', () => {
    it('cleans titles', () => {
        expect(displayTitle('Call [[People/Ana|Ana]] about #work/plan [site](https://x.y) #task')).toBe('Call Ana about site');
        expect(displayTitle('Read [[Book#Chapter 2]]')).toBe('Read Chapter 2');
        expect(displayTitle('See [[People/Ana]]')).toBe('See Ana');
        expect(displayTitle('Learn C# basics')).toBe('Learn C# basics');
    });
    it('hides tags case-insensitively', () => {
        expect(visibleTags(['#task', '#Work'], ['task', '#work'])).toEqual([]);
    });
});

describe('normalize Tasks objects', () => {
    it('accepts both priority encodings', () => {
        expect(normalizePriority('1')).toBe(1);
        expect(normalizePriority('High')).toBe(1);
        expect(normalizePriority(undefined)).toBe(3);
    });
    it('reads a ReadOnlyTask-shaped object and ignores junk', () => {
        const m = moment('2026-12-05');
        const t = normalizeTask({
            path: 'a.md', lineNumber: 4, originalMarkdown: '- [ ] hi', description: 'hi',
            status: { type: 'IN_PROGRESS', symbol: '/' }, priority: '2', due: { moment: m }, scheduled: { moment: null },
            tags: ['#a', 3], recurrenceRule: 'every day', precedingHeader: 'H',
        });
        expect(t?.statusType).toBe('IN_PROGRESS');
        expect(t?.due?.format('YYYY-MM-DD')).toBe('2026-12-05');
        expect(t?.scheduled).toBeNull();
        expect(t?.tags).toEqual(['#a']);
        expect(normalizeTask({ nope: true })).toBeNull();
    });
});

describe('when date (Today/Upcoming placement)', () => {
    it('an early start date does not make a task due today', () => {
        const t = task({ start: moment('2026-11-20'), due: moment('2026-12-10') });
        expect(groupTasks([t], 'date', today)[0].title).toBe('December');
    });
    it('scheduled wins over a later due date', () => {
        const t = task({ scheduled: moment('2026-12-03'), due: moment('2026-12-10') });
        expect(groupTasks([t], 'date', today)[0].title).toBe('Today');
    });
});

describe('due date grouping', () => {
    it('groups by due date only', () => {
        const groups = groupTasks(
            [task({ due: moment('2026-12-01') }), task({ scheduled: moment('2026-12-03'), due: moment('2026-12-04') })],
            'dueDate',
            today,
        );
        expect(groups.map((g) => g.title)).toEqual(['Overdue', 'Tomorrow']);
    });
});
