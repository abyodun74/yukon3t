import Foundation
import UIKit

/**
 * iOS background uploader for queued posts (WRITTEN BLIND: not compiled or run when it was written; the first Xcode build
 * and the manual test script in CLAUDE.md are what verify it).
 *
 * Same HTTP contract as the web outbox's executor and the Android worker (BackgroundUploadWorker.java), with the
 * short-lived bearer token (src/lib/background-upload-token.ts) instead of the WebView cookie: for each file presign
 * (POST /api/uploads/presign), then one PUT to the presigned URL; then the create call (/api/stories | muse | collab |
 * posts) with the stored clientRequestId, which the server answers with success when that key already exists, so a retry
 * (or the web also sending it) never makes a second post.
 *
 * A background URLSession cannot run data tasks, so every request is an UPLOAD task from a file (a JSON or
 * multipart/form-data body written next to the job, or the file itself for the PUT); the response body of an upload task
 * still reaches the delegate. The create call must follow the upload, so the delegate drives a small state machine:
 * when a task completes (also when iOS relaunched the app in the background for it: AppDelegate
 * handleEventsForBackgroundURLSession), the next request of the job is created from the delegate callback.
 *
 * What iOS decides, not us: WHEN a background session runs (discretionary scheduling, network, battery, the system's
 * own budget), so timing is the OS's. A job the person force-quits the app on is cancelled by iOS and stays cancelled
 * (that is documented iOS behaviour: swiping the app away from the app switcher stops background session tasks); the web
 * outbox still holds its own copy of the post and sends it the next time the app opens.
 *
 * State on disk (Application Support/outbox/<id>/): job.json (same shape as the Android job plus the state machine's own
 * fields), <fileId>.bin per file, req-*.body request bodies; results in results.json until the web layer drains them.
 * Files are deleted when the job finishes or is cancelled.
 */
final class BackgroundUploader: NSObject, URLSessionDataDelegate, URLSessionTaskDelegate {
    static let shared = BackgroundUploader()
    static let sessionIdentifier = "com.yukon3t.app.background-upload"

    /// Called (on an arbitrary queue) when a job ends, so the plugin can raise its JS event.
    var onResult: (([String: Any]) -> Void)?
    /// The completion handler iOS gave AppDelegate for this session's events; called when the session says it is done.
    private var systemCompletion: (() -> Void)?

    private var session: URLSession!
    private let lock = NSLock()
    private var responseData: [Int: Data] = [:]

    private let multipartMinBytes: Int64 = 32 * 1024 * 1024 // not used: iOS sends one PUT (see the note in CLAUDE.md)
    private let maxAge: TimeInterval = 7 * 24 * 60 * 60

    private override init() {
        super.init()
        let configuration = URLSessionConfiguration.background(withIdentifier: BackgroundUploader.sessionIdentifier)
        configuration.sessionSendsLaunchEvents = true
        configuration.isDiscretionary = false
        configuration.waitsForConnectivity = true
        configuration.allowsCellularAccess = true
        session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    }

    /// Re-attaches to the session (a relaunched process must create it again to receive the pending events).
    func start() {
        _ = session
        sweepOrphans()
    }

    func handleEvents(completionHandler: @escaping () -> Void) {
        lock.lock()
        systemCompletion = completionHandler
        lock.unlock()
        _ = session
    }

    // MARK: - Storage

    private var root: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let url = base.appendingPathComponent("outbox", isDirectory: true)
        if !FileManager.default.fileExists(atPath: url.path) {
            try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            var mutable = url
            try? mutable.setResourceValues(values)
        }
        return url
    }

    static func validName(_ s: String?) -> Bool {
        guard let s = s, !s.isEmpty, s.count <= 80 else { return false }
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")
        guard let first = s.unicodeScalars.first, CharacterSet.alphanumerics.contains(first), first.isASCII else { return false }
        return s.unicodeScalars.allSatisfy { allowed.contains($0) }
    }

    func dir(_ id: String) -> URL { root.appendingPathComponent(id, isDirectory: true) }
    func fileURL(_ id: String, _ fileId: String) -> URL { dir(id).appendingPathComponent("\(fileId).bin") }
    private func jobURL(_ id: String) -> URL { dir(id).appendingPathComponent("job.json") }
    private var resultsURL: URL { root.appendingPathComponent("results.json") }

    @discardableResult
    func ensureDir(_ id: String) -> Bool {
        do {
            try FileManager.default.createDirectory(at: dir(id), withIntermediateDirectories: true)
            return true
        } catch { return false }
    }

    func loadJob(_ id: String) -> [String: Any]? {
        guard BackgroundUploader.validName(id), let data = try? Data(contentsOf: jobURL(id)) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    @discardableResult
    func saveJob(_ id: String, _ job: [String: Any]) -> Bool {
        guard BackgroundUploader.validName(id), ensureDir(id),
              let data = try? JSONSerialization.data(withJSONObject: job) else { return false }
        return (try? data.write(to: jobURL(id), options: .atomic)) != nil
    }

    func jobIds() -> [String] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        return names.filter { BackgroundUploader.validName($0) && FileManager.default.fileExists(atPath: jobURL($0).path) }
    }

    func deleteJob(_ id: String) {
        guard BackgroundUploader.validName(id) else { return }
        try? FileManager.default.removeItem(at: dir(id))
    }

    /// Folders that never became a job (staged but never enqueued) and are a day old.
    private func sweepOrphans() {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        for name in names where BackgroundUploader.validName(name) && !FileManager.default.fileExists(atPath: jobURL(name).path) {
            let attrs = try? FileManager.default.attributesOfItem(atPath: dir(name).path)
            if let modified = attrs?[.modificationDate] as? Date, Date().timeIntervalSince(modified) > 24 * 60 * 60 {
                deleteJob(name)
            }
        }
    }

    // MARK: - Results

    private func readResults() -> [String: [String: Any]] {
        guard let data = try? Data(contentsOf: resultsURL),
              let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: [String: Any]] else { return [:] }
        return object
    }

    private func writeResults(_ results: [String: [String: Any]]) {
        if let data = try? JSONSerialization.data(withJSONObject: results) { try? data.write(to: resultsURL, options: .atomic) }
    }

    /// The finished results of this user (a result with no user, from an unreadable job, goes to whoever asks). KEPT until
    /// the web layer acknowledges them with ack(): one the page never applied is returned again.
    func drain(userId: String?) -> [[String: Any]] {
        lock.lock(); defer { lock.unlock() }
        return readResults().values.filter { result in
            let owner = result["userId"] as? String ?? ""
            return userId == nil || owner.isEmpty || owner == userId
        }
    }

    func ack(_ ids: [String]) {
        lock.lock(); defer { lock.unlock() }
        var all = readResults()
        for id in ids { all.removeValue(forKey: id) }
        writeResults(all)
    }

    // The web layer's reserved tokens live ONLY here (never in JS storage).
    private var tokenStoreURL: URL { root.appendingPathComponent("tokens.json") }
    func getTokenStore() -> String? { try? String(contentsOf: tokenStoreURL, encoding: .utf8) }
    func setTokenStore(_ value: String?) {
        if let value = value { try? value.write(to: tokenStoreURL, atomically: true, encoding: .utf8) }
        else { try? FileManager.default.removeItem(at: tokenStoreURL) }
    }

    /// The app's own hosts: the only origins a job may talk to (the token must never go anywhere else).
    static func originAllowed(_ origin: String) -> Bool {
        return origin == "https://yukon3t.com" || origin == "https://www.yukon3t.com"
    }

    func dropResults(of userId: String) {
        lock.lock(); defer { lock.unlock() }
        writeResults(readResults().filter { ($0.value["userId"] as? String) != userId })
    }

    private func finish(_ id: String, userId: String, ok: Bool, code: String?) {
        var result: [String: Any] = ["id": id, "userId": userId, "ok": ok, "at": Int(Date().timeIntervalSince1970 * 1000)]
        if let code = code { result["code"] = code }
        lock.lock()
        var all = readResults()
        all[id] = result
        writeResults(all)
        lock.unlock()
        deleteJob(id)
        onResult?(result)
    }

    // MARK: - Public operations (from the plugin)

    func enqueue(_ job: [String: Any]) {
        guard let id = job["id"] as? String else { return }
        advance(id)
    }

    func cancel(_ id: String) {
        guard BackgroundUploader.validName(id) else { return }
        session.getAllTasks { tasks in
            for task in tasks where (task.taskDescription ?? "").hasPrefix("\(id)|") { task.cancel() }
        }
        deleteJob(id)
    }

    /// Restarts jobs that have no task running (iOS may have dropped one; the work is idempotent).
    func kick() {
        session.getAllTasks { [weak self] tasks in
            guard let self = self else { return }
            let running = Set(tasks.compactMap { ($0.taskDescription ?? "").components(separatedBy: "|").first })
            for id in self.jobIds() where !running.contains(id) { self.advance(id) }
        }
    }

    // MARK: - The state machine

    private func backoff(_ retries: Int) -> TimeInterval {
        min(30 * pow(2, Double(max(0, retries - 1))), 15 * 60) // 30 s, 1 min, 2 min ... capped at 15 min
    }

    /// Creates the next request of a job. `delay` uses earliestBeginDate (honoured by background sessions).
    private func advance(_ id: String, delay: TimeInterval = 0) {
        guard let job = loadJob(id) else { return }
        let userId = job["userId"] as? String ?? ""
        let now = Date().timeIntervalSince1970 * 1000
        if let created = job["createdAt"] as? Double, now - created >= maxAge * 1000 {
            return finish(id, userId: userId, ok: false, code: "token_expired")
        }
        if let expires = job["tokenExpiresAt"] as? Double, expires > 0, now >= expires {
            return finish(id, userId: userId, ok: false, code: "token_expired")
        }
        guard let origin = job["origin"] as? String, let token = job["token"] as? String else {
            return finish(id, userId: userId, ok: false, code: "invalid")
        }
        let files = job["files"] as? [[String: Any]] ?? []
        for index in files.indices where files[index]["resultUrl"] == nil {
            let file = files[index]
            let fileId = file["fileId"] as? String ?? ""
            let size = (try? FileManager.default.attributesOfItem(atPath: fileURL(id, fileId).path)[.size] as? Int64) ?? 0
            if size == 0 { return finish(id, userId: userId, ok: false, code: "file_unreadable") }
            if file["uploadUrl"] == nil {
                let item: [String: Any] = ["kind": file["uploadKind"] as? String ?? "", "contentType": file["mime"] as? String ?? ""]
                let body: [String: Any] = ["items": [item], "protocol": "write-once-1"]
                guard let data = try? JSONSerialization.data(withJSONObject: body) else {
                    return finish(id, userId: userId, ok: false, code: "storage_unavailable")
                }
                startUpload(id, step: "presign|\(index)", url: origin + "/api/uploads/presign", method: "POST", token: token,
                            contentType: "application/json", body: data, delay: delay)
            } else {
                var headers = file["headers"] as? [String: String] ?? [:]
                headers["Content-Type"] = file["mime"] as? String ?? "application/octet-stream"
                startPut(id, step: "put|\(index)", url: file["uploadUrl"] as? String ?? "", headers: headers, file: fileURL(id, fileId), delay: delay)
            }
            // advance() changes nothing in the job, so it never saves it here: a start that failed has already finished (and
            // deleted) the job, and saving now would resurrect it.
            return
        }
        // Everything is uploaded: the create call.
        let (boundary, body) = multipartBody(createFields(job))
        let path: String
        switch job["kind"] as? String ?? "" {
        case "story": path = "/api/stories"
        case "muse": path = "/api/muse"
        case "collab": path = "/api/collab"
        case "post": path = "/api/posts"
        default: return finish(id, userId: userId, ok: false, code: "invalid")
        }
        startUpload(id, step: "create", url: origin + path, method: "POST", token: token,
                    contentType: "multipart/form-data; boundary=\(boundary)", body: body, delay: delay)
    }

    private func startUpload(_ id: String, step: String, url: String, method: String, token: String,
                             contentType: String, body: Data, delay: TimeInterval) {
        let userId = loadJob(id)?["userId"] as? String ?? ""
        guard let target = URL(string: url), ensureDir(id) else {
            return finish(id, userId: userId, ok: false, code: "storage_unavailable")
        }
        let bodyURL = dir(id).appendingPathComponent("req-\(step.replacingOccurrences(of: "|", with: "-")).body")
        guard (try? body.write(to: bodyURL, options: .atomic)) != nil else {
            return finish(id, userId: userId, ok: false, code: "storage_unavailable")
        }
        var request = URLRequest(url: target)
        request.httpMethod = method
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let task = session.uploadTask(with: request, fromFile: bodyURL)
        task.taskDescription = "\(id)|\(step)"
        if delay > 0 { task.earliestBeginDate = Date(timeIntervalSinceNow: delay) }
        task.resume()
    }

    private func startPut(_ id: String, step: String, url: String, headers: [String: String], file: URL, delay: TimeInterval) {
        guard let target = URL(string: url) else {
            return finish(id, userId: loadJob(id)?["userId"] as? String ?? "", ok: false, code: "storage_unavailable")
        }
        var request = URLRequest(url: target)
        request.httpMethod = "PUT"
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        let task = session.uploadTask(with: request, fromFile: file)
        task.taskDescription = "\(id)|\(step)"
        if delay > 0 { task.earliestBeginDate = Date(timeIntervalSinceNow: delay) }
        task.resume()
    }

    /// The FormData the web's buildOutboxFormData would send (see BackgroundUploadWorker.buildCreateFields).
    private func createFields(_ job: [String: Any]) -> [(String, String)] {
        let files = job["files"] as? [[String: Any]] ?? []
        var overridden: Set<String> = ["clientRequestId"]
        var set: [(String, String)] = []
        var array: [String] = []
        var arrayField: String?
        for file in files {
            guard let field = file["field"] as? String, !field.isEmpty, let url = file["resultUrl"] as? String, !url.isEmpty else { continue }
            if file["asArray"] as? Bool == true {
                array.append(url)
                arrayField = field
            } else {
                set.append((field, url))
                overridden.insert(field)
            }
        }
        let tail = job["arrayTail"] as? [String] ?? []
        if arrayField != nil || !tail.isEmpty {
            let field = arrayField ?? "mediaUrls"
            array.append(contentsOf: tail)
            if let data = try? JSONSerialization.data(withJSONObject: array), let text = String(data: data, encoding: .utf8) {
                set.append((field, text))
                overridden.insert(field)
            }
        }
        var out: [(String, String)] = []
        for pair in job["fields"] as? [[String]] ?? [] where pair.count == 2 && !overridden.contains(pair[0]) {
            out.append((pair[0], pair[1]))
        }
        out.append(contentsOf: set)
        out.append(("clientRequestId", job["clientRequestId"] as? String ?? ""))
        return out
    }

    private func multipartBody(_ fields: [(String, String)]) -> (String, Data) {
        let boundary = "----yk" + UUID().uuidString.replacingOccurrences(of: "-", with: "")
        var data = Data()
        for (name, value) in fields {
            let safe = name.replacingOccurrences(of: "\"", with: "%22").replacingOccurrences(of: "\r", with: "").replacingOccurrences(of: "\n", with: "")
            data.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(safe)\"\r\n\r\n".data(using: .utf8)!)
            data.append(value.data(using: .utf8)!)
            data.append("\r\n".data(using: .utf8)!)
        }
        data.append("--\(boundary)--\r\n".data(using: .utf8)!)
        return (boundary, data)
    }

    // MARK: - Classification (mirrors BackgroundUploadPolicy.java / posting-outcome.ts / write-once-upload.ts)

    private func isRetryableStatus(_ status: Int) -> Bool {
        return status == 408 || status == 425 || status == 429 || (status >= 500 && status <= 599)
    }

    private enum Verdict { case ok, retry(String), wait(String), stop(String) }

    private func classifyCreate(status: Int, body: Data) -> Verdict {
        let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
        if (200...299).contains(status), let json = json, json.keys.contains("error") {
            guard let code = json["error"] as? String else { return .ok }
            if code == "rate_limited" { return .wait(code) }
            if code == "server_error" { return .retry("server_error") }
            if code == "device_verification_required" { return .stop("device_check") }
            if code == "frame_required" { return .stop("frameFailed") }
            return .stop(code)
        }
        if status == 404 { return .stop("stale_deployment") }
        if status == 401 { return .stop("unauthorized") }
        if status == 403 { return .stop("forbidden") }
        if status == 429 { return .wait("rate_limited") }
        if status == 400, let code = json?["error"] as? String { return .stop(code) }
        if status == 413 { return .stop("too_large") }
        return .retry("server_error")
    }

    // MARK: - URLSession delegate

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        lock.lock()
        responseData[dataTask.taskIdentifier, default: Data()].append(data)
        lock.unlock()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        lock.lock()
        let body = responseData.removeValue(forKey: task.taskIdentifier) ?? Data()
        lock.unlock()
        let parts = (task.taskDescription ?? "").components(separatedBy: "|")
        guard parts.count >= 2, BackgroundUploader.validName(parts[0]) else { return }
        let id = parts[0]
        let step = parts[1]
        guard var job = loadJob(id) else { return } // cancelled or finished
        let userId = job["userId"] as? String ?? ""
        let retries = (job["retries"] as? Int ?? 0) + 1
        let status = (task.response as? HTTPURLResponse)?.statusCode ?? -1
        let retryLater: () -> Void = { [weak self] in
            guard let self = self else { return }
            job["retries"] = retries
            _ = self.saveJob(id, job)
            self.advance(id, delay: self.backoff(retries))
        }

        if let error = error as NSError? {
            if error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled { return } // we cancelled it
            return retryLater() // a dropped connection, a timeout: the same request again later
        }

        var files = job["files"] as? [[String: Any]] ?? []
        switch step {
        case "presign":
            guard parts.count >= 3, let index = Int(parts[2]), index < files.count else { return }
            if status == 401 { return finish(id, userId: userId, ok: false, code: "unauthorized") }
            if status == 403 { return finish(id, userId: userId, ok: false, code: "forbidden") }
            if status == 404 { return finish(id, userId: userId, ok: false, code: "stale_deployment") }
            guard (200...299).contains(status),
                  let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] else { return retryLater() }
            if let code = json["error"] as? String {
                if code == "rate_limited" || code == "server_error" { return retryLater() }
                return finish(id, userId: userId, ok: false, code: code)
            }
            guard let items = json["items"] as? [[String: Any]], let first = items.first else { return finish(id, userId: userId, ok: false, code: "invalid") }
            if let code = first["error"] as? String { return finish(id, userId: userId, ok: false, code: code) }
            guard let uploadUrl = first["uploadUrl"] as? String, let publicUrl = first["publicUrl"] as? String,
                  let key = first["key"] as? String, let headers = first["headers"] as? [String: String] else {
                return finish(id, userId: userId, ok: false, code: "invalid")
            }
            files[index]["uploadUrl"] = uploadUrl
            files[index]["publicUrl"] = publicUrl
            files[index]["resultKey"] = key
            files[index]["headers"] = headers
            job["files"] = files
            job["retries"] = 0
            _ = saveJob(id, job)
            advance(id)
        case "put":
            guard parts.count >= 3, let index = Int(parts[2]), index < files.count else { return }
            // 2xx = stored; 412 = write-once says it is already there (counts only on a retry); 403 = the URL expired.
            let alreadyThere = status == 412 && retries >= 2
            if (200...299).contains(status) || alreadyThere {
                files[index]["resultUrl"] = files[index]["publicUrl"] ?? ""
                job["files"] = files
                job["retries"] = 0
                _ = saveJob(id, job)
                return advance(id)
            }
            if status == 403 && (files[index]["presignRefreshes"] as? Int ?? 0) < 2 {
                files[index]["presignRefreshes"] = (files[index]["presignRefreshes"] as? Int ?? 0) + 1
                files[index].removeValue(forKey: "uploadUrl")
                job["files"] = files
                _ = saveJob(id, job)
                return advance(id)
            }
            if isRetryableStatus(status) || status == 412 { return retryLater() }
            finish(id, userId: userId, ok: false, code: "storage_rejected")
        case "create":
            switch classifyCreate(status: status, body: body) {
            case .ok: finish(id, userId: userId, ok: true, code: nil)
            case .stop(let code): finish(id, userId: userId, ok: false, code: code)
            case .retry, .wait: retryLater()
            }
        default:
            break
        }
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        lock.lock()
        let completion = systemCompletion
        systemCompletion = nil
        lock.unlock()
        if let completion = completion { DispatchQueue.main.async { completion() } }
    }
}
