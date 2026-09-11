import type { RuleCourse, RuleOutput } from '../importer'
import { maskToWeeks, parseWeekExpr } from '../weeks'

/**
 * 强智（jsxsd）课表适配。
 *
 * 为什么需要它：新版强智「个人中心」的课表控件是**按周渲染**的，页面 DOM 里只有当前
 * 一周的课 —— 解析再准也只能得到一周。经典课表页 `/jsxsd/xskb/xskb_list.do` 一次返回
 * 全学期、每格带周次；若该页也只给一周，就用页面自己的「周次」下拉逐周抓取，
 * 用「哪几周出现过这门课」反推周次（格子里没写周次时同样成立）。
 */

/** 经典课表页抓取结果（脚本侧返回的 JSON 解出来的） */
export interface QzPage {
  url: string
  html: string
  /** 「周次」下拉的参数名；没识别到为空串 */
  param: string
  /** 该下拉的可选周次 */
  values: string[]
}

export function parseQzPage(raw: string): QzPage | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as Partial<QzPage> | null
    if (!o || typeof o.html !== 'string' || !o.html) return null
    return {
      url: typeof o.url === 'string' ? o.url : '',
      html: o.html,
      param: typeof o.param === 'string' ? o.param : '',
      values: Array.isArray(o.values) ? o.values.filter((v): v is string => typeof v === 'string') : [],
    }
  } catch {
    return null
  }
}

/** 同一门课的判定：同名 + 同星期 + 同节次 */
export const qzKey = (c: RuleCourse) => `${c.name}|${c.weekday}|${c.startPeriod}-${c.endPeriod}`

/**
 * 合并各周抓到的结果：周次 = 这门课出现过的那几周。
 * 细节（教师/教室）取第一次出现的那个。
 */
export function mergeQzWeeks(parts: { value: string; out: RuleOutput }[]): RuleOutput {
  const map = new Map<string, { c: RuleCourse; weeks: Set<number> }>()
  for (const { value, out } of parts) {
    const w = Number(value)
    if (!Number.isFinite(w) || w < 1) continue
    for (const c of out.courses) {
      const k = qzKey(c)
      const hit = map.get(k)
      if (hit) hit.weeks.add(w)
      else map.set(k, { c, weeks: new Set([w]) })
    }
  }
  const courses = [...map.values()].map(({ c, weeks }) => ({
    ...c,
    weeks: [...weeks].sort((a, b) => a - b).join(','),
  }))
  return { courses, diagnostics: [] }
}

/** 结果里所有课程一共覆盖了几周（判断格子是否自带周次） */
export function weekCoverage(out: RuleOutput): number {
  let mask = 0n
  for (const c of out.courses) mask |= parseWeekExpr(c.weeks).mask
  return maskToWeeks(mask).length
}

/** 各周抓到的课程集合是否完全相同（完全相同 = 周次参数没生效，不能拿来做合并） */
export function weeksVary(parts: { value: string; out: RuleOutput }[]): boolean {
  if (parts.length < 2) return false
  const sig = (o: RuleOutput) => o.courses.map(qzKey).sort().join(';')
  const first = sig(parts[0].out)
  return parts.some((p) => sig(p.out) !== first)
}

/** 取课程更多的那组 */
export function betterQz(a: RuleOutput, b: RuleOutput): RuleOutput {
  return b.courses.length > a.courses.length ? b : a
}
