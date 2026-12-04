import AppKit
import SwiftUI

// MARK: Menu bar

final class StatusItemController: NSObject, NSMenuDelegate {
    private unowned let app: AppDelegate
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    private let menu = NSMenu()

    init(app: AppDelegate) {
        self.app = app
        super.init()
        item.button?.image = Icon.menuBarImage()
        item.button?.toolTip = "Tasks Things View Helper"
        menu.delegate = self
        item.menu = menu
    }

    func refresh() {
        item.button?.appearsDisabled = !ReminderStore.hasAccess
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let title = NSMenuItem(title: "Tasks Things View Helper \(AppDelegate.version)", action: nil, keyEquivalent: "")
        title.isEnabled = false
        menu.addItem(title)

        switch ReminderStore.access {
        case "granted":
            menu.addItem(info("Reminders access: allowed"))
        case "notDetermined":
            menu.addItem(action("Allow Reminders Access…", #selector(requestAccess)))
        default:
            menu.addItem(info("Reminders access: not allowed"))
            menu.addItem(action("Open Privacy Settings…", #selector(openPrivacy)))
        }
        let n = app.clientCount
        menu.addItem(info(n == 0 ? "Obsidian: not connected" : n == 1 ? "Obsidian: connected" : "Obsidian: \(n) windows connected"))
        menu.addItem(.separator())
        menu.addItem(action("Show Reminders…", #selector(showBrowser), key: "r"))
        menu.addItem(.separator())
        menu.addItem(action("Quit", #selector(quit), key: "q"))
    }

    private func info(_ text: String) -> NSMenuItem {
        let item = NSMenuItem(title: text, action: nil, keyEquivalent: "")
        item.isEnabled = false
        return item
    }

    private func action(_ text: String, _ selector: Selector, key: String = "") -> NSMenuItem {
        let item = NSMenuItem(title: text, action: selector, keyEquivalent: key)
        item.target = self
        return item
    }

    @objc private func requestAccess() { app.requestAccess() }
    @objc private func openPrivacy() { AppDelegate.openPrivacySettings() }
    @objc private func showBrowser() { app.showBrowser() }
    @objc private func quit() { app.quitByUser() }
}

// MARK: Reminders window

struct ReminderRow: Identifiable {
    let id: String
    let title: String
    let list: String
    let listColor: Color
    let completed: Bool
    let due: String?
    let overdue: Bool
    let priority: Int
    let recurrence: String?
    let notes: String
}

final class BrowserModel: ObservableObject {
    @Published var access = ReminderStore.access
    @Published var rows: [ReminderRow] = []
    @Published var showCompleted = false { didSet { reload() } }
    @Published var search = ""
    @Published var loadedAt: Date?
    @Published var error: String?
    private unowned let app: AppDelegate

    init(app: AppDelegate) { self.app = app }

    func reload() {
        let showCompleted = self.showCompleted
        app.store.queue.async {
            let access = ReminderStore.access
            var rows: [ReminderRow] = []
            var failure: String?
            if access == "granted" {
                do {
                    let raw = try self.app.store.reminders(completedSince: showCompleted ? Date().addingTimeInterval(-30 * 86400) : nil)
                    rows = raw.map(Self.row).sorted(by: Self.order)
                } catch let e as HelperError {
                    failure = e.message
                } catch {
                    failure = error.localizedDescription
                }
            }
            DispatchQueue.main.async {
                self.access = access
                self.rows = rows
                self.error = failure
                self.loadedAt = Date()
            }
        }
    }

    var filtered: [ReminderRow] {
        let q = search.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return rows }
        return rows.filter { $0.title.localizedCaseInsensitiveContains(q) || $0.notes.localizedCaseInsensitiveContains(q) }
    }

    var grouped: [(list: String, color: Color, rows: [ReminderRow])] {
        var order: [String] = []
        var groups: [String: [ReminderRow]] = [:]
        for row in filtered {
            if groups[row.list] == nil { order.append(row.list) }
            groups[row.list, default: []].append(row)
        }
        return order.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
            .map { (list: $0, color: groups[$0]!.first!.listColor, rows: groups[$0]!) }
    }

    func requestAccess() { app.requestAccess() }

    private static func row(_ d: [String: Any]) -> ReminderRow {
        let dueDate = d["dueDate"] as? String
        let dueTime = d["dueTime"] as? String
        var due: String?
        var overdue = false
        if let dueDate {
            let today = String(ISO8601DateFormatter.string(from: Date(), timeZone: .current, formatOptions: [.withFullDate]))
            overdue = dueDate < today && (d["completed"] as? Bool) != true
            due = [Self.friendly(dueDate, today: today), dueTime].compactMap { $0 }.joined(separator: " ")
        }
        return ReminderRow(
            id: d["id"] as? String ?? UUID().uuidString,
            title: d["title"] as? String ?? "",
            list: d["listTitle"] as? String ?? "",
            listColor: Color(hexString: d["listColor"] as? String ?? ""),
            completed: d["completed"] as? Bool ?? false,
            due: due,
            overdue: overdue,
            priority: d["priority"] as? Int ?? 0,
            recurrence: d["recurrence"] as? String,
            notes: d["notes"] as? String ?? ""
        )
    }

    private static func friendly(_ ymd: String, today: String) -> String {
        if ymd == today { return "Today" }
        let parser = DateFormatter()
        parser.dateFormat = "yyyy-MM-dd"
        guard let date = parser.date(from: ymd) else { return ymd }
        let out = DateFormatter()
        out.setLocalizedDateFormatFromTemplate(ymd.hasPrefix(String(today.prefix(4))) ? "EEE MMM d" : "MMM d yyyy")
        return out.string(from: date)
    }

    private static func order(_ a: ReminderRow, _ b: ReminderRow) -> Bool {
        if a.completed != b.completed { return !a.completed }
        switch (a.due, b.due) {
        case (nil, nil): return a.title.localizedStandardCompare(b.title) == .orderedAscending
        case (nil, _): return false
        case (_, nil): return true
        default: return (a.due ?? "") < (b.due ?? "")
        }
    }
}

struct BrowserView: View {
    @ObservedObject var model: BrowserModel

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            content
        }
        .frame(minWidth: 360, minHeight: 420)
    }

    private var header: some View {
        HStack(spacing: 10) {
            Image(nsImage: NSApp.applicationIconImage)
                .resizable()
                .frame(width: 34, height: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text("Reminders seen by Tasks Things View").font(.headline)
                Text(subtitle).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Toggle("Completed", isOn: $model.showCompleted)
                .toggleStyle(.checkbox)
                .font(.caption)
            Button {
                model.reload()
            } label: {
                Image(systemName: "arrow.clockwise")
            }
            .buttonStyle(.borderless)
            .help("Reload")
        }
        .padding(12)
    }

    private var subtitle: String {
        guard model.access == "granted" else { return "No access to Reminders yet" }
        let open = model.rows.filter { !$0.completed }.count
        let lists = Set(model.rows.map(\.list)).count
        return "\(open) open in \(lists) list\(lists == 1 ? "" : "s")"
    }

    @ViewBuilder private var content: some View {
        if model.access != "granted" {
            VStack(spacing: 12) {
                Image(systemName: "lock").font(.system(size: 28)).foregroundStyle(.secondary)
                Text(model.access == "notDetermined"
                     ? "Allow access so your reminders can appear in Obsidian."
                     : "Reminders access is turned off for this helper.")
                    .multilineTextAlignment(.center)
                if model.access == "notDetermined" {
                    Button("Allow Reminders Access…") { model.requestAccess() }
                } else {
                    Button("Open Privacy Settings…") { AppDelegate.openPrivacySettings() }
                }
            }
            .padding(30)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let error = model.error {
            Text(error).foregroundStyle(.red).padding().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            VStack(spacing: 0) {
                TextField("Search", text: $model.search)
                    .textFieldStyle(.roundedBorder)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                List {
                    ForEach(model.grouped, id: \.list) { group in
                        Section {
                            ForEach(group.rows) { row in
                                ReminderRowView(row: row, color: group.color)
                            }
                        } header: {
                            HStack(spacing: 6) {
                                Circle().fill(group.color).frame(width: 8, height: 8)
                                Text(group.list)
                                Text("\(group.rows.count)").foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                .listStyle(.inset)
            }
        }
    }
}

struct ReminderRowView: View {
    let row: ReminderRow
    let color: Color

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: row.completed ? "checkmark.circle.fill" : "circle")
                .foregroundStyle(row.completed ? color : .secondary)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    if row.priority > 0 {
                        Text(String(repeating: "!", count: row.priority <= 4 ? 3 : row.priority == 5 ? 2 : 1))
                            .foregroundStyle(.orange).fontWeight(.semibold)
                    }
                    Text(row.title.isEmpty ? "(untitled)" : row.title)
                        .foregroundStyle(row.completed ? .secondary : .primary)
                }
                if row.due != nil || row.recurrence != nil {
                    HStack(spacing: 6) {
                        if let due = row.due {
                            Text(due).foregroundStyle(row.overdue ? .red : .secondary)
                        }
                        if let rec = row.recurrence {
                            Label(rec, systemImage: "repeat").foregroundStyle(.secondary)
                        }
                    }
                    .font(.caption)
                }
            }
        }
        .padding(.vertical, 2)
    }
}

final class BrowserWindowController: NSObject, NSWindowDelegate {
    private unowned let app: AppDelegate
    private let model: BrowserModel
    private(set) var window: NSWindow?

    init(app: AppDelegate) {
        self.app = app
        self.model = BrowserModel(app: app)
        super.init()
    }

    func show() {
        if window == nil {
            let w = NSWindow(contentViewController: NSHostingController(rootView: BrowserView(model: model)))
            w.title = "Tasks Things View Helper"
            w.setContentSize(NSSize(width: 420, height: 560))
            w.isReleasedWhenClosed = false
            w.delegate = self
            w.center()
            window = w
        }
        model.reload()
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
    }

    func reload() {
        if window?.isVisible == true { model.reload() }
    }

    func windowWillClose(_ notification: Notification) {
        app.browserClosed()
    }
}

extension Color {
    init(hexString: String) {
        let s = hexString.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        guard s.count == 6, let v = Int(s, radix: 16) else {
            self = .accentColor
            return
        }
        self = Color(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}
