import Foundation
import UserNotifications
import Capacitor

/**
 * 本地通知（每日课程提醒）。
 *
 * 为什么不用小组件：WidgetKit 扩展要读 App 数据必须走 App Group，而 App Group 是
 * 付费开发者账号才有的 entitlement，免费 Apple ID 自签拿不到。本地通知不需要任何
 * entitlement，所以用它做「每天看到当天课程」的等效能力。
 *
 * 只管理自己排的通知（identifier 前缀 tt.digest.），不碰用户别的通知。
 */
@objc(TtNotify)
public class TtNotify: CAPPlugin, CAPBridgedPlugin {

    // CAPBridgedPlugin 三件套：少了会被 CapacitorBridge 静默跳过
    public let identifier = "TtNotify"
    public let jsName = "TtNotify"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "request", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "schedule", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelAll", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pending", returnType: CAPPluginReturnPromise)
    ]

    private static let prefix = "tt.digest."

    /** 申请通知权限（只会在第一次弹系统框） */
    @objc func request(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            DispatchQueue.main.async { call.resolve(["granted": granted]) }
        }
    }

    /** 清掉本 App 排的所有每日提醒 */
    @objc func cancelAll(_ call: CAPPluginCall) {
        let center = UNUserNotificationCenter.current()
        center.getPendingNotificationRequests { reqs in
            let ids = reqs.map { $0.identifier }.filter { $0.hasPrefix(TtNotify.prefix) }
            center.removePendingNotificationRequests(withIdentifiers: ids)
            DispatchQueue.main.async { call.resolve(["removed": ids.count]) }
        }
    }

    /** 当前排了几条（诊断用） */
    @objc func pending(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().getPendingNotificationRequests { reqs in
            let n = reqs.filter { $0.identifier.hasPrefix(TtNotify.prefix) }.count
            DispatchQueue.main.async { call.resolve(["count": n]) }
        }
    }

    /**
     * items: [{ id, title, body, at }]，at 为 epoch 毫秒。
     * 先清旧的再排新的，保证不会重复堆积。
     */
    @objc func schedule(_ call: CAPPluginCall) {
        guard let items = call.getArray("items") else {
            call.reject("items required")
            return
        }
        let center = UNUserNotificationCenter.current()
        center.getPendingNotificationRequests { reqs in
            let old = reqs.map { $0.identifier }.filter { $0.hasPrefix(TtNotify.prefix) }
            center.removePendingNotificationRequests(withIdentifiers: old)

            var added = 0
            for item in items {
                guard let raw = item as? [String: Any],
                      let id = raw["id"] as? String,
                      let title = raw["title"] as? String,
                      let body = raw["body"] as? String,
                      let ms = (raw["at"] as? NSNumber)?.doubleValue else { continue }
                let date = Date(timeIntervalSince1970: ms / 1000)
                if date <= Date() { continue }
                let content = UNMutableNotificationContent()
                content.title = title
                content.body = body
                content.sound = .default
                var comps = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: date)
                comps.second = 0
                let trigger = UNCalendarNotificationTrigger(dateMatching: comps, repeats: false)
                let request = UNNotificationRequest(identifier: TtNotify.prefix + id, content: content, trigger: trigger)
                center.add(request, withCompletionHandler: nil)
                added += 1
            }
            DispatchQueue.main.async { call.resolve(["added": added]) }
        }
    }
}
