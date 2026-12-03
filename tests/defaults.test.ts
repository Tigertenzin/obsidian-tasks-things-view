import { describe, expect, it } from 'vitest';
import { DEFAULT_VIEWS, upgradeDefaultQueries, type ViewConfig } from '../src/defaults';

const v020: ViewConfig[] = [
    { id: 'upcoming', name: 'Upcoming', icon: 'calendar-days', groupBy: 'date', query: 'not done\n(scheduled after today) OR (due after today) OR (start after today)\n(no scheduled date) OR (scheduled after today)\n(no due date) OR (due after today)\nsort by priority' },
    { id: 'anytime', name: 'Anytime', icon: 'layers', groupBy: 'note', query: 'not done\nno scheduled date\nno due date\n(no start date) OR (start before tomorrow)\nsort by priority' },
    { id: 'mine', name: 'Mine', icon: 'list', groupBy: 'none', query: 'not done' },
];

describe('upgradeDefaultQueries', () => {
    it('upgrades untouched 0.2.0 defaults, including grouping, and leaves custom views alone', () => {
        const views = structuredClone(v020);
        expect(upgradeDefaultQueries(views)).toBe(true);
        expect(views[0].query).toBe(DEFAULT_VIEWS.find((d) => d.id === 'upcoming')!.query);
        expect(views[0].groupBy).toBe('dueDate');
        expect(views[1].query).toBe('not done\nno start date\nno due date\nsort by priority');
        expect(views[2].query).toBe('not done');
    });
    it('keeps an edited default', () => {
        const views = structuredClone(v020);
        views[1].query += '\nlimit 5';
        upgradeDefaultQueries(views);
        expect(views[1].query.endsWith('limit 5')).toBe(true);
    });
    it('upgrades the 0.3.0 Logbook', () => {
        const views: ViewConfig[] = [{ id: 'logbook', name: 'Logbook', icon: 'archive', groupBy: 'doneDate', query: 'done\ndone after 14 days ago\nsort by done reverse' }];
        expect(upgradeDefaultQueries(views)).toBe(true);
        expect(views[0].query).toBe('status.type is DONE\nsort by done reverse\nlimit 100');
        expect(views[0].groupBy).toBe('doneDate');
    });
});
