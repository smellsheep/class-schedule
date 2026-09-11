import Foundation
import UIKit
import WebKit
import Capacitor

/**
 * 教务导入用的内置浏览器（iOS 版，对标 Android 的 TtEdu.java）。
 *
 * 结构与 Android 一致：学校页面放在一个独立的 WKWebView 里，插在应用 WebView **下面**，
 * 应用 WebView 在这段时间变透明，页面自己在中间留出一块透明区域（frame），
 * 地址栏、悬浮胶囊、选学期抽屉照常由页面画在上面。
 * 落在透明区域里的触摸（除去 keep 列出的胶囊等区域）转交给下面的学校页面。
 *
 * 会话隔离：iOS 17+ 用 `WKWebsiteDataStore(forIdentifier:)` 给每所学校一个独立持久化存储，
 * 与应用及其他学校互不相通；默认打开与关闭都清掉该存储的网站数据，用户开了「保持登录」才保留。
 * iOS 16 及以下没有多存储能力，退回默认存储，不提供保持登录。
 *
 * 页面里的脚本只在用户点「导入」等操作时通过 eval 注入，结果经 `TtBridge.post` 回传 message 事件。
 * 自动更新用另一个不可见的 WKWebView（bg*），与前台页面共用同一份存储。
 */
@objc(TtEdu)
public class TtEdu: CAPPlugin, CAPBridgedPlugin, WKNavigationDelegate, WKScriptMessageHandler, WKUIDelegate {

    // MARK: - CAPBridgedPlugin
    // CapacitorBridge 只注册 `CAPPlugin & CAPBridgedPlugin`（见 CapacitorBridge.swift 的
    // `internal typealias CapacitorPlugin`），少了这一段插件会被静默跳过；
    // pluginMethods 是方法白名单，没列进去的方法调用时会报 "No method found"。
    // jsName 必须与 JS 侧 `registerPlugin<TtEduPlugin>('TtEdu')` 完全一致。

    public let identifier = "TtEdu"
    public let jsName = "TtEdu"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "profiles", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearProfile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "bgOpen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "bgEval", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "bgClose", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navigate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "back", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "snapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "frame", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "eval", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "state", returnType: CAPPluginReturnPromise)
    ]

    private static let messageHandlerName = "ttEduBridge"
    private static let profileMapKey = "tt.edu.profiles"

    private var container: UIView?
    fileprivate var web: WKWebView?
    private var bgWeb: WKWebView?
    private var router: EduRouter?

    private var frameTop: CGFloat = -1
    private var frameBottom: CGFloat = 0
    private var keep: [CGRect] = []
    private var interactive = true
    private var painted = false

    private var profileName: String?
    private var dataStore: WKWebsiteDataStore?
    private var bgDataStore: WKWebsiteDataStore?

    private var transparent = false
    private var savedOpaque = true
    private var savedBg: UIColor?
    private var savedScrollBg: UIColor?

    private var progressObs: NSKeyValueObservation?

    // MARK: - 宿主 WebView

    private var hostWebView: WKWebView? {
        // CAPPlugin.load(on:) 已经把 bridge.webView 赋给了继承来的 webView，优先用它；
        // 拿不到时再从 CAPBridgeViewController 上取一次。
        if let w = self.webView { return w }
        return (self.bridge?.viewController as? CAPBridgeViewController)?.webView
    }

    private static func multiStore() -> Bool {
        if #available(iOS 17.0, *) {
            return true
        }
        return false
    }

    /** 学校名 → 稳定的 UUID（iOS 17 的独立存储需要一个 UUID 标识） */
    private static func storeId(for profile: String) -> UUID {
        let map = UserDefaults.standard.dictionary(forKey: profileMapKey) as? [String: String] ?? [:]
        if let s = map[profile], let u = UUID(uuidString: s) {
            return u
        }
        let u = UUID()
        var next = map
        next[profile] = u.uuidString
        UserDefaults.standard.set(next, forKey: profileMapKey)
        return u
    }

    private static func makeStore(profile: String?) -> WKWebsiteDataStore {
        guard let p = profile, !p.isEmpty else { return .default() }
        guard multiStore() else { return .default() }
        if #available(iOS 17.0, *) {
            return WKWebsiteDataStore(forIdentifier: storeId(for: p))
        }
        return .default()
    }

    // MARK: - 插件方法

    /** profile：每所学校一个；keep=true 时不清上次会话（仅 iOS 17+ 可用） */
    @objc func open(_ call: CAPPluginCall) {
        guard let url = call.getString("url"), !url.isEmpty else {
            call.reject("url required")
            return
        }
        let profile = call.getString("profile")
        let keepSession = call.getBool("keep") ?? false

        DispatchQueue.main.async {
            guard let host = self.hostWebView, let parent = host.superview else {
                call.reject("no webview")
                return
            }
            self.teardown(keepSession: false)
            self.ensureView(parent: parent, host: host, profile: profile)
            guard let w = self.web else {
                call.reject("open failed")
                return
            }
            self.updateFrame()
            let go = {
                if let u = URL(string: url) {
                    w.load(URLRequest(url: u, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 30))
                }
            }
            if keepSession && self.profileName != nil {
                go()
            } else {
                self.clearSession { go() }
            }
            call.resolve(["persistent": self.profileName != nil])
        }
    }

    /** keep=true 时保留该学校的存储（用户开了保持登录） */
    @objc func close(_ call: CAPPluginCall) {
        let keepSession = call.getBool("keep") ?? false
        DispatchQueue.main.async {
            self.teardown(keepSession: keepSession && self.profileName != nil)
            call.resolve()
        }
    }

    @objc func profiles(_ call: CAPPluginCall) {
        call.resolve(["supported": TtEdu.multiStore()])
    }

    /** 退出登录：清掉该校全部网站数据；正在使用中的也能清 */
    @objc func clearProfile(_ call: CAPPluginCall) {
        guard let profile = call.getString("profile"), !profile.isEmpty else {
            call.resolve(["ok": false])
            return
        }
        DispatchQueue.main.async {
            let types = WKWebsiteDataStore.allWebsiteDataTypes()
            let store: WKWebsiteDataStore = (self.profileName == profile && self.dataStore != nil)
                ? self.dataStore!
                : TtEdu.makeStore(profile: profile)
            store.removeData(ofTypes: types, modifiedSince: Date.distantPast) {
                call.resolve(["ok": true])
            }
        }
    }

    // MARK: - 自动更新：不可见 WebView

    @objc func bgOpen(_ call: CAPPluginCall) {
        guard let url = call.getString("url"), !url.isEmpty else {
            call.reject("url required")
            return
        }
        let profile = call.getString("profile")
        DispatchQueue.main.async {
            guard let host = self.hostWebView, let parent = host.superview else {
                call.reject("no webview")
                return
            }
            self.bgTeardown()
            let store = TtEdu.makeStore(profile: profile)
            let w = self.makeWebView(store: store)
            w.navigationDelegate = self
            w.isHidden = true
            w.frame = CGRect(x: 0, y: 0, width: parent.bounds.width, height: parent.bounds.height)
            parent.insertSubview(w, at: 0)
            self.bgWeb = w
            self.bgDataStore = store
            if let u = URL(string: url) {
                w.load(URLRequest(url: u, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 30))
            }
            call.resolve()
        }
    }

    @objc func bgEval(_ call: CAPPluginCall) {
        let js = call.getString("js") ?? ""
        DispatchQueue.main.async {
            guard let w = self.bgWeb else {
                call.reject("closed")
                return
            }
            w.evaluateJavaScript(js) { value, _ in
                call.resolve(["value": TtEdu.asString(value)])
            }
        }
    }

    @objc func bgClose(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.bgTeardown()
            call.resolve()
        }
    }

    private func bgTeardown() {
        guard let w = bgWeb else { return }
        bgWeb = nil
        bgDataStore = nil
        w.stopLoading()
        w.configuration.userContentController.removeScriptMessageHandler(forName: TtEdu.messageHandlerName)
        w.removeFromSuperview()
    }

    // MARK: - 常规操作

    @objc func navigate(_ call: CAPPluginCall) {
        guard let url = call.getString("url"), !url.isEmpty else {
            call.resolve()
            return
        }
        DispatchQueue.main.async {
            if let w = self.web, let u = URL(string: url) {
                w.load(URLRequest(url: u))
            }
            call.resolve()
        }
    }

    @objc func reload(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.web?.reload()
            call.resolve()
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.web?.stopLoading()
            self.emitNav(loading: false, progress: 100)
            call.resolve()
        }
    }

    @objc func back(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let went = self.web?.canGoBack ?? false
            if went {
                self.web?.goBack()
            }
            call.resolve(["went": went])
        }
    }

    /** 学校页面当前画面的定格（半分辨率 JPEG data URL）；退场时贴在透明洞里一起滑走 */
    @objc func snapshot(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let w = self.web, w.bounds.width > 0, w.bounds.height > 0 else {
                call.reject("closed")
                return
            }
            w.takeSnapshot(with: nil) { image, _ in
                guard let img = image else {
                    call.resolve(["src": ""])
                    return
                }
                let scale: CGFloat = 0.5
                let size = CGSize(width: max(1, img.size.width * scale), height: max(1, img.size.height * scale))
                UIGraphicsBeginImageContextWithOptions(size, true, 1)
                img.draw(in: CGRect(origin: .zero, size: size))
                let small = UIGraphicsGetImageFromCurrentImageContext()
                UIGraphicsEndImageContext()
                if let data = (small ?? img).jpegData(compressionQuality: 0.78) {
                    call.resolve(["src": "data:image/jpeg;base64," + data.base64EncodedString()])
                } else {
                    call.resolve(["src": ""])
                }
            }
        }
    }

    /** 透明区域与其中保留给页面自己的矩形，单位 point（= CSS px） */
    @objc func frame(_ call: CAPPluginCall) {
        let top = CGFloat(call.getDouble("top") ?? -1)
        let bottom = CGFloat(call.getDouble("bottom") ?? 0)
        let inter = call.getBool("interactive") ?? true
        var rects: [CGRect] = []
        if let arr = call.getArray("keep") {
            for item in arr {
                guard let d = item as? [String: Any] else { continue }
                // JS 的数字经桥接后是 NSNumber，显式取值，不依赖 as? Double 的隐式桥接
                let x = CGFloat((d["x"] as? NSNumber)?.doubleValue ?? 0)
                let y = CGFloat((d["y"] as? NSNumber)?.doubleValue ?? 0)
                let w = CGFloat((d["w"] as? NSNumber)?.doubleValue ?? 0)
                let h = CGFloat((d["h"] as? NSNumber)?.doubleValue ?? 0)
                rects.append(CGRect(x: x, y: y, width: w, height: h))
            }
        }
        DispatchQueue.main.async {
            self.frameTop = top
            self.frameBottom = bottom
            self.keep = rects
            self.interactive = inter
            self.updateFrame()
            call.resolve()
        }
    }

    /** 在学校页面里执行脚本；异步结果走 TtBridge.post → message 事件 */
    @objc func eval(_ call: CAPPluginCall) {
        let js = call.getString("js") ?? ""
        DispatchQueue.main.async {
            guard let w = self.web else {
                call.reject("closed")
                return
            }
            w.evaluateJavaScript(js) { value, _ in
                call.resolve(["value": TtEdu.asString(value)])
            }
        }
    }

    @objc func state(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(self.navSnapshot(loading: false, progress: 100))
        }
    }

    // MARK: - 视图

    private func makeWebView(store: WKWebsiteDataStore) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = store
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = .all
        let ucc = WKUserContentController()
        // 与 Android 的 TtBridge.post 同名，注入脚本共用一套
        let src = "window.TtBridge={post:function(s){try{window.webkit.messageHandlers."
            + TtEdu.messageHandlerName + ".postMessage(String(s))}catch(e){}}};"
        ucc.addUserScript(WKUserScript(source: src, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        ucc.add(self, name: TtEdu.messageHandlerName)
        config.userContentController = ucc
        let w = WKWebView(frame: .zero, configuration: config)
        w.navigationDelegate = self
        w.uiDelegate = self
        w.isOpaque = true
        w.backgroundColor = .white
        w.allowsBackForwardNavigationGestures = false
        return w
    }

    private func ensureView(parent: UIView, host: WKWebView, profile: String?) {
        let container = UIView(frame: parent.bounds)
        container.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        container.backgroundColor = UIColor { trait in
            trait.userInterfaceStyle == .dark ? UIColor(white: 0.07, alpha: 1) : UIColor(white: 0.97, alpha: 1)
        }
        container.isHidden = frameTop < 0

        let store = TtEdu.makeStore(profile: profile)
        let w = makeWebView(store: store)
        container.addSubview(w)

        parent.insertSubview(container, belowSubview: host)

        let r = EduRouter(frame: parent.bounds)
        r.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        r.backgroundColor = .clear
        r.owner = self
        parent.addSubview(r)

        self.container = container
        self.web = w
        self.router = r
        self.dataStore = store
        self.profileName = (profile != nil && !profile!.isEmpty && TtEdu.multiStore()) ? profile : nil
        self.painted = false

        progressObs = w.observe(\.estimatedProgress) { [weak self] _, _ in
            guard let self = self else { return }
            let p = Int((self.web?.estimatedProgress ?? 0) * 100)
            self.emitNav(loading: p < 100, progress: p)
        }
        applyTransparency(host: host)
    }

    private func teardown(keepSession: Bool) {
        progressObs = nil
        if let host = hostWebView {
            restoreTransparency(host: host)
        }
        router?.removeFromSuperview()
        router = nil
        if let w = web, let c = container {
            let finish = {
                w.stopLoading()
                w.configuration.userContentController.removeScriptMessageHandler(forName: TtEdu.messageHandlerName)
                w.removeFromSuperview()
                c.removeFromSuperview()
            }
            if keepSession {
                finish()
            } else {
                clearSession { finish() }
            }
        }
        web = nil
        container = nil
        dataStore = nil
        profileName = nil
        frameTop = -1
        frameBottom = 0
        keep = []
        painted = false
    }

    private func clearSession(_ then: @escaping () -> Void) {
        let store = dataStore ?? .default()
        store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: Date.distantPast) {
            DispatchQueue.main.async(execute: then)
        }
    }

    /** 把学校页面摆进透明区域（frameTop 以下、frameBottom 以上） */
    private func updateFrame() {
        guard let container = container, let w = web else { return }
        let b = container.bounds
        container.isHidden = frameTop < 0
        if frameTop < 0 {
            w.frame = b
        } else {
            let y = max(0, frameTop)
            let h = max(0, b.height - y - max(0, frameBottom))
            w.frame = CGRect(x: 0, y: y, width: b.width, height: h)
        }
    }

    // MARK: - 应用 WebView 透明（下面的学校页面才看得见）

    private func applyTransparency(host: WKWebView) {
        if !transparent {
            savedOpaque = host.isOpaque
            savedBg = host.backgroundColor
            savedScrollBg = host.scrollView.backgroundColor
            transparent = true
        }
        host.isOpaque = false
        host.backgroundColor = .clear
        host.scrollView.isOpaque = false
        host.scrollView.backgroundColor = .clear
        if #available(iOS 16.0, *) {
            host.underPageBackgroundColor = .clear
        }
    }

    private func restoreTransparency(host: WKWebView) {
        guard transparent else { return }
        transparent = false
        host.isOpaque = savedOpaque
        host.backgroundColor = savedBg
        host.scrollView.backgroundColor = savedScrollBg
    }

    // MARK: - 触摸转发

    /** 透明区域（除去 keep 矩形）里的触摸交给下面的学校页面 */
    fileprivate func inHole(_ point: CGPoint, bounds: CGRect) -> Bool {
        guard interactive, frameTop >= 0, web != nil else { return false }
        if point.y < frameTop || point.y > bounds.height - frameBottom { return false }
        // keep 矩形略微外扩：JS 侧的 getBoundingClientRect 与原生坐标可能差几个点
        // （安全区、字体晚加载导致的重新布局等），宁可多留一圈给应用，
        // 也不要让悬浮胶囊「看得见却点不到」。
        for r in keep {
            if r.insetBy(dx: -16, dy: -16).contains(point) { return false }
        }
        return true
    }

    // MARK: - 事件

    private func navSnapshot(loading: Bool, progress: Int) -> [String: Any] {
        let kp = keep.map { "\(Int($0.minX)),\(Int($0.minY)),\(Int($0.width)),\(Int($0.height))" }.joined(separator: ";")
        return [
            "url": web?.url?.absoluteString ?? "",
            "title": web?.title ?? "",
            "loading": loading,
            "progress": progress,
            "canGoBack": web?.canGoBack ?? false,
            "painted": painted,
            // 诊断：真机上核对透明/层级/keep 是否按预期生效
            "dbg": "ft=\(Int(frameTop)) fb=\(Int(frameBottom)) hid=\(container?.isHidden ?? true) int=\(interactive) op=\(hostWebView?.isOpaque ?? true) tp=\(transparent) kp=\(keep.count)[\(kp)]",
        ]
    }

    private func emitNav(loading: Bool, progress: Int) {
        notifyListeners("nav", data: navSnapshot(loading: loading, progress: progress))
    }

    private func emitNavError(_ message: String) {
        var o = navSnapshot(loading: false, progress: 100)
        o["error"] = message
        notifyListeners("nav", data: o)
    }

    public func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == TtEdu.messageHandlerName else { return }
        let data: String
        if let s = message.body as? String {
            data = s
        } else {
            data = String(describing: message.body)
        }
        notifyListeners("message", data: ["data": data])
    }

    // MARK: - WKNavigationDelegate

    public func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        if webView === web {
            emitNav(loading: true, progress: 0)
        }
    }

    public func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        if webView === web && !painted {
            painted = true
            emitNav(loading: true, progress: Int(webView.estimatedProgress * 100))
        }
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === web {
            painted = true
            emitNav(loading: false, progress: 100)
        } else if webView === bgWeb {
            notifyListeners("bgNav", data: ["url": webView.url?.absoluteString ?? "", "title": webView.title ?? ""])
        }
    }

    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handle(error: error, webView: webView)
    }

    public func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handle(error: error, webView: webView)
    }

    private func handle(error: Error, webView: WKWebView) {
        let ns = error as NSError
        if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
        let sslCodes: Set<Int> = [
            NSURLErrorServerCertificateUntrusted,
            NSURLErrorServerCertificateHasBadDate,
            NSURLErrorServerCertificateNotYetValid,
            NSURLErrorServerCertificateHasUnknownRoot,
            NSURLErrorSecureConnectionFailed,
        ]
        let message = (ns.domain == NSURLErrorDomain && sslCodes.contains(ns.code)) ? "ssl" : (ns.localizedDescription)
        if webView === web {
            emitNavError(message)
        } else if webView === bgWeb {
            notifyListeners("bgNav", data: ["url": webView.url?.absoluteString ?? "", "title": webView.title ?? "", "error": message])
        }
    }

    /** 页面里的 target=_blank / window.open：交给同一个页面加载，不开新窗口 */
    public func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                        for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if navigationAction.targetFrame == nil {
            webView.load(navigationAction.request)
        }
        return nil
    }

    // MARK: - 工具

    private static func asString(_ value: Any?) -> String {
        guard let v = value else { return "null" }
        if let s = v as? String { return s }
        if JSONSerialization.isValidJSONObject(v),
           let d = try? JSONSerialization.data(withJSONObject: v),
           let s = String(data: d, encoding: .utf8) {
            return s
        }
        return String(describing: v)
    }
}

/** 覆盖在最上层的透明视图：透明区域内的触摸转交给学校页面，其余留给应用自己 */
private final class EduRouter: UIView {
    weak var owner: TtEdu?

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard let o = owner, let target = o.web else { return nil }
        guard o.inHole(point, bounds: self.bounds) else { return nil }
        // 关键：不能直接返回 target(WKWebView 本体)。那样触摸会绕过 WKWebView 内部的
        // WKContentView，页面里的按钮/输入框手势收不到 —— 表现就是「页面出来了但点不动」。
        // 把点换算到学校页坐标系后，让 WKWebView 自己再 hitTest 一次，落到最深层的内部视图。
        let p = self.convert(point, to: target)
        return target.hitTest(p, with: event)
    }
}
