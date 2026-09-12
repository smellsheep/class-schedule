import { describe, expect, it } from 'vitest'
import type { Course, Semester, SessionRule } from '../types'
import type { Snapshot } from '../engine'
import { weeksToMask } from '../weeks'
import { digestBody, planDigest } from '../digest'

const sem: Semester = {
  id: 's1',
  name: '秋季学期',
  startDate: '2026-08-31', // 周一
  totalWeeks: 20,
  timeGrid: [
    { index: 1, start: 8 * 60 + 30, end: 9 * 60 + 15 },
    { index: 2, start: 9 * 60 + 25, end: 10 * 60 + 10 },
    { index: 3, start: 10 * 60 + 25, end: 11 * 60 + 10 },
    { index: 4, start: 11 * 60 + 20, end: 12 * 60 + 5 },
  ],
  vacations: [],
  examWeeks: [19, 20],
}

const major: Course = {
  id: 'c1', semesterId: 's1', name: '专业教育', teacher: '李玲',
  color: '#4F5BD5', identityKey: 'k1', hidden: false, source: 'import',
}
// 专业教育：周一 1–2 节，B102
const rule: SessionRule = {
  id: 'r1', courseId: 'c1', weekday: 1, startPeriod: 1, endPeriod: 2,
  weeksMask: weeksToMask([1, 2, 3, 4]), location: 'B102', teacher: '李玲',
}

const snap: Snapshot = { semester: sem, courses: [major], rules: [rule], overrides: [], entries: [] }

describe('每日课程提醒', () => {
  it('正文按开始时间排序，格式「08:30 专业教育 · B102」', () => {
    expect(
      digestBody([
        { start: 9 * 60 + 25, name: '操作系统', location: 'B211' },
        { start: 8 * 60 + 30, name: '专业教育', location: 'B102' },
      ]),
    ).toBe('08:30 专业教育 · B102\n09:25 操作系统 · B211')
  })

  it('只排有课的天，标题带日期与星期', () => {
    // 2026-08-31 是周一；未来 7 天里只有这一天有课
    const items = planDigest(snap, '2026-08-31', 7 * 60 + 30, new Date('2026-08-30T00:00:00').getTime(), 7)
    expect(items).toHaveLength(1)
    expect(items[0].title).toBe('8月31日 周一 · 1 门课')
    expect(items[0].body).toBe('08:30 专业教育 · B102')
    expect(items[0].id).toBe('2026-08-31')
  })

  it('关闭（0）时不排任何东西', () => {
    expect(planDigest(snap, '2026-08-31', 0, 0, 7)).toEqual([])
  })

  it('已经过去的时刻跳过', () => {
    const after = new Date('2026-08-31T23:00:00').getTime()
    expect(planDigest(snap, '2026-08-31', 7 * 60 + 30, after, 7)).toEqual([])
  })

  it('跨到下一周时也能排到', () => {
    // 从 9/1 起排 7 天，会覆盖到 9/7（下周一，第 2 周，仍在 weeksMask 里）
    const items = planDigest(snap, '2026-09-01', 7 * 60 + 30, new Date('2026-08-31T00:00:00').getTime(), 7)
    expect(items.map((i) => i.id)).toEqual(['2026-09-07'])
  })
})
