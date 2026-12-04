import AppKit

final class AppDelegate: NSObject, NSApplicationDelegate {
    /// Started by the plugin: quits once no Obsidian window has been connected for a while.
    let managed: Bool
    let store = ReminderStore()
    let calendar = CalendarStore()
    private var server: SocketServer!
    private var statusItem: StatusItemController!
    private var browser: BrowserWindowController?
    private(set) var clientCount = 0
    private var idleTimer: Timer?
    private var changeTimer: DispatchWorkItem?
    private var accessTimer: Timer?
    private var lastAccess = (reminders: ReminderStore.access, calendar: CalendarStore.access)

    static var version: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "dev"
    }

    init(managed: Bool) {
        self.managed = managed
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let path = Self.socketPath()
        if SocketServer.isServing(path: path) {
            // Another copy is already running (e.g. opened twice); leave it in charge.
            NSApp.terminate(nil)
            return
        }
        server = SocketServer(path: path)
        server.onRequest = { [weak self] client, request in self?.handle(request, from: client) }
        server.onClientCount = { [weak self] count in self?.clientCountChanged(count) }
        do {
            try server.start()
        } catch {
            NSLog("Tasks Things View Helper: could not listen on \(path): \(error)")
            NSApp.terminate(nil)
            return
        }

        store.onChange = { [weak self] in self?.remindersChanged() }
        calendar.onChange = { [weak self] in self?.remindersChanged() }
        statusItem = StatusItemController(app: self)
        // Notice permission changes made anywhere (the dialog, System Settings, tccutil).
        accessTimer = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in self?.checkAccess() }

        // Started by the plugin, it asks only for what is turned on in Obsidian.
        if !managed && ReminderStore.access == "notDetermined" {
            store.queue.async { self.store.requestAccess { _ in self.remindersChanged() } }
        }
        // Opened by hand (Finder, Spotlight): show what it can see.
        if !managed { showBrowser() }
        // Started by the plugin but nothing connected: don't linger.
        if managed { scheduleIdleQuit(after: 60) }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showBrowser()
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        server?.broadcast(["event": "bye"])
        server?.stop()
    }

    /// ~/Library/Application Support/TasksThingsView/helper.sock, or a temp-folder
    /// path if that is too long for a socket. Must match src/remindersClient.ts.
    static func socketPath() -> String {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("TasksThingsView")
        try? FileManager.default.createDirectory(at: support, withIntermediateDirectories: true)
        let path = support.appendingPathComponent("helper.sock").path
        if path.utf8.count <= 100 { return path }
        return (NSTemporaryDirectory() as NSString).appendingPathComponent("ttv-helper.sock")
    }

    // MARK: Lifecycle

    private func clientCountChanged(_ count: Int) {
        clientCount = count
        statusItem.refresh()
        if count > 0 {
            idleTimer?.invalidate()
            idleTimer = nil
        } else if managed {
            scheduleIdleQuit(after: 15)
        }
    }

    private func scheduleIdleQuit(after seconds: TimeInterval) {
        idleTimer?.invalidate()
        idleTimer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
            guard let self, self.clientCount == 0, self.browser?.window?.isVisible != true else { return }
            NSApp.terminate(nil)
        }
    }

    func browserClosed() {
        if managed && clientCount == 0 { scheduleIdleQuit(after: 15) }
    }

    func quitByUser() {
        server.broadcast(["event": "bye", "reason": "user"])
        // Let the message go out before exiting.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { NSApp.terminate(nil) }
    }

    // MARK: Reminders

    private func checkAccess() {
        let now = (reminders: ReminderStore.access, calendar: CalendarStore.access)
        guard now != lastAccess else { return }
        if now.reminders != lastAccess.reminders { store.queue.async { self.store.accessChanged() } }
        if now.calendar != lastAccess.calendar { calendar.queue.async { self.calendar.accessChanged() } }
        lastAccess = now
        // Obsidian re-reads (and picks up the new access) on "changed".
        store.queue.async { self.calendar.queue.async { self.remindersChanged() } }
    }

    /// Coalesces bursts of change notifications (one save can send several).
    private func remindersChanged() {
        DispatchQueue.main.async {
            self.changeTimer?.cancel()
            let work = DispatchWorkItem {
                self.server.broadcast(["event": "changed"])
                self.statusItem.refresh()
                self.browser?.reload()
            }
            self.changeTimer = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: work)
        }
    }

    func requestAccess() {
        store.queue.async {
            self.store.requestAccess { _ in self.remindersChanged() }
        }
    }

    func showBrowser() {
        if browser == nil { browser = BrowserWindowController(app: self) }
        browser?.show()
    }

    /// ISO 8601, with or without fractional seconds (JavaScript's toISOString has them).
    static func parseISO(_ s: String) -> Date? {
        let plain = ISO8601DateFormatter()
        if let date = plain.date(from: s) { return date }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fractional.date(from: s)
    }

    /// Shows an event in the Calendar app. A repeating event's occurrence is
    /// addressed by its start time (UTC), the way Calendar's own links do it.
    static func openEvent(id: String, start: Date?, recurring: Bool) -> Bool {
        let escaped = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? id
        var path = escaped
        if recurring, let start {
            let f = DateFormatter()
            f.locale = Locale(identifier: "en_US_POSIX")
            f.timeZone = TimeZone(identifier: "UTC")
            f.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
            path = "\(f.string(from: start))/\(escaped)"
        }
        var opened = false
        DispatchQueue.main.sync {
            if !id.isEmpty, let url = URL(string: "ical://ekevent/\(path)?method=show&options=more") {
                opened = NSWorkspace.shared.open(url)
            }
            if !opened, let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.iCal") {
                NSWorkspace.shared.openApplication(at: app, configuration: NSWorkspace.OpenConfiguration())
                opened = true
            }
        }
        return opened
    }

    static func openPrivacySettings(calendars: Bool = false) {
        let pane = calendars ? "Privacy_Calendars" : "Privacy_Reminders"
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane)") {
            NSWorkspace.shared.open(url)
        }
    }

    // MARK: Requests

    private func handle(_ request: [String: Any], from client: SocketServer.Client) {
        let id = request["id"] ?? NSNull()
        let method = request["method"] as? String ?? ""
        let params = request["params"] as? [String: Any] ?? [:]

        func reply(_ result: Any) { client.send(["id": id, "ok": true, "result": result]) }
        func fail(_ message: String) { client.send(["id": id, "ok": false, "error": message]) }

        if method == "requestCalendarAccess" {
            calendar.queue.async {
                self.calendar.requestAccess { granted in
                    self.remindersChanged()
                    reply(["access": CalendarStore.access, "granted": granted])
                }
            }
            return
        }
        if ["calendars", "events", "openEvent"].contains(method) {
            calendar.queue.async {
                do {
                    switch method {
                    case "calendars":
                        reply(try self.calendar.calendars())
                    case "events":
                        // {"start": ISO date-time, "end": ISO date-time}
                        guard let start = (params["start"] as? String).flatMap(Self.parseISO),
                              let end = (params["end"] as? String).flatMap(Self.parseISO), end > start else {
                            throw HelperError("events needs a start and end.")
                        }
                        reply(try self.calendar.events(from: start, to: end))
                    default: // openEvent
                        let opened = Self.openEvent(id: params["eventId"] as? String ?? "",
                                                    start: (params["start"] as? String).flatMap(Self.parseISO),
                                                    recurring: params["recurring"] as? Bool ?? false)
                        reply(opened)
                    }
                } catch let e as HelperError {
                    fail(e.message)
                } catch {
                    fail(error.localizedDescription)
                }
            }
            return
        }

        if method == "requestAccess" {
            store.queue.async {
                self.store.requestAccess { granted in
                    self.remindersChanged()
                    reply(["access": ReminderStore.access, "granted": granted])
                }
            }
            return
        }

        store.queue.async {
            do {
                switch method {
                case "hello":
                    reply([
                        "protocol": protocolVersion,
                        "version": Self.version,
                        "access": ReminderStore.access,
                        "calendarAccess": CalendarStore.access,
                        "features": ["reminders", "calendar"],
                        "managed": self.managed,
                    ])
                case "lists":
                    reply(try self.store.lists())
                case "reminders":
                    var since: Date?
                    if let days = params["completedDays"] as? Int, days > 0 {
                        since = Calendar.current.date(byAdding: .day, value: -days, to: Calendar.current.startOfDay(for: Date()))
                    }
                    reply(try self.store.reminders(completedSince: since))
                // EventKit doesn't announce this process's own saves, so tell every
                // connected window (other vaults, the helper window) ourselves.
                case "create":
                    reply(try self.store.create(params))
                    self.remindersChanged()
                case "update":
                    reply(try self.store.update(params))
                    self.remindersChanged()
                case "delete":
                    try self.store.delete(params)
                    reply(true)
                    self.remindersChanged()
                case "openPrivacySettings":
                    let calendars = params["pane"] as? String == "calendars"
                    DispatchQueue.main.async { Self.openPrivacySettings(calendars: calendars) }
                    reply(true)
                case "quit":
                    // Asked by the plugin before it replaces this app with a newer version.
                    reply(true)
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { NSApp.terminate(nil) }
                case "showWindow":
                    DispatchQueue.main.async { self.showBrowser() }
                    reply(true)
                default:
                    fail("Unknown request \"\(method)\".")
                }
            } catch let e as HelperError {
                fail(e.message)
            } catch {
                fail(error.localizedDescription)
            }
        }
    }
}
