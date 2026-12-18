import UIKit
import WebKit
import YTDLP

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

final class Downloader: UIViewController, WKNavigationDelegate, WKScriptMessageHandler {
    private var web: WKWebView!
    private let worker = DispatchQueue(label: "com.lenlu.dlp.media")
    private let files = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    private let start = Bundle.main.bundleURL.appendingPathComponent("web/index.html")
    private let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
    private var license: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("license.json")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "lenlu")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.translatesAutoresizingMaskIntoConstraints = false
        view.backgroundColor = UIColor(red: 0.047, green: 0.051, blue: 0.082, alpha: 1)
        web.isOpaque = false
        view.addSubview(web)
        let guide = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([web.leadingAnchor.constraint(equalTo: guide.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: guide.trailingAnchor),
            web.topAnchor.constraint(equalTo: guide.topAnchor), web.bottomAnchor.constraint(equalTo: guide.bottomAnchor)])
        web.loadFileURL(start, allowingReadAccessTo: start.deletingLastPathComponent())
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.request.url == start { decisionHandler(.allow); return }
        if action.navigationType == .linkActivated, let url = action.request.url, url.scheme == "https" {
            UIApplication.shared.open(url)
        }
        decisionHandler(.cancel)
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
                reply((try? String(contentsOf: license, encoding: .utf8)) ?? "{}")
            case "store":
                try FileManager.default.createDirectory(at: license.deletingLastPathComponent(), withIntermediateDirectories:true)
                try Data(string("state").utf8).write(to: license, options: [.atomic,.completeFileProtection])
                reply(true)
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
                reply(true)
            case "share":
                let file = files.appendingPathComponent(string("name")).resolvingSymlinksInPath()
                guard file.deletingLastPathComponent().standardizedFileURL.path == files.resolvingSymlinksInPath().path else {
                    throw Failure("File unavailable.")
                }
                let sheet = UIActivityViewController(activityItems:[file], applicationActivities:nil)
                sheet.popoverPresentationController?.sourceView = web
                present(sheet,animated:true)
                reply(true)
            case "library":
                let urls = try FileManager.default.contentsOfDirectory(at:files,includingPropertiesForKeys:[.fileSizeKey,.isRegularFileKey],options:.skipsHiddenFiles)
                let rows = try urls.compactMap { url -> [String:Any]? in
                    let attrs = try url.resourceValues(forKeys:[.fileSizeKey,.isRegularFileKey])
                    guard attrs.isRegularFile == true, !["part","ytdl","tmp"].contains(url.pathExtension) else { return nil }
                    return ["name":url.lastPathComponent,"size":attrs.fileSize ?? 0]
                }
                reply(rows)
            case "init", "info", "download":
                let url = string("url"), format = string("format"), dir = files
                worker.async {
                    do {
                        if action == "init" { try YTDLP.shared.start(); reply(true); return }
                        guard ["https://","http://","ytsearch1:"].contains(where: {url.hasPrefix($0)}) else { throw Failure("Invalid media URL.") }
                        var args = ["--ignore-config","--no-playlist","--socket-timeout","15","--retries","2"]
                        if action == "info" { args += ["-J","--skip-download"] }
                        else {
                            guard format.range(of:"^[a-zA-Z0-9_.-]{1,128}$",options:.regularExpression) != nil else { throw Failure("Invalid format.") }
                            let selector = format == "best" ? "best[ext=mp4]/best/bestaudio" : format
                            args += ["--no-overwrites","--newline","--progress","-f",selector,"-P",dir.path,
                                     "-o","%(title).110B [%(id).32B] [%(format_id).24B].%(ext)s","--print","after_move:LENLU_FILE:%(filepath)s"]
                        }
                        let output = try YTDLP.shared.run(args + ["--",url], id:"media") { line, _ in
                            guard line.hasPrefix("[download]"), let end = line.firstIndex(of:"%"),
                                  let number = Double(line[..<end].dropFirst(10).trimmingCharacters(in:.whitespaces)),number.isFinite else { return }
                            DispatchQueue.main.async { self.web.evaluateJavaScript("progress(\(number))") }
                        }
                        guard output.code == 0 else { throw Failure(output.errorMessage ?? "Download cancelled or unavailable.") }
                        if action == "info" {
                            guard var item = try JSONSerialization.jsonObject(with:Data(output.stdout.utf8)) as? [String:Any] else { throw Failure("No results.") }
                            if let entries = item["entries"] as? [[String:Any]] {
                                guard let result = entries.first else { throw Failure("No results.") }
                                item = result
                            }
                            reply(item.filter { ["formats","title","duration","uploader","thumbnail","webpage_url"].contains($0.key) })
                        } else {
                            guard let line = output.stdout.components(separatedBy:"\n").last(where:{$0.hasPrefix("LENLU_FILE:")}) else { throw Failure("No output file.") }
                            let file = URL(fileURLWithPath:String(line.dropFirst(11)))
                            guard FileManager.default.fileExists(atPath:file.path) else { throw Failure("File unavailable.") }
                            reply(file.lastPathComponent)
                        }
                    } catch { reply(false,error:error.localizedDescription) }
                }
            default: throw Failure("Invalid action.")
            }
        } catch { reply(false,error:error.localizedDescription) }
    }
}
