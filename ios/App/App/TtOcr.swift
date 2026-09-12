import Foundation
import UIKit
import Vision
import Capacitor

/**
 * 图片文字识别（iOS 原生，走 Vision 的 VNRecognizeTextRequest，离线、不联网）。
 *
 * 用途：用户「上传时间表图片 → 自动识别 → 改作息时间」。
 * 输入 data URL（`data:image/jpeg;base64,...`），输出识别出的文字（按行拼好）。
 *
 * 表格的关键点：Vision 会把同一行的两列（「第1节」和「08:30-9:15」）识别成两条
 * observation。这里按竖直位置把它们并回同一行，否则解析会拿不到「节次 + 时间」的配对。
 */
@objc(TtOcr)
public class TtOcr: CAPPlugin, CAPBridgedPlugin {

    // CAPBridgedPlugin 三件套：少了会被 CapacitorBridge 静默跳过
    public let identifier = "TtOcr"
    public let jsName = "TtOcr"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "recognize", returnType: CAPPluginReturnPromise)
    ]

    @objc func recognize(_ call: CAPPluginCall) {
        guard let raw = call.getString("data"), !raw.isEmpty else {
            call.reject("data required")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            guard let data = TtOcr.decode(raw),
                  let image = UIImage(data: data),
                  let cg = image.cgImage else {
                call.reject("bad image")
                return
            }
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = false
            request.recognitionLanguages = ["zh-Hans", "en-US"]
            let handler = VNImageRequestHandler(cgImage: cg, orientation: TtOcr.orientation(of: image), options: [:])
            do {
                try handler.perform([request])
                let lines = TtOcr.rows(from: request.results ?? [])
                call.resolve(["text": lines.joined(separator: "\n")])
            } catch {
                call.reject("ocr failed: \(error.localizedDescription)")
            }
        }
    }

    /// 按竖直位置把同一行的识别结果并成一行（Vision 的 y 轴向上）
    private static func rows(from observations: [VNRecognizedTextObservation]) -> [String] {
        let items: [(y: CGFloat, x: CGFloat, s: String)] = observations.compactMap { o in
            guard let top = o.topCandidates(1).first else { return nil }
            return (y: o.boundingBox.midY, x: o.boundingBox.minX, s: top.string)
        }.sorted { a, b in
            let ra = (a.y * 80).rounded()
            let rb = (b.y * 80).rounded()
            if ra != rb { return ra > rb }
            return a.x < b.x
        }
        var out: [String] = []
        var current: [String] = []
        var lastY: CGFloat = -1
        for it in items {
            if lastY < 0 || abs(it.y - lastY) <= 0.012 {
                current.append(it.s)
            } else {
                out.append(current.joined(separator: " "))
                current = [it.s]
            }
            lastY = it.y
        }
        if !current.isEmpty { out.append(current.joined(separator: " ")) }
        return out
    }

    private static func decode(_ s: String) -> Data? {
        let b64 = s.contains(",") ? String(s.split(separator: ",", maxSplits: 1).last ?? "") : s
        return Data(base64Encoded: b64, options: .ignoreUnknownCharacters)
    }

    private static func orientation(of image: UIImage) -> CGImagePropertyOrientation {
        switch image.imageOrientation {
        case .up: return .up
        case .down: return .down
        case .left: return .left
        case .right: return .right
        case .upMirrored: return .upMirrored
        case .downMirrored: return .downMirrored
        case .leftMirrored: return .leftMirrored
        case .rightMirrored: return .rightMirrored
        @unknown default: return .up
        }
    }
}
