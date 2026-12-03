import { describe, expect, it } from 'vitest';
import moment from 'moment';
import { cleanConfig, dailyNotePath, renderDailyTemplate } from '../src/dailyNote';

const date = moment('2026-12-03 09:30', 'YYYY-MM-DD HH:mm');
const config = cleanConfig({ format: 'YYYY-MM-DD ddd', folder: '01 - Daily/', template: 'tpl.md' });

describe('cleanConfig', () => {
    it('fills defaults', () => {
        expect(cleanConfig(undefined)).toEqual({ format: 'YYYY-MM-DD', folder: '', template: '' });
        expect(cleanConfig({ format: '  ', folder: 7 })).toEqual({ format: 'YYYY-MM-DD', folder: '', template: '' });
    });
    it('trims slashes from the folder', () => {
        expect(config.folder).toBe('01 - Daily');
    });
});

describe('dailyNotePath', () => {
    it('builds the path from folder and format', () => {
        expect(dailyNotePath(config, date)).toBe('01 - Daily/2026-12-03 Thu.md');
        expect(dailyNotePath(cleanConfig({}), date)).toBe('2026-12-03.md');
    });
    it('allows folders inside the format', () => {
        expect(dailyNotePath(cleanConfig({ format: 'YYYY/MM/YYYY-MM-DD', folder: 'Daily' }), date)).toBe('Daily/2026/12/2026-12-03.md');
    });
});

describe('renderDailyTemplate', () => {
    it('fills core daily-note variables', () => {
        const tpl = '# {{date}}\n{{title}} {{time}} {{date:dddd}} {{ date+1d:YYYY-MM-DD }} {{yesterday}} {{tomorrow}}';
        expect(renderDailyTemplate(tpl, date, config, '2026-12-03 Thu')).toBe(
            '# 2026-12-03 Thu\n2026-12-03 Thu 09:30 Thursday 2026-12-04 2026-12-02 Wed 2026-12-04 Fri',
        );
    });
    it('leaves Templater code alone', () => {
        const tpl = '<%* tR += tp.file.title %>\n# {{date}}';
        expect(renderDailyTemplate(tpl, date, config, 'x')).toBe('<%* tR += tp.file.title %>\n# 2026-12-03 Thu');
    });
});
