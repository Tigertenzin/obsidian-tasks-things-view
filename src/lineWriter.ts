/**
 * Pure text helpers for writing a changed task line back into a note.
 * No Obsidian imports, so these are unit-tested directly.
 */

export interface LineTarget {
    lineNumber: number;
    originalMarkdown: string;
}

export type ReplaceResult = { ok: true; content: string } | { ok: false; error: string };

/**
 * Replaces the task's line in `content` with `replacement` (which may span
 * several lines, e.g. a completed recurring task plus its next occurrence).
 *
 * Safety: the line is only replaced if it still matches what Tasks read. If
 * the note changed since then and the line moved, we look for it elsewhere,
 * but only accept a single unambiguous match. Otherwise we refuse, rather
 * than edit the wrong line.
 */
export function replaceTaskLine(content: string, target: LineTarget, replacement: string): ReplaceResult {
    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    const lines = content.split(/\r?\n/);
    const wanted = stripEol(target.originalMarkdown);

    let index = -1;
    if (target.lineNumber >= 0 && target.lineNumber < lines.length && lines[target.lineNumber] === wanted) {
        index = target.lineNumber;
    } else {
        const matches: number[] = [];
        lines.forEach((line, i) => {
            if (line === wanted) matches.push(i);
        });
        if (matches.length === 1) index = matches[0];
        else if (matches.length > 1) {
            return { ok: false, error: 'This task appears more than once in its note, so it was not changed. Edit it in the note instead.' };
        }
    }
    if (index === -1) {
        return { ok: false, error: 'This task changed since the list was loaded. Refreshing; try again.' };
    }

    const newLines = withIndentation(replacement, leadingWhitespace(wanted)).split(/\r?\n/);
    lines.splice(index, 1, ...newLines);
    return { ok: true, content: lines.join(eol) };
}

/** Inserts `taskLine` under `heading` (if found) or at the end of the note. */
export function appendTaskLine(content: string, taskLine: string, heading: string): string {
    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    const lines = content.length ? content.split(/\r?\n/) : [];
    const newLines = taskLine.split(/\r?\n/);

    const headingText = heading.trim().replace(/^#+\s*/, '');
    if (headingText) {
        const headingIndex = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#+\s*/, '').trim() === headingText);
        if (headingIndex !== -1) {
            const level = (lines[headingIndex].match(/^#+/) ?? ['#'])[0].length;
            // End of this heading's section: next heading of same or higher level.
            let end = lines.length;
            for (let i = headingIndex + 1; i < lines.length; i++) {
                const m = lines[i].match(/^(#{1,6})\s/);
                if (m && m[1].length <= level) {
                    end = i;
                    break;
                }
            }
            // Insert after the last non-blank line of the section.
            let insertAt = end;
            while (insertAt > headingIndex + 1 && lines[insertAt - 1].trim() === '') insertAt--;
            lines.splice(insertAt, 0, ...newLines);
            return lines.join(eol);
        }
        // Heading missing: create it at the end.
        while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
        if (lines.length) lines.push('');
        lines.push(`## ${headingText}`, ...newLines);
        return lines.join(eol) + eol;
    }

    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    lines.push(...newLines);
    return lines.join(eol) + eol;
}

function stripEol(s: string): string {
    return s.replace(/\r?\n$/, '');
}

function leadingWhitespace(s: string): string {
    return (s.match(/^[ \t>]*/) ?? [''])[0];
}

/** Keeps a nested task nested if the returned line lost its indentation. */
function withIndentation(replacement: string, indent: string): string {
    if (!indent) return replacement;
    return replacement
        .split(/\r?\n/)
        .map((line) => (line.startsWith(indent) || line.trim() === '' ? line : indent + line.replace(/^[ \t]*/, '')))
        .join('\n');
}
