import { Capacitor, registerPlugin } from '@capacitor/core'

/**
 * 图片文字识别（iOS 原生 Vision，离线不联网）。
 * 用来支持「上传时间表图片 → 自动识别 → 套用每节时间」。
 * Android / 浏览器上没有这个插件，直接返回空串，由调用方提示。
 */
interface TtOcrPlugin {
  recognize(o: { data: string }): Promise<{ text: string }>
}

const TtOcr = registerPlugin<TtOcrPlugin>('TtOcr')

export const ocrAvailable = () => Capacitor.getPlatform() === 'ios'

/** 识别图片（data URL）里的文字；不可用或失败返回空串 */
export async function ocrText(dataUrl: string): Promise<string> {
  if (!ocrAvailable() || !dataUrl) return ''
  try {
    const r = await TtOcr.recognize({ data: dataUrl })
    return r?.text ?? ''
  } catch {
    return ''
  }
}
