import type { RuleOutput } from '../importer'
import { maskToWeeks, parseWeekExpr } from '../weeks'

/**
 * 强智（jsxsd）课表：同一学期可能有两处可读 —— 用户当前所在的课表页、以及
 * 经典课表页 `/jsxsd/xskb/xskb_list.do`。两处都解析一遍，取更完整的那份。
 *
 * 关键点：**不做逐周抓取**。课表页本身就把整学期的课都列出来了，每门课自带周次
 * （如「大学英语 / 1-16周 / 张三 / 一教101」），读一次即可。
 */

/** 结果里所有课程一共覆盖了几周 */
export function weekCoverage(out: RuleOutput): number {
  let mask = 0n
  for (const c of out.courses) mask |= parseWeekExpr(c.weeks).mask
  return maskToWeeks(mask).length
}

/** 多份候选取最完整的一份：课程条数优先，条数相同再看周次覆盖面 */
export function pickBetter(...outs: (RuleOutput | null)[]): RuleOutput | null {
  let best: RuleOutput | null = null
  for (const o of outs) {
    if (!o || o.courses.length === 0) continue
    if (!best) {
      best = o
      continue
    }
    if (o.courses.length > best.courses.length) best = o
    else if (o.courses.length === best.courses.length && weekCoverage(o) > weekCoverage(best)) best = o
  }
  return best
}
