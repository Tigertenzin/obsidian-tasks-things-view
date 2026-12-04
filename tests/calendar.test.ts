import moment from 'moment';
import { describe, expect, it } from 'vitest';
import { displayLocation, eventsByDay, isCalendarShown, isPast, meetingLink, visibleEvents, type CalendarEvent, type CalendarInfo } from '../src/calendar';
import { groupTasks } from '../src/grouping';

const m = (input?: string, format?: string, strict?: boolean) => moment(input, format, strict);
const today = moment('2026-12-04T08:00:00'); // a Friday
const iso = (local: string) => moment(local).toISOString();

function ev(partial: Partial<CalendarEvent>): CalendarEvent {
    return {
        id: Math.random().toString(36), eventId: 'E', title: 'Event', start: iso('2026-12-04T10:00'), end: iso('2026-12-04T11:00'),
        allDay: false, calendarId: 'work', calendarTitle: 'Work', color: '#00f', recurring: false, canceled: false, declined: false, ...partial,
    };
}

describe('calendars', () => {
    const cals: CalendarInfo[] = [
        { id: 'work', title: 'Work', color: '', source: 'Exchange', kind: 'exchange', isHoliday: false },
        { id: 'hol', title: 'US Holidays', color: '', source: 'Other', kind: 'subscription', isHoliday: true },
    ];
    it('hides holidays unless turned on, shows others unless turned off', () => {
        expect(isCalendarShown(cals[0], {})).toBe(true);
        expect(isCalendarShown(cals[1], {})).toBe(false);
        expect(isCalendarShown(cals[1], { hol: true })).toBe(true);
        expect(isCalendarShown(cals[0], { work: false })).toBe(false);
    });
    it('drops hidden calendars and declined or cancelled events', () => {
        const events = [ev({ id: 'a' }), ev({ id: 'b', calendarId: 'hol' }), ev({ id: 'c', declined: true }), ev({ id: 'd', canceled: true })];
        expect(visibleEvents(events, cals, { calendarOverrides: {}, showDeclined: false }).map((e) => e.id)).toEqual(['a']);
        expect(visibleEvents(events, cals, { calendarOverrides: {}, showDeclined: true }).map((e) => e.id)).toEqual(['a', 'c', 'd']);
    });
});

describe('eventsByDay', () => {
    it('puts all-day first, then by time, and spreads multi-day events', () => {
        const days = eventsByDay(
            [
                ev({ id: 'late', title: 'Late', start: iso('2026-12-04T15:00'), end: iso('2026-12-04T16:00') }),
                ev({ id: 'early', title: 'Early', start: iso('2026-12-04T09:00'), end: iso('2026-12-04T09:30') }),
                ev({ id: 'allday', title: 'Off', allDay: true, start: iso('2026-12-04T00:00'), end: iso('2026-12-05T00:00') }),
                ev({ id: 'trip', title: 'Trip', start: iso('2026-12-05T18:00'), end: iso('2026-12-07T12:00') }),
                ev({ id: 'far', start: iso('2026-12-20T10:00'), end: iso('2026-12-20T11:00') }),
            ],
            today,
            m,
        );
        expect([...days.keys()]).toEqual(['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07']);
        expect(days.get('2026-12-04')!.map((d) => d.event.id)).toEqual(['allday', 'early', 'late']);
        expect(days.get('2026-12-04')![0].timeLabel).toBe('');
        expect(days.get('2026-12-04')![1].timeLabel).toBe('9:00 AM');
        expect(days.get('2026-12-05')![0].timeLabel).toBe('6:00 PM');
        expect(days.get('2026-12-06')![0].allDayLike).toBe(true);
        expect(days.get('2026-12-07')![0].timeLabel).toBe('until 12:00 PM');
    });
    it('can use 24-hour times', () => {
        const days = eventsByDay([ev({ start: iso('2026-12-04T07:05'), end: iso('2026-12-04T08:00') })], today, m, 7, '24h');
        expect(days.get('2026-12-04')![0].timeLabel).toBe('07:05');
    });
    it('dims finished events but not all-day ones', () => {
        const day = eventsByDay([ev({ start: iso('2026-12-04T06:00'), end: iso('2026-12-04T07:00') })], today, m).get('2026-12-04')![0];
        expect(isPast(day, today)).toBe(true);
        const allDay = eventsByDay([ev({ allDay: true, start: iso('2026-12-04T00:00'), end: iso('2026-12-05T00:00') })], today, m).get('2026-12-04')![0];
        expect(isPast(allDay, today)).toBe(false);
    });
    it('gives Upcoming a group for a day with only events', () => {
        const groups = groupTasks([], 'dueDate', today, [moment('2026-12-06')]);
        expect(groups.map((g) => [g.key, g.title, g.tasks.length])).toEqual([['2026-12-06', 'Sunday', 0]]);
    });
});

describe('meeting links and locations', () => {
    it('finds Zoom, Meet and Teams links in url, location or notes', () => {
        expect(meetingLink({ location: 'https://us02web.zoom.us/j/123?pwd=abc' })).toBe('https://us02web.zoom.us/j/123?pwd=abc');
        expect(meetingLink({ notes: 'Join: https://meet.google.com/abc-defg-hij.' })).toBe('https://meet.google.com/abc-defg-hij');
        expect(meetingLink({ notes: '<https://teams.microsoft.com/l/meetup-join/19%3ameeting_X%40thread.v2/0?context=Y>' })).toBe(
            'https://teams.microsoft.com/l/meetup-join/19%3ameeting_X%40thread.v2/0?context=Y',
        );
        expect(meetingLink({ url: 'https://example.com', notes: 'no link' })).toBeNull();
    });
    it('hides a location that is only a link', () => {
        expect(displayLocation({ location: 'https://zoom.us/j/1' })).toBeNull();
        expect(displayLocation({ location: 'Room 4\n2nd floor' })).toBe('Room 4, 2nd floor');
    });
});
