import { describe, expect, it } from 'vitest';
import { appendTaskLine, replaceTaskLine } from '../src/lineWriter';

const note = ['# Note', '- [ ] one #task', '- [ ] two #task', '    - [ ] nested #task', ''].join('\n');

describe('replaceTaskLine', () => {
    it('replaces the line at the expected position', () => {
        const r = replaceTaskLine(note, { lineNumber: 1, originalMarkdown: '- [ ] one #task' }, '- [x] one #task ✅ 2026-12-03');
        expect(r).toEqual({ ok: true, content: note.replace('- [ ] one #task', '- [x] one #task ✅ 2026-12-03') });
    });

    it('finds the line if it moved', () => {
        const moved = 'intro\n' + note;
        const r = replaceTaskLine(moved, { lineNumber: 2, originalMarkdown: '- [ ] two #task' }, '- [x] two #task');
        expect(r.ok && r.content.split('\n')[3]).toBe('- [x] two #task');
    });

    it('refuses when the task is gone', () => {
        const r = replaceTaskLine(note, { lineNumber: 1, originalMarkdown: '- [ ] three #task' }, 'x');
        expect(r.ok).toBe(false);
    });

    it('refuses an ambiguous moved duplicate', () => {
        const dup = 'a\n- [ ] same\n- [ ] same';
        expect(replaceTaskLine(dup, { lineNumber: 0, originalMarkdown: '- [ ] same' }, 'x').ok).toBe(false);
    });

    it('uses the exact line even when duplicates exist', () => {
        const dup = 'a\n- [ ] same\n- [ ] same';
        const r = replaceTaskLine(dup, { lineNumber: 2, originalMarkdown: '- [ ] same' }, '- [x] same');
        expect(r.ok && r.content).toBe('a\n- [ ] same\n- [x] same');
    });

    it('inserts both lines for a recurring task and keeps indentation', () => {
        const r = replaceTaskLine(
            note,
            { lineNumber: 3, originalMarkdown: '    - [ ] nested #task' },
            '    - [ ] nested #task 🔁 every day 📅 2026-12-04\n    - [x] nested #task 🔁 every day 📅 2026-12-03',
        );
        expect(r.ok && r.content.split('\n').slice(3, 5)).toEqual([
            '    - [ ] nested #task 🔁 every day 📅 2026-12-04',
            '    - [x] nested #task 🔁 every day 📅 2026-12-03',
        ]);
    });

    it('re-applies indentation that the edit modal dropped', () => {
        const r = replaceTaskLine(note, { lineNumber: 3, originalMarkdown: '    - [ ] nested #task' }, '- [ ] renamed #task');
        expect(r.ok && r.content.split('\n')[3]).toBe('    - [ ] renamed #task');
    });

    it('preserves CRLF line endings', () => {
        const crlf = note.replace(/\n/g, '\r\n');
        const r = replaceTaskLine(crlf, { lineNumber: 1, originalMarkdown: '- [ ] one #task' }, '- [x] one #task');
        expect(r.ok && r.content).toBe(crlf.replace('- [ ] one', '- [x] one'));
    });
});

describe('appendTaskLine', () => {
    it('appends to the end of the note', () => {
        expect(appendTaskLine('# Inbox\n- [ ] a\n\n', '- [ ] b', '')).toBe('# Inbox\n- [ ] a\n- [ ] b\n');
    });
    it('works on an empty note', () => {
        expect(appendTaskLine('', '- [ ] b', '')).toBe('- [ ] b\n');
    });
    it('inserts at the end of a heading section', () => {
        const c = '# Inbox\n## Tasks\n- [ ] a\n\n## Notes\ntext';
        expect(appendTaskLine(c, '- [ ] b', 'Tasks')).toBe('# Inbox\n## Tasks\n- [ ] a\n- [ ] b\n\n## Notes\ntext');
    });
    it('creates a missing heading', () => {
        expect(appendTaskLine('text\n', '- [ ] b', 'Tasks')).toBe('text\n\n## Tasks\n- [ ] b\n');
    });
});
