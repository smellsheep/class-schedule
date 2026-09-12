import { addDays, atMinutes, fmtMinutes, weekdayOf } from './dates'
import { occurrencesOn } from './engine'
import type { LocalDate, Minutes } from './types'
import type { Snapshot } from './engine'

/**
 * 每日课程提醒（本地通知）。
 *
 * 背景：iOS 桌面小组件在「免费 Apple ID 自签」下拿不到 App 数据（需要 App Group，
 * 属付费账号能力），所以用本地通知做等效的「每天看到当天课程」。
 * 本地通知不需要任何 entitlement，免费自签可用。
 *
 * 策略：一次排未来 7 天，每天一条、内容是那天的课；没课的那天不发。
 * 每次打开 App 或数据/设置变化时重排，所以即使几天不开，也已经覆盖到。
 */

const WD_CN = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']

export interface DigestItem {
  id: string
  title: string
  body: string
  /** 触发时刻（epoch 毫秒） */
  at: number
}

/** 正文：一门课一行「08:30 专业教育 · B102」，按开始时间排序 */
export function digestBody(list: { start: Minutes; name: string; location?: string }[]): string {
  return [...list]
    .sort((a, b) => a.start - b.start)
    .map((o) => `${fmtMinutes(o.start)} ${o.name}${o.location ? ` · ${o.location}` : ''}`)
    .join('\n')
}

/**
 * 未来 days 天的每日课程提醒。
 * - 没课的那天不发（避免噪音）
 * - 已经过去的时刻跳过
 */
export function planDigest(
  snap: Snapshot,
  from: LocalDate,
  digestAt: Minutes,
  now = Date.now(),
  days = 7,
): DigestItem[] {
  if (digestAt <= 0) return []
  const out: DigestItem[] = []
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i)
    const list = occurrencesOn(snap, date).filter((o) => o.status !== 'cancelled')
    if (list.length === 0) continue
    const at = atMinutes(date, digestAt)
    if (at <= now) continue
    const wd = WD_CN[weekdayOf(date)] ?? ''
    out.push({
      id: date,
      title: `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日 ${wd} · ${list.length} 门课`,
      body: digestBody(list),
      at,
    })
  }
  return out
}
