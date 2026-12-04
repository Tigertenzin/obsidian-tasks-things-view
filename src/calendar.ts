/**
 * Calendar events for the Today box and Upcoming's day groups. Read-only, from
 * every calendar the Calendar app shows (through the helper app). Pure logic,
 * so it is unit-tested without Obsidian.
 */
import type { moment } from 'obsidian';

type Moment = moment.Moment;
type MomentFn = (input?: string, format?: string, strict?: boolean) => Moment;

/** Days of events fetched and shown, starting today (Upcoming shows no later events). */
export const EVENT_DAYS = 7;

export type TimeFormat = '12h' | '24h';

/** moment format for event times: "7:00 AM" or "07:00". */
export function timePattern(format: TimeFormat): string {
    return format === '24h' ? 'HH:mm' : 'h:mm A';
}

/** A calendar as the helper sends it (helper/Sources/CalendarStore.swift). */
export interface CalendarInfo {
    id: string;
    title: string;
    color: string;
    /** The account, e.g. "iCloud", "Google" or an email address, "Exchange". */
    source: string;
    kind: string;
    isHoliday: boolean;
}

/** One occurrence of an event (repeating events come expanded). */
export interface CalendarEvent {
    /** Unique per occurrence. */
    id: string;
    /** For opening it in Calendar. */
    eventId: string;
    title: string;
    /** ISO date-times. An all-day event ends at midnight after its last day. */
    start: string;
    end: string;
    allDay: boolean;
    calendarId: string;
    calendarTitle: string;
    color: string;
    recurring: boolean;
    canceled: boolean;
    declined: boolean;
    location?: string;
    url?: string;
    notes?: string;
}

export interface CalendarDisplay {
    /** Calendar id → shown, overriding the default (holidays off, everything else on). */
    calendarOverrides: Record<string, boolean>;
    showDeclined: boolean;
}

export function isCalendarShown(cal: Pick<CalendarInfo, 'id' | 'isHoliday'>, overrides: Record<string, boolean>): boolean {
    return overrides[cal.id] ?? !cal.isHoliday;
}

export function visibleEvents(events: readonly CalendarEvent[], calendars: readonly CalendarInfo[], opts: CalendarDisplay): CalendarEvent[] {
    const shown = new Set(calendars.filter((c) => isCalendarShown(c, opts.calendarOverrides)).map((c) => c.id));
    return events.filter((e) => shown.has(e.calendarId) && (opts.showDeclined || (!e.declined && !e.canceled)));
}

/** An event as it appears on one day. */
export interface DayEvent {
    event: CalendarEvent;
    /** "" for all-day, "9:00 AM" / "09:00", or "until 3:00 PM" for the last day of a multi-day event. */
    timeLabel: string;
    allDayLike: boolean;
    start: Moment;
    end: Moment;
}

/**
 * Events for each of the next EVENT_DAYS days, keyed YYYY-MM-DD. A multi-day
 * event appears on every day it covers. All-day events come first, then by start.
 */
export function eventsByDay(
    events: readonly CalendarEvent[],
    today: Moment,
    m: MomentFn,
    days = EVENT_DAYS,
    timeFormat: TimeFormat = '12h',
): Map<string, DayEvent[]> {
    const pattern = timePattern(timeFormat);
    const out = new Map<string, DayEvent[]>();
    const first = today.clone().startOf('day');
    for (let i = 0; i < days; i++) {
        const dayStart = first.clone().add(i, 'days');
        const dayEnd = dayStart.clone().add(1, 'day');
        const list: DayEvent[] = [];
        for (const event of events) {
            const start = m(event.start);
            const end = m(event.end);
            if (!start.isValid() || !end.isValid()) continue;
            const zeroLength = !end.isAfter(start);
            const overlaps = start.isBefore(dayEnd) && (end.isAfter(dayStart) || (zeroLength && !start.isBefore(dayStart)));
            if (!overlaps) continue;
            const startedBefore = start.isBefore(dayStart);
            const endsAfter = end.isAfter(dayEnd);
            let timeLabel: string;
            let allDayLike = false;
            if (event.allDay || (startedBefore && endsAfter)) {
                timeLabel = '';
                allDayLike = true;
            } else if (startedBefore) {
                timeLabel = `until ${end.format(pattern)}`;
            } else {
                timeLabel = start.format(pattern);
            }
            list.push({ event, timeLabel, allDayLike, start, end });
        }
        list.sort((a, b) => Number(b.allDayLike) - Number(a.allDayLike) || a.start.valueOf() - b.start.valueOf() || a.event.title.localeCompare(b.event.title));
        if (list.length) out.set(dayStart.format('YYYY-MM-DD'), list);
    }
    return out;
}

const MEETING_LINK =
    /https?:\/\/(?:[\w-]+\.)*(?:zoom\.us\/(?:j|my|w)\/|zoomgov\.com\/j\/|meet\.google\.com\/|teams\.microsoft\.com\/l\/meetup-join\/|teams\.live\.com\/meet\/|[\w-]+\.webex\.com\/|facetime\.apple\.com\/join|whereby\.com\/|meet\.jit\.si\/|chime\.aws\/)[^\s<>"')\]]*/i;

/** A Zoom, Meet, Teams, Webex, FaceTime… link from the event's URL, location or notes. */
export function meetingLink(event: Pick<CalendarEvent, 'url' | 'location' | 'notes'>): string | null {
    for (const text of [event.url, event.location, event.notes]) {
        const match = text ? MEETING_LINK.exec(text) : null;
        if (match) return match[0].replace(/[.,;:]+$/, '');
    }
    return null;
}

/** The location worth showing: none if it's only the meeting link. */
export function displayLocation(event: Pick<CalendarEvent, 'location'>): string | null {
    const loc = event.location?.trim();
    if (!loc || /^https?:\/\/\S+$/i.test(loc)) return null;
    return loc.replace(/\s*\n\s*/g, ', ');
}

/** Whether the event is over (for dimming), at `now`. */
export function isPast(day: DayEvent, now: Moment): boolean {
    return !day.allDayLike && !day.end.isAfter(now);
}
