/**
 * Finding today's daily note, the way the user's own daily-note setup would.
 *
 * Settings come from, in order:
 *   1. Periodic Notes, if it is enabled and its daily notes are on
 *      (plugin.settings.daily: INTERNAL to that plugin, optional)
 *   2. the core Daily notes plugin (internalPlugins: INTERNAL to Obsidian, optional)
 *   3. .obsidian/daily-notes.json, read directly
 *   4. Obsidian's defaults: YYYY-MM-DD in the vault root, no template
 * Every step is wrapped, so a change to either plugin falls through to the next.
 *
 * The pure helpers at the bottom have no Obsidian imports and are unit-tested.
 */
import type { App, moment } from 'obsidian';

export interface DailyNoteConfig {
    format: string;
    folder: string;
    template: string;
}

export const DEFAULT_DAILY_FORMAT = 'YYYY-MM-DD';

export async function readDailyNoteConfig(app: App): Promise<DailyNoteConfig> {
    try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const periodic = (app as any).plugins?.getPlugin?.('periodic-notes');
        const daily = periodic?.settings?.daily;
        if (daily && daily.enabled) return cleanConfig(daily);
    } catch {
        // Fall through.
    }
    try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const core = (app as any).internalPlugins?.getPluginById?.('daily-notes');
        const options = core?.instance?.options;
        if (core?.enabled && options) return cleanConfig(options);
    } catch {
        // Fall through.
    }
    try {
        const raw = await app.vault.adapter.read(`${app.vault.configDir}/daily-notes.json`);
        return cleanConfig(JSON.parse(raw));
    } catch {
        return cleanConfig({});
    }
}

/** Accepts any settings-shaped object and fills in defaults. */
export function cleanConfig(raw: unknown): DailyNoteConfig {
    const r = (raw ?? {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    return {
        format: str(r.format) || DEFAULT_DAILY_FORMAT,
        folder: str(r.folder).replace(/^\/+|\/+$/g, ''),
        template: str(r.template),
    };
}

/** Vault path of the daily note for `date`. The format may contain folders. */
export function dailyNotePath(config: DailyNoteConfig, date: moment.Moment): string {
    const name = date.format(config.format);
    return config.folder ? `${config.folder}/${name}.md` : `${name}.md`;
}

/**
 * Fills a daily-note template the way the core Daily notes plugin does:
 * {{title}}, {{date}}, {{time}}, {{date:FORMAT}}, {{date+1d:FORMAT}},
 * {{yesterday}} and {{tomorrow}}. Anything else (Templater code, for example)
 * is left alone for its own plugin to process.
 */
export function renderDailyTemplate(template: string, date: moment.Moment, config: DailyNoteConfig, title: string): string {
    return template
        .replace(/{{\s*(date|time)\s*(([+-]\d+)([yqmwdhs]))?\s*(:.+?)?}}/gi, (_m, kind: string, calc, amount, unit, fmt) => {
            const d = date.clone();
            if (calc) d.add(parseInt(amount, 10), unit);
            if (fmt) return d.format(fmt.slice(1).trim());
            return d.format(kind.toLowerCase() === 'time' ? 'HH:mm' : config.format);
        })
        .replace(/{{\s*title\s*}}/gi, title)
        .replace(/{{\s*yesterday\s*}}/gi, date.clone().subtract(1, 'day').format(config.format))
        .replace(/{{\s*tomorrow\s*}}/gi, date.clone().add(1, 'day').format(config.format));
}
