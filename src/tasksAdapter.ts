/**
 * The ONLY file that talks to the Tasks plugin.
 *
 * Everything Tasks gives us is converted into our own `TaskItem` shape here, so
 * if a future Tasks release renames or reshapes something, this file is the
 * single place to fix. Every call is defensive: a missing method or a thrown
 * error turns into a readable message in the sidebar, never a crash.
 *
 * What we rely on, and how stable it is:
 *   apiV1.queryTasks()                    public API (Tasks >= 8.7.0)
 *   apiV1.executeToggleTaskDoneCommand()  public API
 *   apiV1.editTaskLineModal()             public API
 *   apiV1.createTaskLineModal()           public API
 *   'obsidian-tasks-plugin:cache-update'  INTERNAL event, optional; we also
 *                                         fall back to Obsidian's own events
 *   tasksPlugin.loadData()                Tasks' saved settings (read-only):
 *                                         global filter, statuses, task format,
 *                                         done/cancelled date options. Optional;
 *                                         every value has a default.
 */
import type { App, EventRef, Events, moment } from 'obsidian';
import { statusesFromSettings, type StatusOption } from './statusChange';
import type { Reminder } from './reminders';

export const TASKS_PLUGIN_ID = 'obsidian-tasks-plugin';
export const MIN_TASKS_VERSION = '8.7.0';
const CACHE_UPDATE_EVENT = 'obsidian-tasks-plugin:cache-update';

export type StatusType = 'TODO' | 'DONE' | 'IN_PROGRESS' | 'CANCELLED' | 'ON_HOLD' | 'NON_TASK' | string;

/** 0 = highest ... 5 = lowest, 3 = none. */
export type PriorityRank = 0 | 1 | 2 | 3 | 4 | 5;

export interface TaskItem {
    path: string;
    lineNumber: number;
    originalMarkdown: string;
    description: string;
    heading: string | null;
    statusType: StatusType;
    statusSymbol: string;
    priority: PriorityRank;
    due: moment.Moment | null;
    scheduled: moment.Moment | null;
    start: moment.Moment | null;
    done: moment.Moment | null;
    recurrence: string;
    tags: string[];
    /** Set for an Apple Reminders item (then `path` is a reminders:// pseudo path). */
    reminder?: Reminder;
}

export interface TasksSettingsSnapshot {
    globalFilter: string;
    statuses: StatusOption[];
    taskFormat: string;
    setDoneDate: boolean;
    setCancelledDate: boolean;
}

export type Availability = { ok: true; version: string } | { ok: false; reason: string };

export type QueryResult = { ok: true; tasks: TaskItem[] } | { ok: false; error: string };

/* eslint-disable @typescript-eslint/no-explicit-any */
export class TasksAdapter {
    constructor(private readonly app: App) {}

    private get plugin(): any {
        const plugins = (this.app as any).plugins;
        return plugins?.getPlugin?.(TASKS_PLUGIN_ID) ?? plugins?.plugins?.[TASKS_PLUGIN_ID] ?? null;
    }

    private get api(): any {
        try {
            return this.plugin?.apiV1 ?? null;
        } catch {
            return null;
        }
    }

    version(): string | null {
        return this.plugin?.manifest?.version ?? null;
    }

    check(): Availability {
        const plugin = this.plugin;
        if (!plugin) {
            return { ok: false, reason: 'The Tasks plugin is not installed or not enabled.' };
        }
        const version = this.version() ?? 'unknown';
        const api = this.api;
        if (!api || typeof api.queryTasks !== 'function') {
            return {
                ok: false,
                reason: `Tasks ${version} is too old: this view needs Tasks ${MIN_TASKS_VERSION} or newer. Update it in Settings → Community plugins.`,
            };
        }
        return { ok: true, version };
    }

    query(source: string, queryPath?: string): QueryResult {
        const api = this.api;
        if (!api || typeof api.queryTasks !== 'function') {
            return { ok: false, error: 'Tasks query API is unavailable.' };
        }
        try {
            const raw: unknown = api.queryTasks(source, queryPath);
            if (!Array.isArray(raw)) {
                return { ok: false, error: 'Tasks returned an unexpected result.' };
            }
            return { ok: true, tasks: raw.map(normalizeTask).filter((t): t is TaskItem => t !== null) };
        } catch (e) {
            return { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
    }

    /** Returns the replacement text (may be two lines for a recurring task). */
    toggleDone(line: string, path: string): string {
        const api = this.api;
        if (typeof api?.executeToggleTaskDoneCommand !== 'function') {
            throw new Error('Tasks toggle API is unavailable.');
        }
        const result = api.executeToggleTaskDoneCommand(line, path);
        if (typeof result !== 'string') throw new Error('Tasks returned an unexpected toggle result.');
        return result;
    }

    /** Opens Tasks' edit modal. Resolves to '' if cancelled. */
    async editLine(line: string): Promise<string> {
        const api = this.api;
        if (typeof api?.editTaskLineModal !== 'function') {
            throw new Error('Tasks edit API is unavailable.');
        }
        const result = await api.editTaskLineModal(line);
        return typeof result === 'string' ? result : '';
    }

    /** Opens Tasks' create modal. Resolves to '' if cancelled. */
    async createLine(): Promise<string> {
        const api = this.api;
        if (typeof api?.createTaskLineModal !== 'function') {
            throw new Error('Tasks create API is unavailable.');
        }
        const result = await api.createTaskLineModal();
        return typeof result === 'string' ? result : '';
    }

    /**
     * The few Tasks settings we need, read from its saved settings file.
     * Internal to Tasks, so every value has a safe default.
     */
    async settings(): Promise<TasksSettingsSnapshot> {
        let data: any = null;
        try {
            data = await this.plugin?.loadData?.();
        } catch {
            data = null;
        }
        return {
            globalFilter: typeof data?.globalFilter === 'string' ? data.globalFilter.trim() : '',
            statuses: statusesFromSettings(data?.statusSettings),
            taskFormat: typeof data?.taskFormat === 'string' ? data.taskFormat : 'tasksPluginEmoji',
            setDoneDate: data?.setDoneDate !== false,
            setCancelledDate: data?.setCancelledDate !== false,
        };
    }

    /** Subscribes to Tasks' cache-update event. Internal to Tasks, so optional. */
    onCacheUpdate(callback: () => void): EventRef {
        return (this.app.workspace as unknown as Events).on(CACHE_UPDATE_EVENT, callback);
    }
}

function toMoment(value: any): moment.Moment | null {
    try {
        // TasksDate has a `.moment` getter; tolerate a raw Moment or null too.
        const m = value?.moment !== undefined ? value.moment : value;
        return m && typeof m.isValid === 'function' && m.isValid() ? m.clone() : null;
    } catch {
        return null;
    }
}

const PRIORITY_NAMES: Record<string, PriorityRank> = {
    highest: 0,
    high: 1,
    medium: 2,
    none: 3,
    normal: 3,
    low: 4,
    lowest: 5,
};

/** Tasks currently uses '0'..'5'; its docs mention names. Accept both. */
export function normalizePriority(value: unknown): PriorityRank {
    if (typeof value === 'number' && value >= 0 && value <= 5) return value as PriorityRank;
    if (typeof value === 'string') {
        if (/^[0-5]$/.test(value)) return Number(value) as PriorityRank;
        const named = PRIORITY_NAMES[value.toLowerCase()];
        if (named !== undefined) return named;
    }
    return 3;
}

export function normalizeTask(raw: any): TaskItem | null {
    if (!raw || typeof raw.path !== 'string' || typeof raw.originalMarkdown !== 'string') return null;
    return {
        path: raw.path,
        lineNumber: typeof raw.lineNumber === 'number' ? raw.lineNumber : -1,
        originalMarkdown: raw.originalMarkdown,
        description: typeof raw.description === 'string' ? raw.description : raw.originalMarkdown,
        heading: typeof raw.precedingHeader === 'string' ? raw.precedingHeader : null,
        statusType: raw.status?.type ?? 'TODO',
        statusSymbol: raw.status?.symbol ?? ' ',
        priority: normalizePriority(raw.priority),
        due: toMoment(raw.due),
        scheduled: toMoment(raw.scheduled),
        start: toMoment(raw.start),
        done: toMoment(raw.done),
        recurrence: typeof raw.recurrenceRule === 'string' ? raw.recurrenceRule : '',
        tags: Array.isArray(raw.tags) ? raw.tags.filter((t: unknown) => typeof t === 'string') : [],
    };
}
