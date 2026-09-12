/* 周次表达式 → 位掩码。bit(n-1) 表示第 n 周。
   支持："1-16" "1-8,10,12-16" "2-16双" "1-15(单)" "3" "1-16周" 等常见写法。 */

export function weeksToMask(weeks: number[]): bigint {
  let m = 0n
  for (const w of weeks) if (w >= 1) m |= 1n << BigInt(w - 1)
  return m
}

export function maskToWeeks(mask: bigint): number[] {
  const out: number[] = []
  for (let w = 1; mask >= 1n << BigInt(w - 1); w++) {
    if ((mask >> BigInt(w - 1)) & 1n) out.push(w)
  }
  return out
}

export function maskHasWeek(mask: bigint, week: number): boolean {
  return week >= 1 && ((mask >> BigInt(week - 1)) & 1n) === 1n
}

const FULLWIDTH: Record<string, string> = {
  '，': ',', '、': ',', '－': '-', '—': '-', '～': '-', '~': '-',
  '（': '(', '）': ')', '０': '0', '１': '1', '２': '2', '３': '3', '４': '4',
  '５': '5', '６': '6', '７': '7', '８': '8', '９': '9',
}

export function parseWeekExpr(raw: string): { mask: bigint; error?: string } {
  let s = raw.trim()
  for (const [k, v] of Object.entries(FULLWIDTH)) s = s.split(k).join(v)
  let parity: 'odd' | 'even' | null = null
  if (/单/.test(s)) parity = 'odd'
  if (/双/.test(s)) parity = 'even'
  s = s.replace(/[()（）]/g, '').replace(/[单双周节]/g, '').trim()
  if (!s) return { mask: 0n, error: 'EMPTY_WEEK_EXPR' }
  let mask = 0n
  for (const part of s.split(',')) {
    const p = part.trim()
    if (!p) continue
    const m = p.match(/^(\d+)(?:-(\d+))?$/)
    if (!m) return { mask: 0n, error: `UNPARSED_WEEK_PART:${part}` }
    const a = parseInt(m[1], 10)
    const b = m[2] ? parseInt(m[2], 10) : a
    if (a < 1 || b < a || b > 64) return { mask: 0n, error: `WEEK_RANGE_INVALID:${part}` }
    for (let w = a; w <= b; w++) {
      if (parity === 'odd' && w % 2 === 0) continue
      if (parity === 'even' && w % 2 === 1) continue
      mask |= 1n << BigInt(w - 1)
    }
  }
  return { mask }
}

/* 节次范围："1-2" "3-4节" "第1,2节" "01-02小节" "第一节" → [start,end] */
export function parsePeriodRange(raw: string): { start: number; end: number } | null {
  let s = raw.trim()
  for (const [k, v] of Object.entries(FULLWIDTH)) s = s.split(k).join(v)
  // 「01-02小节」（强智写法）里的「小」必须先去掉，否则会落到 ^\d+-\d+$ 之外
  s = s.replace(/小节/g, '').replace(/[第节()]/g, '')
  let m = s.match(/^(\d+)\s*-\s*(\d+)$/)
  if (m) {
    const a = parseInt(m[1], 10), b = parseInt(m[2], 10)
    return a >= 1 && b >= a ? { start: a, end: b } : null
  }
  // 中文序号：「第一节」「第一、二节」（强智的行标签就是「第一节…第十一节」）
  const cn = s.split(',').map((p) => cnNumber(p))
  if (cn.length > 0 && cn.every((n) => n !== null)) {
    const ns = cn as number[]
    const a = Math.min(...ns), b = Math.max(...ns)
    if (a >= 1 && b >= a) return { start: a, end: b }
  }
  const nums = s.split(',').map((x) => parseInt(x.trim(), 10)).filter((n) => !isNaN(n))
  if (!nums.length) return null
  const a = Math.min(...nums), b = Math.max(...nums)
  return a >= 1 && b >= a ? { start: a, end: b } : null
}

const CN_NUM: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

/** 中文序号 → 数字：一 / 十 / 十一 / 十八 / 二十 / 二十一；非纯中文序号返回 null */
export function cnNumber(raw: string): number | null {
  const t = raw.trim()
  if (!t || /[^\u4e00-\u9fa5]/.test(t)) return null
  if (t === '十') return 10
  if (t.charAt(0) === '十') {
    if (t.length === 1) return 10
    const b = CN_NUM[t.charAt(1)]
    return b != null ? 10 + b : null
  }
  const a = CN_NUM[t.charAt(0)]
  if (a == null) return null
  if (t.length === 1) return a
  if (t.charAt(1) === '十') {
    if (t.length === 2) return a * 10
    const b = CN_NUM[t.charAt(2)]
    return b != null ? a * 10 + b : null
  }
  return null
}
