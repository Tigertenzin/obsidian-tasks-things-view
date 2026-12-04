import AppKit

// Tasks Things View Helper: gives the Obsidian plugin access to Apple
// Reminders through EventKit. It holds its own Reminders permission, talks to
// the plugin over a Unix socket, and lives in the menu bar.
//
//   --managed           started by the plugin: quit when no Obsidian window is connected
//   --render-icon DIR   write the app icon .iconset to DIR and exit (used by build.sh)

let protocolVersion = 1
let args = CommandLine.arguments

if let i = args.firstIndex(of: "--render-icon"), i + 1 < args.count {
    do {
        try Icon.writeIconset(to: args[i + 1])
        exit(0)
    } catch {
        FileHandle.standardError.write("\(error)\n".data(using: .utf8)!)
        exit(1)
    }
}

signal(SIGPIPE, SIG_IGN)
let app = NSApplication.shared
let delegate = AppDelegate(managed: args.contains("--managed"))
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
