import UIKit
import Security
import WebKit
import YTDLP
import FFmpegKitFullSPM
import AVKit
import UserNotifications

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = Downloader()
        window.makeKeyAndVisible()
        self.window = window
        return true
    }
}

private struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}

final class Downloader: UIViewController, WKNavigationDelegate, WKScriptMessageHandler, UNUserNotificationCenterDelegate, WKUIDelegate {
    private var web: WKWebView!
    private var webTop: NSLayoutConstraint?
    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        // The top anchor already excludes the status bar and sensor housing.
        webTop?.constant = HeaderSpacing.gap(above: view.safeAreaInsets.top)
    }
    private let worker = DispatchQueue(label: "com.lenlu.dlp.media")
    private let files = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    private let start = Bundle.main.bundleURL.appendingPathComponent("web/index.html")
    private let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
    private var cookiesFile: URL {
        license.deletingLastPathComponent().appendingPathComponent("cookies.txt")
    }
    private var license: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("license.json")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "lenlu")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        UNUserNotificationCenter.current().delegate = self
        web.translatesAutoresizingMaskIntoConstraints = false
        view.backgroundColor = UIColor(red: 0.047, green: 0.051, blue: 0.082, alpha: 1)
        web.isOpaque = false
        view.addSubview(web)
        let guide = view.safeAreaLayoutGuide
        web.scrollView.contentInsetAdjustmentBehavior = .never
        let top = web.topAnchor.constraint(equalTo: guide.topAnchor, constant: HeaderSpacing.gap(above: view.safeAreaInsets.top))
        webTop = top
        NSLayoutConstraint.activate([web.leadingAnchor.constraint(equalTo: guide.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: guide.trailingAnchor),
            top, web.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor)])
        web.loadFileURL(start, allowingReadAccessTo: start.deletingLastPathComponent())
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, url.isFileURL, let target = action.targetFrame {
            let allowed = target.isMainFrame ? start : start.deletingLastPathComponent().appendingPathComponent("terminal.html")
            if url.standardizedFileURL.path == allowed.path { decisionHandler(.allow); return }
        }
        if action.navigationType == .linkActivated, let url = action.request.url, url.scheme == "https" {
            UIApplication.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler handler: @escaping (UNNotificationPresentationOptions) -> Void) {
        handler([.banner,.sound])
    }

    private var credentialQuery: [String:Any] {
        [kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:"com.lenlu.dlp",
         kSecAttrAccount as String:"license.v1"]
    }
    private func saveState(_ data: Data) throws {
        var row=credentialQuery
        let fields: [String:Any]=[kSecValueData as String:data,kSecAttrAccessible as String:kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        var result=SecItemUpdate(row as CFDictionary,fields as CFDictionary)
        if result==errSecItemNotFound {
            row.merge(fields){_,new in new}
            result=SecItemAdd(row as CFDictionary,nil)
        }
        guard result==errSecSuccess else {throw Failure("Unlock this device to save the license.")}
        if FileManager.default.fileExists(atPath:license.path) {try FileManager.default.removeItem(at:license)}
    }
    private func readState() throws -> String {
        var query=credentialQuery
        query[kSecReturnData as String]=true
        var value: CFTypeRef?
        let result=SecItemCopyMatching(query as CFDictionary,&value)
        if result==errSecSuccess,let data=value as? Data{return String(decoding:data,as:UTF8.self)}
        guard result==errSecItemNotFound else {throw Failure("Unlock this device to read the license.")}
        guard FileManager.default.fileExists(atPath:license.path) else{return "{}"}
        let prior=try Data(contentsOf:license)
        try saveState(prior)
        return String(decoding:prior,as:UTF8.self)
    }

    private func mediaFile(_ name: String) throws -> URL {
        let file = files.appendingPathComponent(name).resolvingSymlinksInPath()
        guard name == file.lastPathComponent, !name.hasPrefix("."), file.pathExtension.lowercased() != "txt",
              file.deletingLastPathComponent().standardizedFileURL.path == files.resolvingSymlinksInPath().path,
              (try file.resourceValues(forKeys:[.isRegularFileKey])).isRegularFile == true else { throw Failure("File unavailable.") }
        return file
    }

    private func share(_ item: Any) {
        let sheet = UIActivityViewController(activityItems:[item], applicationActivities:nil)
        sheet.popoverPresentationController?.sourceView = web
        sheet.popoverPresentationController?.sourceRect = CGRect(x:web.bounds.midX,y:web.bounds.midY,width:1,height:1)
        present(sheet,animated:true)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url == start,
              let data = message.body as? [String:Any], let id = data["id"] as? Int,
              let action = data["action"] as? String else { return }
        func reply(_ value: Any, error: String? = nil) {
            DispatchQueue.main.async {
                self.web.callAsyncJavaScript("receive(id, error, value)",
                    arguments: ["id":id, "error":error ?? "", "value":value], in:nil, in:.page, completionHandler:nil)
            }
        }
        func string(_ key: String) -> String { data[key] as? String ?? "" }
        do {
            switch action {
            case "read":
                reply(try readState())
            case "store":
                try FileManager.default.createDirectory(at: license.deletingLastPathComponent(), withIntermediateDirectories:true)
                try saveState(Data(string("state").utf8))
                reply(true)
            case "installedVersion":
                reply(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
            case "latest":
                let url = URL(string:"https://ogd.lenlu.me/api/dlp/updates/ios")!
                session.dataTask(with:url) { data, response, _ in
                    guard let data, (response as? HTTPURLResponse)?.statusCode == 200 else { reply(false,error:"Unavailable"); return }
                    reply(String(decoding:data,as:UTF8.self))
                }.resume()
            case "update":
                guard let url = URL(string:string("url")), url.scheme=="https", let host=url.host,
                      ["apps.apple.com","testflight.apple.com"].contains(host) else { throw Failure("Invalid update.") }
                UIApplication.shared.open(url)
                reply(true)
            case "post":
                let route = string("route")
                guard ["request","verify","renew","license"].contains(route),
                      let url = URL(string:"https://ogd.lenlu.me/api/install/dlp/ios/" + route) else { throw Failure("Bad route.") }
                var request = URLRequest(url:url, timeoutInterval:25)
                request.httpMethod = "POST"
                request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField:"Content-Type")
                if !string("token").isEmpty { request.setValue("Bearer " + string("token"), forHTTPHeaderField:"Authorization") }
                request.httpBody = Data(string("body").utf8)
                session.dataTask(with:request) { body, response, failure in
                    let code = (response as? HTTPURLResponse)?.statusCode ?? 0
                    guard let body, code == 200 else { reply(false,error:failure?.localizedDescription ?? "OGD \(code)"); return }
                    reply(String(decoding:body,as:UTF8.self))
                }.resume()
            case "cancel":
                YTDLP.shared.cancel(id:"media")
                FFmpegKit.cancel()
                reply(true)
            case "cookies":
                let text = string("text")
                if text.isEmpty {
                    if FileManager.default.fileExists(atPath:cookiesFile.path) { try FileManager.default.removeItem(at:cookiesFile) }
                } else {
                    guard text.utf8.count <= 1048576, text.hasPrefix("# Netscape HTTP Cookie File") || text.hasPrefix("# HTTP Cookie File") else { throw Failure("Invalid cookies.txt.") }
                    try Data(text.utf8).write(to:cookiesFile,options:[.atomic,.completeFileProtection])
                    var url = cookiesFile
                    var flags = URLResourceValues()
                    flags.isExcludedFromBackup = true
                    try url.setResourceValues(flags)
                }
                reply(true)
            case "paste": reply(UIPasteboard.general.string ?? "")
            case "permission":
                UNUserNotificationCenter.current().requestAuthorization(options:[.alert,.sound]) { ok,_ in reply(ok) }
            case "notify":
                let message = UNMutableNotificationContent()
                message.title = "LENLU DLP"
                message.body = string("message")
                message.sound = .default
                UNUserNotificationCenter.current().add(UNNotificationRequest(identifier:UUID().uuidString,content:message,trigger:nil)) {
                    reply($0 == nil,error:$0?.localizedDescription)
                }
            case "contact","instagram","reinstall":
                let links = ["contact":"mailto:lenlugroups@gmail.com","instagram":"https://www.instagram.com/lenlugroups/","reinstall":"https://ogd.lenlu.me/dlp"]
                UIApplication.shared.open(URL(string:links[action]!)!)
                reply(true)
            case "exportLog": share(string("text")); reply(true)
            case "share": share(try mediaFile(string("name"))); reply(true)
            case "remove":
                try FileManager.default.removeItem(at:mediaFile(string("name")))
                reply(true)
            case "play":
                let player = AVPlayerViewController()
                player.player = AVPlayer(url:try mediaFile(string("name")))
                present(player,animated:true) { player.player?.play() }
                reply(true)
            case "library":
                let keys: Set<URLResourceKey> = [.fileSizeKey,.isRegularFileKey,.contentModificationDateKey,.isSymbolicLinkKey]
                let urls = try FileManager.default.contentsOfDirectory(at:files,includingPropertiesForKeys:Array(keys),options:.skipsHiddenFiles)
                let rows = try urls.compactMap { url -> [String:Any]? in
                    let attrs = try url.resourceValues(forKeys:keys)
                    guard attrs.isRegularFile == true, attrs.isSymbolicLink != true, !["part","ytdl","tmp","txt"].contains(url.pathExtension.lowercased()) else { return nil }
                    return ["name":url.lastPathComponent,"size":attrs.fileSize ?? 0,"modified":attrs.contentModificationDate?.timeIntervalSince1970 ?? 0]
                }
                reply(rows)
            case "init", "info", "download":
                let url = string("url"), format = string("format"), source = cookiesFile
                worker.async {
                    do {
                        if action == "init" { try YTDLP.shared.start(); reply(true); return }
                        guard ["https://","http://","ytsearch1:"].contains(where: {url.hasPrefix($0)}) else { throw Failure("Invalid media URL.") }
                        var args = ["--ignore-config","--no-playlist","--socket-timeout","15","--retries","2"]
                        let prefs = data["settings"] as? [String:Any] ?? [:]
                        if let proxy = prefs["proxy"] as? String, !proxy.isEmpty { args += ["--proxy",proxy] }
                        if let cookies = prefs["cookiefile"] as? String, !cookies.isEmpty {
                            guard cookies == "cookies.txt", FileManager.default.fileExists(atPath:source.path) else { throw Failure("Import cookies.txt in Settings.") }
                            args += ["--cookies",source.path]
                        }
                        if action == "info" {
                            let output = try YTDLP.shared.run(args + ["-J","--skip-download","--",url],id:"media") { _,_ in }
                            guard output.code == 0 else { throw Failure(output.errorMessage ?? "No results.") }
                            guard var item = try JSONSerialization.jsonObject(with:Data(output.stdout.utf8)) as? [String:Any] else { throw Failure("No results.") }
                            if let entries = item["entries"] as? [[String:Any]] {
                                guard let result = entries.first else { throw Failure("No results.") }
                                item = result
                            }
                            let fields = ["format_id","ext","height","abr","vcodec","acodec","filesize","filesize_approx","width","resolution","format","fps","format_note","asr","audio_channels","container","dynamic_range","vbr","tbr","protocol","quality"]
                            let formats = (item["formats"] as? [[String:Any]] ?? [item]).filter { $0["url"] != nil && ($0["has_drm"] as? Bool) != true }
                            item["formats"] = formats.map { f in f.filter { fields.contains($0.key) } }
                            reply(item.filter { ["formats","title","duration","uploader","thumbnail","webpage_url"].contains($0.key) })
                        } else {
                            reply(try self.download(url,format:format,args:args,job:data,settings:prefs))
                        }
                    } catch { reply(false,error:error.localizedDescription) }
                }
            default: throw Failure("Invalid action.")
            }
        } catch { reply(false,error:error.localizedDescription) }
    }
}

extension Downloader {
    // iOS cannot start a separate ffmpeg process. Download each stream into
    // a private staging directory, then run the codecs in the app process.
    private func download(_ url: String, format: String, args: [String], job: [String:Any], settings: [String:Any]) throws -> String {
        guard !format.hasPrefix("-"), format.range(of:#"^[a-zA-Z0-9_+./*\[\]=<>!?^~:$,-]{1,240}$"#,options:.regularExpression) != nil else {
            throw Failure("Invalid format.")
        }
        let fm = FileManager.default
        let stage = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at:stage,withIntermediateDirectories:true)
        defer { try? fm.removeItem(at:stage) }
        var base = args + ["--newline","--progress","--progress-delta","0.25","--progress-template","download:[download] %(progress._percent_str)s of %(progress._total_bytes_str)s at %(progress._speed_str)s ETA %(progress._eta_str)s LENLU|%(info.format_id)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress.elapsed)s","--no-colors","--fixup","never","--hls-prefer-native","--no-simulate",
                           "--print","after_move:LENLU_FILE:%(filepath)s","-P",stage.path]
        for limit in [job["ratelimit"],settings["ratelimit"]] {
            if let s = limit as? String, s.range(of:"^[0-9.]+[MK]?$",options:.regularExpression) != nil {
                base += ["-r",s]
                break
            }
        }
        let embed = job["embedsubtitles"] as? Bool == true
        let subs = embed || job["writesubtitles"] as? Bool == true
        let skipSponsors = (settings["sponsorblock_remove"] as? [String])?.contains("sponsor") == true
        var edits: String?
        func fetch(_ selector: String, audio: Bool = false) throws -> URL {
            var parameters = base + ["-f",selector,"-o",audio ? "sound.%(ext)s" : "%(title).104B [%(id).32B] [%(format_id).24B].%(ext)s"]
            if !audio && skipSponsors && format != "thumbnail" {
                parameters += ["--use-postprocessor","SponsorBlock:when=after_filter",
                               "--print","after_move:" + SponsorCuts.marker + "%(.{duration,sponsorblock_chapters})j"]
            }
            if !audio && settings["writethumbnail"] as? Bool == true { parameters.append("--write-thumbnail") }
            if !audio && subs { parameters += ["--write-subs","--write-auto-subs","--sub-format","vtt/best"] }
            let result = try YTDLP.shared.run(parameters + ["--",url],id:"media") { line,_ in
                guard line.contains("LENLU|") else { return }
                DispatchQueue.main.async {
                    self.web.callAsyncJavaScript("progress(value)", arguments:["value":line],in:nil,in:.page,completionHandler:nil)
                }
            }
            guard result.code == 0 else { throw Failure(result.errorMessage ?? "Download cancelled or unavailable.") }
            if !audio && skipSponsors { edits = SponsorCuts.instructions(result.stdout) }
            guard let line = result.stdout.components(separatedBy:"\n").last(where:{$0.hasPrefix("LENLU_FILE:")}) else { throw Failure("No output file.") }
            let file = URL(fileURLWithPath:String(line.dropFirst(11))).resolvingSymlinksInPath()
            guard file.deletingLastPathComponent().path == stage.resolvingSymlinksInPath().path, fm.fileExists(atPath:file.path) else {
                throw Failure("File unavailable.")
            }
            return file
        }

        let audioCodecs = ["mp3":"libmp3lame","flac":"flac","opus":"libopus","m4a":"aac","wav":"pcm_s16le","aac":"aac"]
        let split = (format.split(separator:"/",maxSplits:1).first ?? "").split(separator:"+")
        let merge = split.count == 2 || format == "mp4" || format == "best"
        let selector: String
        if audioCodecs[format] != nil { selector = "ba/b" }
        else if format == "thumbnail" { selector = "best" }
        else if format == "mp4" { selector = "bv[ext=mp4]/b[ext=mp4]/b" }
        else if format == "best" { selector = "bv/b/ba" }
        else if merge { selector = String(split[0]) + "/b" }
        else { selector = format }
        let input = try fetch(selector)
        var output = input
        let sidecars = try fm.contentsOfDirectory(at:stage,includingPropertiesForKeys:nil).filter { ["srt","vtt","ass"].contains($0.pathExtension) }
        func convert(_ options: [String], ext: String) throws -> URL {
            let file = stage.appendingPathComponent("converted."+ext)
            let command = ["-nostdin","-y","-protocol_whitelist","file","-i",input.path] + options + [file.path]
            let session = FFmpegKit.execute(withArguments:command)
            guard session?.getReturnCode()?.getValue() == 0 else { throw Failure("Conversion unavailable for this selection. Choose another stream.") }
            return file
        }
        if let codec = audioCodecs[format] {
            var flags = ["-vn","-c:a",codec]
            if !["wav","flac"].contains(format) { flags += ["-b:a",job["audio_quality"] as? Int == 320 ? "320k" : "192k"] }
            output = try convert(flags,ext:format)
        } else if merge || (embed && !sidecars.isEmpty) {
            var flags = [String]()
            if merge {
                let audio = try fetch(format == "mp4" ? "ba[ext=m4a]/b[ext=mp4]/ba/b" : split.count == 2 ? String(split[1]) + "/b" : "ba/b",audio:true)
                flags += ["-protocol_whitelist","file","-i",audio.path]
            }
            if embed, let track = sidecars.first { flags += ["-protocol_whitelist","file","-i",track.path] }
            flags += ["-map","0:v:0?","-map",merge ? "1:a:0" : "0:a:0?","-c","copy"]
            let ext = format == "mp4" || input.pathExtension == "mp4" ? "mp4" : "mkv"
            if embed && !sidecars.isEmpty { flags += ["-map",merge ? "2:s:0" : "1:s:0","-c:s",ext == "mp4" ? "mov_text" : "srt"] }
            if settings["embedmetadata"] as? Bool == true { flags += ["-metadata","title="+input.deletingPathExtension().lastPathComponent] }
            output = try convert(flags,ext:ext)
        }
        if let edits {
            let script = stage.appendingPathComponent("cuts.ffconcat")
            let trimmed = stage.appendingPathComponent("trimmed."+output.pathExtension)
            try fm.linkItem(at:output,to:stage.appendingPathComponent("source"))
            try edits.write(to:script,atomically:true,encoding:.utf8)
            let session = FFmpegKit.execute(withArguments:["-nostdin","-y","-protocol_whitelist","file",
                "-f","concat","-safe","1","-i",script.path,"-map","0","-c","copy",trimmed.path])
            guard session?.getReturnCode()?.getValue() == 0 else { throw Failure("Could not trim this stream. Disable SponsorBlock to keep the full file.") }
            output = trimmed
        }
        guard (try output.resourceValues(forKeys:[.fileSizeKey])).fileSize ?? 0 > 0 else { throw Failure("Empty output file.") }
        let stem = input.deletingPathExtension().lastPathComponent
        var name = stem + "." + output.pathExtension
        var index = 1
        while fm.fileExists(atPath:files.appendingPathComponent(name).path) {
            index += 1
            name = stem + " (\(index))." + output.pathExtension
        }
        try fm.moveItem(at:output,to:files.appendingPathComponent(name))
        let covers = try fm.contentsOfDirectory(at:stage,includingPropertiesForKeys:nil).filter { ["jpg","png","webp","jpeg"].contains($0.pathExtension) }
        for item in sidecars + covers { try? fm.moveItem(at:item,to:files.appendingPathComponent(item.lastPathComponent)) }
        return name
    }
}
