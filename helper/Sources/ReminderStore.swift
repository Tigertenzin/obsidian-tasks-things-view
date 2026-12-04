import AppKit
import EventKit
import Foundation

/// A request failed; `message` is shown to the user by the plugin.
struct HelperError: Error {
    let message: String
    init(_ message: String) { self.message = message }
}

/// All Apple Reminders access, through EventKit's public API only.
/// Every method must be called on `queue`.
final class ReminderStore {
    let queue = DispatchQueue(label: "ttv.helper.store")
    private var store = EKEventStore()
    /// Called (on an arbitrary queue) when reminders change anywhere: here, in
    /// the Reminders app, or on another device through iCloud.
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
        switch EKEventStore.authorizationStatus(for: .reminder) {
        case .notDetermined: return "notDetermined"
        case .restricted: return "restricted"
        case .denied: return "denied"
        case .fullAccess: return "granted"
        case .writeOnly: return "writeOnly"
        @unknown default: return "unknown"
        }
    }

    static var hasAccess: Bool { access == "granted" }

    /// Shows the system permission prompt if it has not been answered yet.
    /// Shows macOS's permission dialog. The helper runs in the background, so
    /// it comes to the front first; otherwise the dialog (and the "Allow Full
    /// Access" confirmation after it) can open behind other windows.
    func requestAccess(_ done: @escaping (Bool) -> Void) {
        DispatchQueue.main.sync { NSApp.activate(ignoringOtherApps: true) }
        store.requestFullAccessToReminders { [weak self] granted, _ in
            guard let self else { return }
            self.queue.async {
                if granted {
                    // A store created before access was granted sees nothing; start fresh.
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
        guard Self.hasAccess else { throw HelperError("Reminders access has not been allowed.") }
    }

    // MARK: Reading

    func lists() throws -> [[String: Any]] {
        try requireAccess()
        let fallback = store.defaultCalendarForNewReminders()?.calendarIdentifier
        return store.calendars(for: .reminder)
            .sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
            .map { cal in
                [
                    "id": cal.calendarIdentifier,
                    "title": cal.title,
                    "color": hex(cal.cgColor),
                    "source": cal.source?.title ?? "",
                    "writable": cal.allowsContentModifications,
                    "isDefault": cal.calendarIdentifier == fallback,
                ]
            }
    }

    /// Open reminders, plus reminders completed on or after `completedSince`.
    func reminders(completedSince: Date?) throws -> [[String: Any]] {
        try requireAccess()
        var result = fetch(store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: nil))
        if let since = completedSince {
            result += fetch(store.predicateForCompletedReminders(withCompletionDateStarting: since, ending: nil, calendars: nil))
        }
        return result.map(encode)
    }

    private func fetch(_ predicate: NSPredicate) -> [EKReminder] {
        let done = DispatchSemaphore(value: 0)
        var out: [EKReminder] = []
        store.fetchReminders(matching: predicate) { reminders in
            out = reminders ?? []
            done.signal()
        }
        done.wait()
        return out
    }

    private func find(_ params: [String: Any]) throws -> EKReminder {
        guard let id = params["id"] as? String, !id.isEmpty else { throw HelperError("Missing reminder id.") }
        guard let reminder = store.calendarItem(withIdentifier: id) as? EKReminder else {
            throw HelperError("That reminder no longer exists.")
        }
        return reminder
    }

    // MARK: Writing

    func create(_ params: [String: Any]) throws -> [String: Any] {
        try requireAccess()
        let title = (params["title"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { throw HelperError("A reminder needs a title.") }
        let reminder = EKReminder(eventStore: store)
        reminder.calendar = store.defaultCalendarForNewReminders()
        try apply(params, to: reminder)
        guard reminder.calendar != nil else { throw HelperError("There is no Reminders list to add to.") }
        try store.save(reminder, commit: true)
        return encode(reminder)
    }

    func update(_ params: [String: Any]) throws -> [String: Any] {
        try requireAccess()
        let reminder = try find(params)
        try apply(params, to: reminder)
        try store.save(reminder, commit: true)
        return encode(reminder)
    }

    func delete(_ params: [String: Any]) throws {
        try requireAccess()
        try store.remove(try find(params), commit: true)
    }

    /// Applies the fields present in `params`; absent fields are left alone.
    private func apply(_ params: [String: Any], to reminder: EKReminder) throws {
        if let title = params["title"] as? String {
            let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { throw HelperError("A reminder needs a title.") }
            reminder.title = trimmed
        }
        if let notes = params["notes"] as? String {
            reminder.notes = notes.isEmpty ? nil : notes
        }
        if let priority = params["priority"] as? Int {
            guard (0...9).contains(priority) else { throw HelperError("Priority must be 0–9.") }
            reminder.priority = priority
        }
        if let listId = params["listId"] as? String, !listId.isEmpty {
            guard let cal = store.calendar(withIdentifier: listId) else { throw HelperError("That Reminders list no longer exists.") }
            guard cal.allowsContentModifications else { throw HelperError("The list \"\(cal.title)\" is read-only.") }
            reminder.calendar = cal
        }
        if params.keys.contains("due") {
            try setDue(params["due"] as? [String: Any], on: reminder)
        }
        if let completed = params["completed"] as? Bool {
            reminder.isCompleted = completed
        }
    }

    /// `due` is nil to clear, or {"date": "YYYY-MM-DD", "time": "HH:mm" (optional)}.
    private func setDue(_ due: [String: Any]?, on reminder: EKReminder) throws {
        let oldAlarmDate = dueDate(of: reminder)
        guard let due else {
            if reminder.hasRecurrenceRules { throw HelperError("A repeating reminder needs a due date.") }
            reminder.dueDateComponents = nil
            reminder.startDateComponents = nil
            replaceDueAlarm(on: reminder, old: oldAlarmDate, new: nil)
            return
        }
        guard let date = due["date"] as? String, let ymd = parseDate(date) else { throw HelperError("Due date must be YYYY-MM-DD.") }
        var comps = DateComponents()
        comps.calendar = Calendar(identifier: .gregorian)
        comps.year = ymd.0
        comps.month = ymd.1
        comps.day = ymd.2
        var timed = false
        if let time = due["time"] as? String, !time.isEmpty {
            guard let hm = parseTime(time) else { throw HelperError("Due time must be HH:mm.") }
            comps.hour = hm.0
            comps.minute = hm.1
            comps.timeZone = TimeZone.current
            timed = true
        }
        reminder.dueDateComponents = comps
        // The Reminders app keeps the start date equal to the due date.
        if reminder.startDateComponents != nil { reminder.startDateComponents = comps }
        let newAlarm = timed ? comps.calendar?.date(from: comps) : nil
        replaceDueAlarm(on: reminder, old: oldAlarmDate, new: newAlarm)
    }

    /// A timed reminder notifies through an alarm at its due time. Moves that
    /// alarm with the due date; other alarms (relative, location) are kept.
    private func replaceDueAlarm(on reminder: EKReminder, old: Date?, new: Date?) {
        for alarm in reminder.alarms ?? [] {
            guard let at = alarm.absoluteDate else { continue }
            if let old, abs(at.timeIntervalSince(old)) < 60 { reminder.removeAlarm(alarm) }
        }
        if let new { reminder.addAlarm(EKAlarm(absoluteDate: new)) }
    }

    private func dueDate(of reminder: EKReminder) -> Date? {
        guard let comps = reminder.dueDateComponents, comps.hour != nil else { return nil }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = comps.timeZone ?? .current
        return cal.date(from: comps)
    }

    // MARK: Encoding

    func encode(_ r: EKReminder) -> [String: Any] {
        var d: [String: Any] = [
            "id": r.calendarItemIdentifier,
            "externalId": r.calendarItemExternalIdentifier ?? "",
            "title": r.title ?? "",
            "notes": r.notes ?? "",
            "listId": r.calendar?.calendarIdentifier ?? "",
            "listTitle": r.calendar?.title ?? "",
            "listColor": r.calendar.map { hex($0.cgColor) } ?? "",
            "completed": r.isCompleted,
            "priority": r.priority,
        ]
        if let c = r.completionDate { d["completionDate"] = isoFormatter.string(from: c) }
        if let m = r.lastModifiedDate { d["modified"] = isoFormatter.string(from: m) }
        if let url = r.url { d["url"] = url.absoluteString }
        if let comps = r.dueDateComponents, comps.year != nil, comps.month != nil, comps.day != nil {
            if comps.hour != nil, let at = dueDate(of: r) {
                // Show a timed reminder in this Mac's time zone.
                let local = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: at)
                d["dueDate"] = String(format: "%04d-%02d-%02d", local.year!, local.month!, local.day!)
                d["dueTime"] = String(format: "%02d:%02d", local.hour!, local.minute!)
            } else {
                d["dueDate"] = String(format: "%04d-%02d-%02d", comps.year!, comps.month!, comps.day!)
            }
        }
        if let rule = r.recurrenceRules?.first { d["recurrence"] = describe(rule) }
        return d
    }
}

private let isoFormatter: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime]
    return f
}()

private func parseDate(_ s: String) -> (Int, Int, Int)? {
    let parts = s.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3, (1...12).contains(parts[1]), (1...31).contains(parts[2]) else { return nil }
    return (parts[0], parts[1], parts[2])
}

private func parseTime(_ s: String) -> (Int, Int)? {
    let parts = s.split(separator: ":").compactMap { Int($0) }
    guard parts.count == 2, (0...23).contains(parts[0]), (0...59).contains(parts[1]) else { return nil }
    return (parts[0], parts[1])
}

func hex(_ color: CGColor?) -> String {
    guard let color, let rgb = color.converted(to: CGColorSpace(name: CGColorSpace.sRGB)!, intent: .defaultIntent, options: nil),
          let c = rgb.components, c.count >= 3 else { return "" }
    return String(format: "#%02X%02X%02X", Int(c[0] * 255), Int(c[1] * 255), Int(c[2] * 255))
}

/// "every day", "every 2 weeks", "every month"…
func describe(_ rule: EKRecurrenceRule) -> String {
    let unit: String
    switch rule.frequency {
    case .daily: unit = "day"
    case .weekly: unit = "week"
    case .monthly: unit = "month"
    case .yearly: unit = "year"
    @unknown default: unit = "period"
    }
    return rule.interval > 1 ? "every \(rule.interval) \(unit)s" : "every \(unit)"
}
