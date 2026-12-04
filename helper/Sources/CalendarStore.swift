import AppKit
import EventKit
import Foundation

/// Read-only access to calendar events: every calendar the Calendar app shows
/// (iCloud, Google, Exchange, subscriptions…), through EventKit's public API.
/// Every method must be called on `queue`.
final class CalendarStore {
    let queue = DispatchQueue(label: "ttv.helper.calendar")
    private var store = EKEventStore()
    var onChange: (() -> Void)?
    private var observer: NSObjectProtocol?

    init() {
        observe()
    }

    private func observe() {
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: nil) { [weak self] _ in
            self?.onChange?()
        }
    }

    static var access: String {
        switch EKEventStore.authorizationStatus(for: .event) {
        case .notDetermined: return "notDetermined"
        case .restricted: return "restricted"
        case .denied: return "denied"
        case .fullAccess: return "granted"
        case .writeOnly: return "writeOnly"
        @unknown default: return "unknown"
        }
    }

    static var hasAccess: Bool { access == "granted" }

    /// Shows macOS's permission dialog. The helper runs in the background, so
    /// it comes to the front first; otherwise the dialog (and the "Allow Full
    /// Access" confirmation after it) can open behind other windows.
    func requestAccess(_ done: @escaping (Bool) -> Void) {
        DispatchQueue.main.sync { NSApp.activate(ignoringOtherApps: true) }
        store.requestFullAccessToEvents { [weak self] granted, _ in
            guard let self else { return }
            self.queue.async {
                if granted {
                    self.store = EKEventStore()
                    self.observe()
                }
                done(granted)
            }
        }
    }

    /// After access was granted elsewhere (System Settings): a store created
    /// before that sees nothing, so start a fresh one.
    func accessChanged() {
        store = EKEventStore()
        observe()
    }

    private func requireAccess() throws {
        guard Self.hasAccess else { throw HelperError("Calendar access has not been allowed.") }
    }

    func calendars() throws -> [[String: Any]] {
        try requireAccess()
        return store.calendars(for: .event)
            .sorted {
                let a = $0.source?.title ?? "", b = $1.source?.title ?? ""
                return a == b ? $0.title.localizedStandardCompare($1.title) == .orderedAscending : a.localizedStandardCompare(b) == .orderedAscending
            }
            .map { cal in
                [
                    "id": cal.calendarIdentifier,
                    "title": cal.title,
                    "color": hex(cal.cgColor),
                    "source": cal.source?.title ?? "",
                    "kind": kind(cal.type),
                    // Holiday calendars (Apple's built-in one, Google's "Holidays in …") are off by default.
                    "isHoliday": cal.title.localizedCaseInsensitiveContains("holiday"),
                ]
            }
    }

    /// Event occurrences starting before `end` and ending after `start` (recurring events expanded).
    func events(from start: Date, to end: Date) throws -> [[String: Any]] {
        try requireAccess()
        let predicate = store.predicateForEvents(withStart: start, end: end, calendars: nil)
        return store.events(matching: predicate)
            .sorted { $0.startDate < $1.startDate }
            .map(encode)
    }

    private func encode(_ e: EKEvent) -> [String: Any] {
        var d: [String: Any] = [
            "id": "\(e.eventIdentifier ?? e.calendarItemIdentifier)|\(isoFormatter.string(from: e.startDate))",
            "eventId": e.eventIdentifier ?? "",
            "title": e.title ?? "",
            "start": isoFormatter.string(from: e.startDate),
            "end": isoFormatter.string(from: e.endDate),
            "allDay": e.isAllDay,
            "calendarId": e.calendar?.calendarIdentifier ?? "",
            "calendarTitle": e.calendar?.title ?? "",
            "color": e.calendar.map { hex($0.cgColor) } ?? "",
            "recurring": e.hasRecurrenceRules,
            "canceled": e.status == .canceled,
            "declined": e.attendees?.contains { $0.isCurrentUser && $0.participantStatus == .declined } ?? false,
        ]
        if let location = e.location, !location.isEmpty { d["location"] = location }
        if let url = e.url { d["url"] = url.absoluteString }
        // Only for finding a meeting link; long invitation texts are cut short.
        if let notes = e.notes, !notes.isEmpty { d["notes"] = String(notes.prefix(4000)) }
        return d
    }

    private func kind(_ type: EKCalendarType) -> String {
        switch type {
        case .local: return "local"
        case .calDAV: return "calDAV"
        case .exchange: return "exchange"
        case .subscription: return "subscription"
        case .birthday: return "birthday"
        @unknown default: return "other"
        }
    }
}

private let isoFormatter: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime]
    return f
}()
