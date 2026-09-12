import { Capacitor, registerPlugin } from '@capacitor/core'
import type { DigestItem } from '../domain/digest'

/**
 * 本地通知（每日课程提醒）。iOS 原生插件 TtNotify，不需要任何 entitlement。
 * Android / 浏览器上没有这个插件，调用一律安全降级。
 */
interface TtNotifyPlugin {
  request(): Promise<{ granted: boolean }>
  schedule(o: { items: DigestItem[] }): Promise<{ added: number }>
  cancelAll(): Promise<{ removed: number }>
  pending(): Promise<{ count: number }>
}

const TtNotify = registerPlugin<TtNotifyPlugin>('TtNotify')

export const notifyAvailable = () => Capacitor.getPlatform() === 'ios'

/** 申请通知权限；只会在第一次弹系统框。不可用/被拒都返回 false */
export async function requestNotify(): Promise<boolean> {
  if (!notifyAvailable()) return false
  try {
    return (await TtNotify.request()).granted
  } catch {
    return false
  }
}

/** 重排每日提醒（先清旧的）；返回实际排入的条数 */
export async function scheduleDigest(items: DigestItem[]): Promise<number> {
  if (!notifyAvailable()) return 0
  try {
    return (await TtNotify.schedule({ items })).added
  } catch {
    return 0
  }
}

export async function cancelDigest(): Promise<void> {
  if (!notifyAvailable()) return
  try {
    await TtNotify.cancelAll()
  } catch {
    /* 忽略 */
  }
}
