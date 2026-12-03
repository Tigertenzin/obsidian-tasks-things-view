/**
 * Changing a task's status to any status (not just done/not done).
 *
 * Tasks' public API can only toggle a task to its *next* status, so when
 * that lands on the status you picked we use it (it handles recurrence and
 * done dates). For any other status we change the line ourselves, following
 * the same rules as Tasks' own Task.handleNewStatus():
 *   - the checkbox symbol changes;
 *   - a done date is added when a task becomes DONE (if Tasks' "set done date"
 *     setting is on) and removed when it stops being DONE;
 *   - the same for the cancelled date and CANCELLED.
 * Pure text, no Obsidian imports, so it is unit-tested.
 */

export interface StatusOption {
    symbol: string;
    name: string;
    type: string;
}

export interface StatusChangeOptions {
    /** 'dataview' writes [completion:: …] / [cancelled:: …]; anything else writes ✅ / ❌. */
    taskFormat: string;
    setDoneDate: boolean;
    setCancelledDate: boolean;
    /** YYYY-MM-DD */
    today: string;
}

const CHECKBOX = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)(.)(\])/u;

export function lineSymbol(line: string): string | null {
    const m = line.match(CHECKBOX);
    return m ? m[2] : null;
}

const DATE = '\\d{4}-\\d{2}-\\d{2}';
const FIELDS = {
    done: { emoji: '✅', dataview: 'completion' },
    cancelled: { emoji: '❌', dataview: 'cancelled' },
} as const;

function removeField(line: string, field: keyof typeof FIELDS): string {
    const { emoji, dataview } = FIELDS[field];
    return line
        .replace(new RegExp(`\\s*${emoji}\\uFE0F?\\s*${DATE}`, 'gu'), '')
        .replace(new RegExp(`\\s*[[(]${dataview}::\\s*${DATE}\\s*[\\])]`, 'gu'), '');
}

function hasField(line: string, field: keyof typeof FIELDS): boolean {
    const { emoji, dataview } = FIELDS[field];
    return new RegExp(`${emoji}\\uFE0F?\\s*${DATE}|[[(]${dataview}::\\s*${DATE}`, 'u').test(line);
}

/** Appends a field at the end of the line, before a trailing ^block-id if there is one. */
function addField(line: string, field: keyof typeof FIELDS, opts: StatusChangeOptions): string {
    if (hasField(line, field)) return line;
    const { emoji, dataview } = FIELDS[field];
    const text = opts.taskFormat === 'dataview' ? `[${dataview}:: ${opts.today}]` : `${emoji} ${opts.today}`;
    const m = line.match(/^(.*?)(\s+\^[A-Za-z0-9-]+)?(\s*)$/u);
    const body = (m?.[1] ?? line).replace(/\s+$/u, '');
    return `${body} ${text}${m?.[2] ?? ''}`;
}

/** Returns the line with `to` applied, given the task's current status `from`. */
export function applyStatus(line: string, from: StatusOption, to: StatusOption, opts: StatusChangeOptions): string {
    if (!CHECKBOX.test(line)) throw new Error('Not a task line.');
    let out = line.replace(CHECKBOX, (_m, a: string, _s: string, c: string) => `${a}${to.symbol}${c}`);

    if (to.type !== 'DONE') out = removeField(out, 'done');
    else if (from.type !== 'DONE' && opts.setDoneDate) out = addField(out, 'done', opts);

    if (to.type !== 'CANCELLED') out = removeField(out, 'cancelled');
    else if (from.type !== 'CANCELLED' && opts.setCancelledDate) out = addField(out, 'cancelled', opts);

    return out;
}

/**
 * True if Tasks' toggle result put the task into status `to`: the result is
 * one line with that symbol, or (recurring task) two lines where one has it.
 */
export function toggleReaches(toggleResult: string, to: StatusOption): boolean {
    return toggleResult.split(/\r?\n/).some((l) => lineSymbol(l) === to.symbol);
}

/** Tasks' statuses from its settings, de-duplicated by symbol, core first. */
export function statusesFromSettings(statusSettings: unknown): StatusOption[] {
    const out: StatusOption[] = [];
    const seen = new Set<string>();
    const s = statusSettings as { coreStatuses?: unknown[]; customStatuses?: unknown[] } | undefined;
    for (const raw of [...(s?.coreStatuses ?? []), ...(s?.customStatuses ?? [])]) {
        const r = raw as Partial<StatusOption> | null;
        if (!r || typeof r.symbol !== 'string' || r.symbol.length !== 1 || seen.has(r.symbol)) continue;
        if (r.type === 'EMPTY') continue;
        seen.add(r.symbol);
        out.push({ symbol: r.symbol, name: typeof r.name === 'string' && r.name ? r.name : r.symbol, type: r.type ?? 'TODO' });
    }
    return out.length ? out : DEFAULT_STATUSES;
}

export const DEFAULT_STATUSES: StatusOption[] = [
    { symbol: ' ', name: 'Todo', type: 'TODO' },
    { symbol: 'x', name: 'Done', type: 'DONE' },
    { symbol: '/', name: 'In Progress', type: 'IN_PROGRESS' },
    { symbol: '-', name: 'Cancelled', type: 'CANCELLED' },
];
