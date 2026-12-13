import Foundation
import Capacitor

/**
 * Capacitor door to BackgroundUploader (WRITTEN BLIND: not compiled or run when it was written). Same API as the Android
 * plugin (BackgroundUploadPlugin.java) and src/lib/background-upload-native.ts:
 *   stageChunk({ id, fileId, base64, first }), enqueue({...job}), cancel({ id }), cancelForUser({ userId }),
 *   list(), drain({ userId }), kick(), and the event "backgroundUploadResult".
 * Also ack({ ids }) (forget applied results; drain keeps them until then) and getTokenStore / setTokenStore / clearTokenStore
 * (the web's reserved tokens, kept only here).
 * iOS decides when a background session runs; a force-quit cancels it (see BackgroundUploader).
 */
@objc(BackgroundUploadPlugin)
public class BackgroundUploadPlugin: CAPPlugin {
    private let uploader = BackgroundUploader.shared

    override public func load() {
        uploader.onResult = { [weak self] result in
            self?.notifyListeners("backgroundUploadResult", data: result)
        }
        uploader.start()
    }

    @objc func stageChunk(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let fileId = call.getString("fileId"),
              BackgroundUploader.validName(id), BackgroundUploader.validName(fileId),
              let base64 = call.getString("base64"), let data = Data(base64Encoded: base64) else {
            return call.reject("invalid")
        }
        guard uploader.ensureDir(id) else { return call.reject("storage") }
        let url = uploader.fileURL(id, fileId)
        if call.getBool("first") ?? false || !FileManager.default.fileExists(atPath: url.path) {
            guard (try? data.write(to: url, options: .atomic)) != nil else { return call.reject("storage") }
        } else {
            guard let handle = try? FileHandle(forWritingTo: url) else { return call.reject("storage") }
            defer { try? handle.close() }
            handle.seekToEndOfFile()
            handle.write(data)
        }
        call.resolve()
    }

    @objc func enqueue(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), BackgroundUploader.validName(id),
              let userId = call.getString("userId"), let kind = call.getString("kind"),
              let clientRequestId = call.getString("clientRequestId"), let token = call.getString("token"),
              let origin = call.getString("origin"), BackgroundUploader.originAllowed(origin) else {
            return call.reject("invalid")
        }
        // Already handed over: the same call again is a success (never a second job).
        if uploader.loadJob(id) != nil {
            uploader.kick()
            return call.resolve()
        }
        var fields: [[String]] = []
        for entry in call.getArray("fields") ?? [] {
            if let pair = entry as? [Any], pair.count == 2, let name = pair[0] as? String, let value = pair[1] as? String {
                fields.append([name, value])
            }
        }
        var files: [[String: Any]] = []
        for entry in call.getArray("files") ?? [] {
            guard let file = entry as? [String: Any], let fileId = file["fileId"] as? String,
                  BackgroundUploader.validName(fileId) else { return call.reject("invalid") }
            var item: [String: Any] = [
                "fileId": fileId,
                "uploadKind": file["uploadKind"] as? String ?? "",
                "mime": file["mime"] as? String ?? "application/octet-stream",
                "field": file["field"] as? String ?? "",
                "asArray": file["asArray"] as? Bool ?? false,
            ]
            if let result = file["resultUrl"] as? String, !result.isEmpty { item["resultUrl"] = result }
            files.append(item)
        }
        let job: [String: Any] = [
            "id": id, "userId": userId, "kind": kind, "clientRequestId": clientRequestId,
            "token": token, "tokenExpiresAt": call.getDouble("tokenExpiresAt") ?? 0, "origin": origin,
            "fields": fields, "files": files, "arrayTail": call.getArray("arrayTail") as? [String] ?? [],
            "createdAt": Date().timeIntervalSince1970 * 1000, "retries": 0,
        ]
        guard uploader.saveJob(id, job) else { return call.reject("storage") }
        uploader.enqueue(job)
        call.resolve()
    }

    @objc func cancel(_ call: CAPPluginCall) {
        if let id = call.getString("id") { uploader.cancel(id) }
        call.resolve()
    }

    @objc func cancelForUser(_ call: CAPPluginCall) {
        guard let userId = call.getString("userId") else { return call.resolve() }
        for id in uploader.jobIds() where (uploader.loadJob(id)?["userId"] as? String) == userId { uploader.cancel(id) }
        uploader.dropResults(of: userId)
        // The token store is not wiped here: the web layer removes just this user's entries (see the Android plugin).
        call.resolve()
    }

    @objc func list(_ call: CAPPluginCall) {
        var jobs: [[String: Any]] = []
        for id in uploader.jobIds() {
            if let job = uploader.loadJob(id) { jobs.append(["id": id, "userId": job["userId"] as? String ?? ""]) }
        }
        call.resolve(["jobs": jobs])
    }

    @objc func drain(_ call: CAPPluginCall) {
        call.resolve(["results": uploader.drain(userId: call.getString("userId"))])
    }

    @objc func ack(_ call: CAPPluginCall) {
        uploader.ack((call.getArray("ids") as? [String]) ?? [])
        call.resolve()
    }

    @objc func getTokenStore(_ call: CAPPluginCall) {
        if let value = uploader.getTokenStore() { call.resolve(["value": value]) } else { call.resolve() }
    }

    @objc func setTokenStore(_ call: CAPPluginCall) {
        guard let value = call.getString("value"), value.count <= 200000 else { return call.reject("invalid") }
        uploader.setTokenStore(value)
        call.resolve()
    }

    @objc func clearTokenStore(_ call: CAPPluginCall) {
        uploader.setTokenStore(nil)
        call.resolve()
    }

    @objc func kick(_ call: CAPPluginCall) {
        uploader.kick()
        call.resolve()
    }
}
