import type { RuleCourse, RuleOutput } from '../importer'
import { maskToWeeks, parseWeekExpr } from '../weeks'

/**
 * 强智（jsxsd）课表：把「每周各自的课」拼成一份带正确周次的课表。
 *
 * 强智「教学时间表」默认只渲染当前选中的那一周，所以按页面自己的周次下拉逐周读一遍，
 * 再用「哪几周出现过这门课」反推每门课的周次 —— 不依赖格子里写没写周次。
 */

/** 同一门课的判定：同名 + 同星期 + 同起始节 */
export const courseKey = (c: RuleCourse) => `${c.name}|${c.weekday}|${c.startPeriod}`

/**
 * 逐周结果合并：某门课在第几周出现过，它的周次就是那几周。
 * 课程细节（教师/教室/节次）取第一次出现的那个。
 */
export function mergeByWeeks(parts: { n: number; out: RuleOutput }[]): RuleOutput {
  const map = new Map<string, { c: RuleCourse; weeks: Set<number> }>()
  for (const { n, out } of parts) {
    if (!Number.isFinite(n) || n < 1) continue
    for (const c of out.courses) {
      const k = courseKey(c)
      const hit = map.get(k)
      if (hit) hit.weeks.add(n)
      else map.set(k, { c, weeks: new Set([n]) })
    }
  }
  const courses = [...map.values()].map(({ c, weeks }) => ({
    ...c,
    weeks: [...weeks].sort((a, b) => a - b).join(','),
  }))
  return { courses, diagnostics: [] }
}

/** 结果里所有课程一共覆盖了几周（自检用：应当接近学期周数，而不是 1 或 52） */
export function weekCoverage(out: RuleOutput): number {
  let mask = 0n
  for (const c of out.courses) mask |= parseWeekExpr(c.weeks).mask
  return maskToWeeks(mask).length
}
