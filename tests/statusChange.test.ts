import { describe, expect, it } from 'vitest';
import { applyStatus, statusesFromSettings, toggleReaches, type StatusOption } from '../src/statusChange';

const S: Record<string, StatusOption> = {
    todo: { symbol: ' ', name: 'Todo', type: 'TODO' },
    done: { symbol: 'x', name: 'Done', type: 'DONE' },
    prog: { symbol: '/', name: 'In Progress', type: 'IN_PROGRESS' },
    canc: { symbol: '-', name: 'Cancelled', type: 'CANCELLED' },
};
const opts = { taskFormat: 'tasksPluginEmoji', setDoneDate: true, setCancelledDate: true, today: '2026-12-03' };

describe('applyStatus', () => {
    it('marks in progress without dates', () => {
        expect(applyStatus('- [ ] a #task 📅 2026-12-10', S.todo, S.prog, opts)).toBe('- [/] a #task 📅 2026-12-10');
    });
    it('cancels with a cancelled date, before a block id', () => {
        expect(applyStatus('  - [ ] a #task ^abc', S.todo, S.canc, opts)).toBe('  - [-] a #task ❌ 2026-12-03 ^abc');
    });
    it('respects the setting to not add cancelled dates', () => {
        expect(applyStatus('- [ ] a', S.todo, S.canc, { ...opts, setCancelledDate: false })).toBe('- [-] a');
    });
    it('removes the done date when leaving done', () => {
        expect(applyStatus('- [x] a ✅ 2026-12-01', S.done, S.prog, opts)).toBe('- [/] a');
    });
    it('removes the cancelled date when un-cancelling', () => {
        expect(applyStatus('- [-] a ❌ 2026-12-01', S.canc, S.todo, opts)).toBe('- [ ] a');
    });
    it('writes dataview fields in dataview format', () => {
        expect(applyStatus('- [ ] a', S.todo, S.done, { ...opts, taskFormat: 'dataview' })).toBe('- [x] a [completion:: 2026-12-03]');
        expect(applyStatus('- [x] a [completion:: 2026-12-01]', S.done, S.todo, { ...opts, taskFormat: 'dataview' })).toBe('- [ ] a');
    });
    it('handles numbered and quoted tasks', () => {
        expect(applyStatus('> 1. [ ] a', S.todo, S.prog, opts)).toBe('> 1. [/] a');
    });
    it('rejects non-task lines', () => {
        expect(() => applyStatus('just text', S.todo, S.done, opts)).toThrow();
    });
});

describe('toggleReaches', () => {
    it('detects the target in a recurring result', () => {
        expect(toggleReaches('- [ ] a 📅 2026-12-04\n- [x] a ✅ 2026-12-03', S.done)).toBe(true);
        expect(toggleReaches('- [x] a', S.prog)).toBe(false);
    });
});

describe('statusesFromSettings', () => {
    it('dedupes by symbol and falls back to defaults', () => {
        const list = statusesFromSettings({
            coreStatuses: [S.todo, S.done],
            customStatuses: [S.prog, S.canc, { symbol: ' ', name: 'To Do', type: 'TODO' }],
        });
        expect(list.map((s) => s.symbol)).toEqual([' ', 'x', '/', '-']);
        expect(statusesFromSettings(undefined).length).toBe(4);
    });
});
