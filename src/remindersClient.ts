/**
 * The ONLY file that talks to the macOS helper app ("Tasks Things View
 * Helper"), which reads and edits Apple Reminders for us through EventKit.
 *
 * Why a helper: Obsidian itself isn't allowed to use Reminders, but a small app
 * of our own can hold that permission. It is started with `open` (so macOS
 * treats it as its own app, not part of Obsidian) and quits by itself about
 * 15 seconds after the last Obsidian window disconnects.
 *
 * Desktop macOS only. Node modules are required lazily so this file still
 * loads on iOS, where `available` is simply false.
 *
 * Protocol (helper/Sources/SocketServer.swift): JSON objects, one per line,
 * over ~/Library/Application Support/TasksThingsView/helper.sock.
 */
import { Platform, requestUrl, type moment } from 'obsidian';
import type * as Net from 'net';
import type * as Fs from 'fs';
import type * as Path from 'path';
import type * as Os from 'os';
import type * as ChildProcess from 'child_process';
import { COMPLETED_DAYS, compareVersions, type Reminder, type ReminderList } from './reminders';
import { EVENT_DAYS, type CalendarEvent, type CalendarInfo } from './calendar';

/** Bump with helper/Sources/main.swift when the messages change incompatibly. */
export const HELPER_PROTOCOL = 1;
export const HELPER_BUNDLE_ID = 'com.tigertenzin.tasks-things-view.helper';
/** SHA-1 of the self-signed certificate release builds are signed with. Checked before installing. */
export const HELPER_CERT_SHA1 = 'BF47DD3C36C19B7EFB14F0ED025A37B4E165F828';
const HELPER_APP = 'Tasks Things View Helper.app';
const HELPER_ZIP = 'TasksThingsViewHelper.zip';
const RELEASES = 'https://github.com/Tigertenzin/obsidian-tasks-things-view/releases/download';
const REQUEST_TIMEOUT_MS = 15_000;
const CONNECT_TIMEOUT_MS = 12_000;

export type HelperState =
    | 'unsupported' // not desktop macOS
    | 'off' // turned off in settings
    | 'not-installed'
    | 'installing'
    | 'starting'
    | 'connected'
    | 'stopped' // quit from its menu
    | 'error';

export interface HelperStatus {
    state: HelperState;
    /** Reminders permission: granted, notDetermined, denied, restricted, writeOnly. */
    access?: string;
    /** Calendar permission, same values. */
    calendarAccess?: string;
    /** What the running helper can do ("reminders", "calendar"); older helpers send none. */
    features?: string[];
    /** The last reminders or calendar read failed (the other one keeps working). */
    remindersError?: string;
    calendarError?: string;
    version?: string;
    message?: string;
}

/** Fields to change; absent fields are left alone. `due: null` clears the due date. */
export interface ReminderPatch {
    title?: string;
    notes?: string;
    listId?: string;
    priority?: number;
    completed?: boolean;
    due?: { date: string; time?: string } | null;
}

interface Hello {
    protocol: number;
    version: string;
    access: string;
    calendarAccess?: string;
    features?: string[];
}

interface Pending {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
    timer: number;
}

/* eslint-disable @typescript-eslint/no-require-imports */
const node = {
    get net(): typeof Net { return require('net'); },
    get fs(): typeof Fs { return require('fs'); },
    get path(): typeof Path { return require('path'); },
    get os(): typeof Os { return require('os'); },
    get cp(): typeof ChildProcess { return require('child_process'); },
};
/* eslint-enable @typescript-eslint/no-require-imports */

export class RemindersClient {
    status: HelperStatus = { state: 'off' };
    reminders: Reminder[] = [];
    lists: ReminderList[] = [];
    calendars: CalendarInfo[] = [];
    events: CalendarEvent[] = [];
    /** What the plugin wants from the helper, from its settings. */
    wants = { reminders: false, calendar: false };

    private socket: Net.Socket | null = null;
    private buffer = '';
    private nextId = 1;
    private pending = new Map<number, Pending>();
    private wanted = false;
    private reloadTimer: number | null = null;
    private retryTimer: number | null = null;
    private retries = 0;
    private listeners = new Set<() => void>();

    constructor(
        /** The plugin's version: the release the helper is downloaded from. */
        private readonly pluginVersion: string,
        /** Called when reminders or the status change. */
        private readonly onChange: () => void,
    ) {
        if (!RemindersClient.supported) this.status = { state: 'unsupported' };
    }

    static get supported(): boolean {
        return Platform.isMacOS && Platform.isDesktopApp;
    }

    /** True when reminders can be shown and edited right now. */
    get ready(): boolean {
        return this.status.state === 'connected' && this.status.access === 'granted';
    }

    /** The running helper can read calendars (0.5.0 and later). */
    get supportsCalendar(): boolean {
        return this.status.features?.includes('calendar') ?? false;
    }

    /** True when calendar events can be shown right now. */
    get calendarReady(): boolean {
        return this.status.state === 'connected' && this.supportsCalendar && this.status.calendarAccess === 'granted';
    }

    /** Settings tabs listen while open. */
    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    // ---------- Paths ----------

    static supportDir(): string {
        return node.path.join(node.os.homedir(), 'Library', 'Application Support', 'TasksThingsView');
    }

    static appPath(): string {
        return node.path.join(RemindersClient.supportDir(), HELPER_APP);
    }

    /** Must match AppDelegate.socketPath() in the helper. */
    static socketPath(): string {
        const p = node.path.join(RemindersClient.supportDir(), 'helper.sock');
        return Buffer.byteLength(p) <= 100 ? p : node.path.join(node.os.tmpdir(), 'ttv-helper.sock');
    }

    isInstalled(): boolean {
        try {
            return node.fs.existsSync(node.path.join(RemindersClient.appPath(), 'Contents', 'MacOS', 'TasksThingsViewHelper'));
        } catch {
            return false;
        }
    }

    // ---------- Lifecycle ----------

    /** Connects, starting the helper if needed. Safe to call repeatedly. */
    start(): void {
        if (!RemindersClient.supported) return;
        this.wanted = true;
        this.retries = 0;
        if (this.socket) return;
        if (!this.isInstalled()) {
            this.setStatus({ state: 'not-installed' });
            return;
        }
        void this.connect();
    }

    /**
     * After a setting changed what is wanted: asks for any permission that is
     * now needed, then reloads.
     */
    async connectAgain(): Promise<void> {
        try {
            if (this.wants.reminders && this.status.access === 'notDetermined') await this.requestAccess();
            if (this.wants.calendar && this.supportsCalendar && this.status.calendarAccess === 'notDetermined') await this.requestCalendarAccess();
            await this.reload();
        } catch (e) {
            this.setStatus({ ...this.status, message: errorText(e) });
        }
    }

    /** Disconnects (the helper then quits by itself). */
    stop(state: HelperState = 'off'): void {
        this.wanted = false;
        this.clearTimers();
        this.socket?.destroy();
        this.socket = null;
        this.failPending('Disconnected from the Reminders helper.');
        this.reminders = [];
        this.lists = [];
        this.calendars = [];
        this.events = [];
        this.setStatus({ state: RemindersClient.supported ? state : 'unsupported' });
    }

    private clearTimers(): void {
        if (this.reloadTimer !== null) window.clearTimeout(this.reloadTimer);
        if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
        this.reloadTimer = this.retryTimer = null;
    }

    private async connect(): Promise<void> {
        this.setStatus({ state: 'starting' });
        try {
            let socket = await this.tryConnect().catch(() => null);
            if (!socket) {
                await this.launch();
                const deadline = Date.now() + CONNECT_TIMEOUT_MS;
                while (!socket && Date.now() < deadline && this.wanted) {
                    await sleep(300);
                    socket = await this.tryConnect().catch(() => null);
                }
            }
            if (!this.wanted) {
                socket?.destroy();
                return;
            }
            if (!socket) throw new Error('The Reminders helper did not start.');
            this.attach(socket);
            const hello = (await this.request('hello')) as Hello;
            if (hello.protocol !== HELPER_PROTOCOL) {
                this.setStatus({
                    state: 'error',
                    version: hello.version,
                    message: `The Reminders helper (${hello.version}) doesn't match this plugin version. Update it below.`,
                });
                return;
            }
            this.retries = 0;
            this.setStatus({
                state: 'connected',
                access: hello.access,
                calendarAccess: hello.calendarAccess,
                features: hello.features ?? [],
                version: hello.version,
            });
            // Shows macOS's permission prompts for the helper, for what is turned on.
            if (this.wants.reminders && hello.access === 'notDetermined') {
                const r = (await this.request('requestAccess', {}, 180_000)) as { access: string };
                this.setStatus({ ...this.status, access: r.access });
            }
            if (this.wants.calendar && this.supportsCalendar && hello.calendarAccess === 'notDetermined') {
                const r = (await this.request('requestCalendarAccess', {}, 180_000)) as { access: string };
                this.setStatus({ ...this.status, calendarAccess: r.access });
            }
            await this.reload();
        } catch (e) {
            this.setStatus({ state: 'error', message: errorText(e) });
        }
    }

    private tryConnect(): Promise<Net.Socket> {
        return new Promise((resolve, reject) => {
            const socket = node.net.createConnection(RemindersClient.socketPath());
            socket.once('connect', () => {
                socket.removeAllListeners('error');
                resolve(socket);
            });
            socket.once('error', (err) => {
                socket.destroy();
                reject(err);
            });
        });
    }

    /** Starts the helper through Launch Services, so it runs as its own app with its own permission. */
    private launch(): Promise<void> {
        return execFile('open', ['-g', '-j', '-a', RemindersClient.appPath(), '--args', '--managed']).then(() => undefined);
    }

    private attach(socket: Net.Socket): void {
        this.socket = socket;
        this.buffer = '';
        socket.setEncoding('utf8');
        socket.on('data', (chunk: string) => {
            this.buffer += chunk;
            let newline: number;
            while ((newline = this.buffer.indexOf('\n')) >= 0) {
                const line = this.buffer.slice(0, newline);
                this.buffer = this.buffer.slice(newline + 1);
                if (line.trim()) this.receive(line);
            }
        });
        socket.on('error', () => {
            /* 'close' follows */
        });
        socket.on('close', () => {
            if (this.socket !== socket) return;
            this.socket = null;
            this.failPending('The Reminders helper closed the connection.');
            if (!this.wanted || this.status.state === 'stopped') return;
            // Crashed, updated or killed: start it again, but don't loop forever.
            if (this.retries++ < 3) {
                this.setStatus({ ...this.status, state: 'starting' });
                this.retryTimer = window.setTimeout(() => void this.connect(), 1000 * this.retries);
            } else {
                this.setStatus({ state: 'error', message: 'The Reminders helper keeps stopping.' });
            }
        });
    }

    private receive(line: string): void {
        let msg: { id?: number; ok?: boolean; result?: unknown; error?: string; event?: string; reason?: string };
        try {
            msg = JSON.parse(line);
        } catch {
            return;
        }
        if (msg.event === 'changed') {
            this.scheduleReload();
        } else if (msg.event === 'bye' && msg.reason === 'user') {
            // Quit from its menu bar icon: respect that until asked to start again.
            this.wanted = false;
            this.reminders = [];
            this.setStatus({ state: 'stopped' });
        } else if (typeof msg.id === 'number') {
            const p = this.pending.get(msg.id);
            if (!p) return;
            this.pending.delete(msg.id);
            window.clearTimeout(p.timer);
            if (msg.ok) p.resolve(msg.result);
            else p.reject(new Error(msg.error || 'The Reminders helper reported an error.'));
        }
    }

    private request(method: string, params: Record<string, unknown> = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<unknown> {
        const socket = this.socket;
        if (!socket) return Promise.reject(new Error('Not connected to the Reminders helper.'));
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const timer = window.setTimeout(() => {
                this.pending.delete(id);
                reject(new Error('The Reminders helper did not answer.'));
            }, timeoutMs);
            this.pending.set(id, { resolve, reject, timer });
            socket.write(JSON.stringify({ id, method, params }) + '\n');
        });
    }

    private failPending(message: string): void {
        for (const p of this.pending.values()) {
            window.clearTimeout(p.timer);
            p.reject(new Error(message));
        }
        this.pending.clear();
    }

    private setStatus(status: HelperStatus): void {
        this.status = status;
        this.notify();
    }

    private notify(): void {
        this.onChange();
        for (const l of this.listeners) l();
    }

    // ---------- Reminders ----------

    private scheduleReload(): void {
        if (this.reloadTimer !== null) window.clearTimeout(this.reloadTimer);
        this.reloadTimer = window.setTimeout(() => {
            this.reloadTimer = null;
            void this.reload().catch(() => undefined);
        }, 150);
    }

    /** Re-reads what is turned on (reminders and/or calendar events) from the helper. */
    async reload(): Promise<void> {
        if (this.status.state !== 'connected') return;
        const hello = (await this.request('hello')) as Hello;
        this.status = { ...this.status, access: hello.access, calendarAccess: hello.calendarAccess, features: hello.features ?? [] };
        const jobs: Promise<void>[] = [];

        if (this.wants.reminders && hello.access === 'granted') {
            jobs.push(
                Promise.all([this.request('lists'), this.request('reminders', { completedDays: COMPLETED_DAYS })]).then(
                    ([lists, reminders]) => {
                        this.lists = Array.isArray(lists) ? (lists as ReminderList[]) : [];
                        this.reminders = Array.isArray(reminders) ? (reminders as Reminder[]) : [];
                        this.status.remindersError = undefined;
                    },
                    (e) => {
                        this.status.remindersError = errorText(e);
                    },
                ),
            );
        } else {
            this.lists = [];
            this.reminders = [];
        }

        if (this.wants.calendar && this.supportsCalendar && hello.calendarAccess === 'granted') {
            const start = window.moment().startOf('day');
            const end = start.clone().add(EVENT_DAYS, 'days');
            // Plain ISO 8601 in UTC, without milliseconds.
            const iso = (d: moment.Moment) => d.clone().utc().format('YYYY-MM-DDTHH:mm:ss[Z]');
            jobs.push(
                Promise.all([this.request('calendars'), this.request('events', { start: iso(start), end: iso(end) })]).then(
                    ([calendars, events]) => {
                        this.calendars = Array.isArray(calendars) ? (calendars as CalendarInfo[]) : [];
                        this.events = Array.isArray(events) ? (events as CalendarEvent[]) : [];
                        this.status.calendarError = undefined;
                    },
                    (e) => {
                        this.status.calendarError = errorText(e);
                    },
                ),
            );
        } else {
            this.calendars = [];
            this.events = [];
        }

        await Promise.all(jobs);
        this.notify();
    }

    async update(id: string, patch: ReminderPatch): Promise<Reminder> {
        const r = (await this.request('update', { id, ...patch })) as Reminder;
        this.replaceLocal(r);
        return r;
    }

    async create(patch: ReminderPatch & { title: string }): Promise<Reminder> {
        const r = (await this.request('create', { ...patch })) as Reminder;
        this.replaceLocal(r);
        return r;
    }

    async delete(id: string): Promise<void> {
        await this.request('delete', { id });
        this.reminders = this.reminders.filter((r) => r.id !== id);
        this.notify();
    }

    /** Shows the change at once; the helper's change event then reloads everything. */
    private replaceLocal(r: Reminder): void {
        const i = this.reminders.findIndex((x) => x.id === r.id);
        if (i >= 0) this.reminders[i] = r;
        else this.reminders.push(r);
        this.notify();
    }

    async requestCalendarAccess(): Promise<void> {
        const r = (await this.request('requestCalendarAccess', {}, 180_000)) as { access: string };
        this.setStatus({ ...this.status, calendarAccess: r.access });
        await this.reload();
    }

    /** Shows the event in the Calendar app (the right occurrence, for repeating events). */
    async openEvent(event: CalendarEvent): Promise<void> {
        await this.request('openEvent', { eventId: event.eventId, start: event.start, recurring: event.recurring });
    }

    async requestAccess(): Promise<void> {
        const r = (await this.request('requestAccess', {}, 180_000)) as { access: string };
        this.setStatus({ ...this.status, access: r.access });
        await this.reload();
    }

    openPrivacySettings(pane: 'reminders' | 'calendars' = 'reminders'): Promise<unknown> {
        return this.socket
            ? this.request('openPrivacySettings', { pane })
            : execFile('open', [`x-apple.systempreferences:com.apple.preference.security?Privacy_${pane === 'calendars' ? 'Calendars' : 'Reminders'}`]);
    }

    async showHelperWindow(): Promise<void> {
        if (!this.socket) this.start();
        await this.request('showWindow');
    }

    /** Opens the reminder in the Reminders app (or just the app, if macOS can't go to the item). */
    async openInRemindersApp(r: Reminder): Promise<void> {
        try {
            await execFile('open', [`x-apple-reminderkit://REMCDReminder/${r.externalId || r.id}`]);
        } catch {
            await execFile('open', ['-a', 'Reminders']);
        }
    }

    // ---------- Installing ----------

    /** The installed helper's version, from its Info.plist. */
    installedVersion(): string | null {
        try {
            const plist = node.fs.readFileSync(node.path.join(RemindersClient.appPath(), 'Contents', 'Info.plist'), 'utf8');
            return /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1] ?? null;
        } catch {
            return null;
        }
    }

    get updateAvailable(): boolean {
        const v = this.installedVersion();
        return v !== null && compareVersions(v, this.pluginVersion) < 0;
    }

    /**
     * Downloads the helper from this version's GitHub release, checks that it is
     * signed with the project's certificate, and installs it to
     * ~/Library/Application Support/TasksThingsView. Replaces an older copy.
     */
    async install(): Promise<void> {
        const { fs, path } = node;
        this.stop('installing');
        const dir = RemindersClient.supportDir();
        fs.mkdirSync(dir, { recursive: true });
        const work = fs.mkdtempSync(path.join(dir, 'download-'));
        try {
            const url = `${RELEASES}/${this.pluginVersion}/${HELPER_ZIP}`;
            const res = await requestUrl({ url, throw: false });
            if (res.status !== 200) throw new Error(`Download failed (HTTP ${res.status}) from ${url}`);
            const zip = path.join(work, HELPER_ZIP);
            fs.writeFileSync(zip, Buffer.from(res.arrayBuffer));
            await execFile('ditto', ['-x', '-k', zip, work]);
            const fresh = path.join(work, HELPER_APP);
            if (!fs.existsSync(fresh)) throw new Error('The download did not contain the helper app.');
            await verifySignature(fresh);

            // Ask a running helper to quit, so the old copy can be replaced.
            await this.quitRunningHelper();
            const target = RemindersClient.appPath();
            if (fs.existsSync(target)) fs.renameSync(target, path.join(work, 'previous.app'));
            fs.renameSync(fresh, target);
        } catch (e) {
            this.setStatus({ state: this.isInstalled() ? 'error' : 'not-installed', message: `Could not install the helper: ${errorText(e)}` });
            throw e;
        } finally {
            fs.rmSync(work, { recursive: true, force: true });
        }
        this.start();
    }

    private async quitRunningHelper(): Promise<void> {
        const socket = await this.tryConnect().catch(() => null);
        if (!socket) return;
        socket.write(JSON.stringify({ id: 0, method: 'quit' }) + '\n');
        await new Promise<void>((resolve) => {
            socket.once('close', () => resolve());
            window.setTimeout(() => {
                socket.destroy();
                resolve();
            }, 3000);
        });
        await sleep(300);
    }
}

/** Refuses a helper that isn't ours: bundle id and certificate must both match. */
export async function verifySignature(appPath: string): Promise<void> {
    const requirement = `=identifier "${HELPER_BUNDLE_ID}" and certificate leaf = H"${HELPER_CERT_SHA1}"`;
    try {
        await execFile('codesign', ['--verify', '--deep', '--strict', `-R${requirement}`, appPath]);
    } catch (e) {
        throw new Error(`the downloaded helper's signature is not valid (${errorText(e)})`);
    }
}

function execFile(cmd: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
        node.cp.execFile(cmd, args, { timeout: 60_000 }, (err, stdout, stderr) => {
            if (err) reject(new Error(String(stderr || err.message).trim()));
            else resolve(String(stdout));
        });
    });
}

function sleep(ms: number): Promise<void> {
    return new Promise((r) => window.setTimeout(r, ms));
}

function errorText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}
