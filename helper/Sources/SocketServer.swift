import Foundation

/// A Unix-domain socket that the Obsidian plugin connects to. Messages are
/// JSON objects, one per line, in both directions.
///   request:  {"id": 1, "method": "reminders", "params": {...}}
///   response: {"id": 1, "ok": true, "result": ...} or {"id": 1, "ok": false, "error": "..."}
///   event:    {"event": "changed"}
final class SocketServer {
    final class Client {
        let fd: Int32
        fileprivate var buffer = Data()
        fileprivate var source: DispatchSourceRead?
        private let writeQueue = DispatchQueue(label: "ttv.helper.client.write")

        init(fd: Int32) { self.fd = fd }

        func send(_ message: [String: Any]) {
            guard var data = try? JSONSerialization.data(withJSONObject: message) else { return }
            data.append(0x0A)
            writeQueue.async { [fd] in
                data.withUnsafeBytes { raw in
                    guard var p = raw.baseAddress else { return }
                    var left = raw.count
                    while left > 0 {
                        let n = Darwin.write(fd, p, left)
                        if n <= 0 {
                            if n < 0 && errno == EINTR { continue }
                            return // The reader closes the connection.
                        }
                        p += n
                        left -= n
                    }
                }
            }
        }
    }

    let path: String
    private let queue = DispatchQueue(label: "ttv.helper.server")
    private var listenFD: Int32 = -1
    private var acceptSource: DispatchSourceRead?
    private var clients: [Int32: Client] = [:]
    /// Called on the server queue for each request.
    var onRequest: ((Client, [String: Any]) -> Void)?
    /// Called on the main queue with the number of connected clients.
    var onClientCount: ((Int) -> Void)?

    init(path: String) { self.path = path }

    /// True if another helper is already listening on `path`.
    static func isServing(path: String) -> Bool {
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        var addr = makeAddress(path)
        let size = socklen_t(MemoryLayout<sockaddr_un>.size)
        return withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, size) == 0 }
        }
    }

    func start() throws {
        unlink(path)
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw HelperError("socket() failed: \(errno)") }
        var addr = Self.makeAddress(path)
        let size = socklen_t(MemoryLayout<sockaddr_un>.size)
        let bound = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, size) }
        }
        guard bound == 0 else { close(fd); throw HelperError("bind() failed: \(errno)") }
        chmod(path, 0o600) // Only this user may connect.
        guard listen(fd, 16) == 0 else { close(fd); throw HelperError("listen() failed: \(errno)") }
        _ = fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK)
        listenFD = fd

        let source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
        source.setEventHandler { [weak self] in self?.acceptAll() }
        source.resume()
        acceptSource = source
    }

    func stop() {
        acceptSource?.cancel()
        for client in clients.values { client.source?.cancel() }
        if listenFD >= 0 { close(listenFD) }
        unlink(path)
    }

    func broadcast(_ message: [String: Any]) {
        queue.async { for client in self.clients.values { client.send(message) } }
    }

    private func acceptAll() {
        while true {
            let fd = accept(listenFD, nil, nil)
            if fd < 0 { return }
            // Blocking I/O on the connection itself; reads only happen when data is ready.
            _ = fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) & ~O_NONBLOCK)
            var on: Int32 = 1
            setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
            let client = Client(fd: fd)
            let source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
            source.setEventHandler { [weak self, weak client] in
                guard let self, let client else { return }
                self.read(client)
            }
            source.setCancelHandler { close(fd) }
            client.source = source
            clients[fd] = client
            source.resume()
            reportCount()
        }
    }

    private func read(_ client: Client) {
        var chunk = [UInt8](repeating: 0, count: 65536)
        let n = Darwin.read(client.fd, &chunk, chunk.count)
        if n <= 0 {
            client.source?.cancel()
            clients[client.fd] = nil
            reportCount()
            return
        }
        client.buffer.append(contentsOf: chunk[0..<n])
        while let newline = client.buffer.firstIndex(of: 0x0A) {
            let line = client.buffer[client.buffer.startIndex..<newline]
            client.buffer.removeSubrange(client.buffer.startIndex...newline)
            guard !line.isEmpty else { continue }
            guard let obj = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else {
                client.send(["ok": false, "error": "Malformed request."])
                continue
            }
            onRequest?(client, obj)
        }
        if client.buffer.count > 4_000_000 { // Runaway input: drop the connection.
            client.source?.cancel()
            clients[client.fd] = nil
            reportCount()
        }
    }

    private func reportCount() {
        let count = clients.count
        DispatchQueue.main.async { self.onClientCount?(count) }
    }

    private static func makeAddress(_ path: String) -> sockaddr_un {
        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8.prefix(103)) + [0]
        withUnsafeMutableBytes(of: &addr.sun_path) { raw in
            raw.copyBytes(from: bytes)
        }
        return addr
    }
}
