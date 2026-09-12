import type { Diagnostic } from '../types'
import type { RuleCourse, RuleOutput, CsvMapping } from '../importer'
import { extractPhone, parseWeekday } from '../importer'
import { parsePeriodRange } from '../weeks'
 
/* HTML 课表导入：不依赖 DOMParser，纯文本表格提取，Node/浏览器通用。
   两种形态：
   - table：一行一条课，列映射同 CSV
   - grid：课表网格，行=节次、列=星期，格内多行文本按模板拆字段 */

 
interface Cell {
  text: string
  rowspan: number
  colspan: number
}
 
/**
 * 按嵌套深度切出每个 <table> 的完整区间（含内层）。
 * 不能用 /<table[\s\S]*?<\/table>/ 这种非贪婪匹配：页面里常有「外层布局表套内层课表」，
 * 非贪婪会在内层的第一个 </table> 就截断，把外层表切坏。
 * 返回按起始位置升序排列，索引 0 是最外层的第一个表。
 */
function tableSpans(html: string): { start: number; end: number }[] {
  const re = /<table\b[^>]*>|<\/table\s*>/gi
  const stack: number[] = []
  const out: { start: number; end: number }[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    if (m[0][1] === '/') {
      const s = stack.pop()
      if (s !== undefined) out.push({ start: s, end: re.lastIndex })
    } else {
      stack.push(m.index)
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** 表头带「星期」的表格才像课表 */
const KB_TABLE_RE = /星期|周一|Monday|Mon\b/i

/**
 * 自动挑课表表格：优先「含星期表头、且自身不再嵌套表格」的最内层表格；
 * 退而求其次取第一个含星期的；都没有则回到 0（交给调用方报 NO_TABLE）。
 */
function autoTableIndex(html: string): number {
  const spans = tableSpans(html)
  if (spans.length === 0) return 0
  let fallback = -1
  for (let i = 0; i < spans.length; i++) {
    const inner = html.slice(spans[i].start, spans[i].end)
    if (!KB_TABLE_RE.test(inner)) continue
    if (fallback < 0) fallback = i
    if (tableSpans(inner).length <= 1) return i
  }
  return fallback >= 0 ? fallback : 0
}

/** 诊断用：自动挑出课表表格并返回单元格矩阵 */
export function timetableGrid(html: string): string[][] {
  return extractTable(html, autoTableIndex(html))
}

/** 直接解析已经拿到的单元格矩阵（逐周抓回来的数据用这个，不再经过 HTML） */
export function parseGrid(grid: string[][], opts: HtmlGridOptions = { mode: 'grid' }): RuleOutput {
  if (grid.length === 0) {
    return { courses: [], diagnostics: [{ level: 'error', code: 'NO_TABLE', message: '页面中没有找到课表表格' }] }
  }
  return parseGridMode(grid, opts)
}

/** 提取 HTML 里第 tableIndex 个 <table> 的单元格矩阵（已展开 rowspan/colspan） */
export function extractTable(html: string, tableIndex = 0): string[][] {
  const tableSpan = tableSpans(html)[tableIndex]
  if (!tableSpan) return []
  const t = html.slice(tableSpan.start, tableSpan.end)
  const rows: Cell[][] = []
  for (const rm of t.matchAll(/<tr[\s\S]*?<\/tr>/gi)) {
    const cells: Cell[] = []
    for (const cm of rm[0].matchAll(/<(td|th)([^>]*)>([\s\S]*?)<\/\1>/gi)) {
      const attrs = cm[2]
      const span = (name: string) => {
        const m = attrs.match(new RegExp(`${name}\\s*=\\s*["']?(\\d+)`, 'i'))
        return m ? parseInt(m[1], 10) : 1
      }
      cells.push({ text: cellText(cm[3]), rowspan: span('rowspan'), colspan: span('colspan') })
    }
    rows.push(cells)
  }
  // 展开 rowspan/colspan
  const grid: string[][] = []
  const pending = new Map<string, { text: string; remain: number }>()
  rows.forEach((cells, r) => {
    const out: string[] = []
    let c = 0
    const fill = () => {
      while (pending.has(`${r},${c}`)) {
        out[c] = pending.get(`${r},${c}`)!.text
        c++
      }
    }
    fill()
    for (const cell of cells) {
      fill()
      for (let k = 0; k < cell.colspan; k++) {
        out[c] = cell.text
        for (let dr = 1; dr < cell.rowspan; dr++) pending.set(`${r + dr},${c}`, { text: cell.text, remain: 0 })
        c++
      }
      fill()
    }
    grid.push(out)
  })
  return grid
}
 
/** 格内文本：一行一段，空行丢掉；只有连续两个以上 <br> 才留一个空行，作为格内多门课的分隔 */
function cellText(inner: string): string {
  return inner
    // 块级元素结束也当换行：不少教务系统把每个字段（课程/周次/教师/教室）放在各自的 <div> 里
    .replace(/<\/(?:div|p|li|tr|td|section)\s*>/gi, '<br>')
    .replace(/(?:<br\s*\/?\s*>\s*){2,}/gi, '\n\x00\n')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
    .replace(/\x00/g, '')
}
 
export interface HtmlTableOptions {
  mode: 'table'
  tableIndex?: number
  mapping: CsvMapping // 列下标映射，skipRows 生效
}
 
export interface HtmlGridOptions {
  mode: 'grid'
  tableIndex?: number
  headerRows?: number // 顶部表头行数，默认 1
  periodCol?: number // 节次所在列，默认 0
  weekdayStartCol?: number // 周一所在列，默认 1
  /** 格内多行：第 1 行课名，其余行按正则找教师/地点/周次 */
  weeksPattern?: string // 默认匹配「1-16周」「1-8,10周(单)」等
}
 
export type HtmlOptions = HtmlTableOptions | HtmlGridOptions
 
export function parseHtml(html: string, opts: HtmlOptions): RuleOutput {
  const grid = extractTable(html, opts.tableIndex ?? autoTableIndex(html))
  if (grid.length === 0) {
    return { courses: [], diagnostics: [{ level: 'error', code: 'NO_TABLE', message: '页面中没有找到课表表格' }] }
  }
  if (opts.mode === 'table') return parseTableMode(grid, opts)
  return parseGridMode(grid, opts)
}
 
function parseTableMode(grid: string[][], opts: HtmlTableOptions): RuleOutput {
  const diags: Diagnostic[] = []
  const courses: RuleCourse[] = []
  const map = opts.mapping
  grid.slice(map.skipRows ?? 1).forEach((cells, i) => {
    const row = i + (map.skipRows ?? 1) + 1
    const name = cells[map.name]?.trim()
    if (!name) return
    const weekday = parseWeekday(cells[map.weekday])
    if (!weekday) {
      diags.push({ level: 'error', code: 'UNPARSED_WEEKDAY', message: `第 ${row} 行星期无法解析：${cells[map.weekday] ?? ''}`, at: { row } })
      return
    }
    const pr = parsePeriodRange(cells[map.periods] ?? '')
    if (!pr) {
      diags.push({ level: 'error', code: 'UNPARSED_PERIOD', message: `第 ${row} 行节次无法解析：${cells[map.periods] ?? ''}`, at: { row } })
      return
    }
    courses.push({
      name,
      teacher: map.teacher != null ? cells[map.teacher]?.trim() || undefined : undefined,
      teacherPhone: map.teacherPhone != null
        ? cells[map.teacherPhone]?.trim() || undefined
        : map.teacher != null ? extractPhone(cells[map.teacher]) : undefined,
      location: map.location != null ? cells[map.location]?.trim() || undefined : undefined,
      weekday,
      startPeriod: pr.start,
      endPeriod: pr.end,
      weeks: cells[map.weeks] ?? '',
    })
  })
  return { courses, diagnostics: diags }
}
 
/** 像教室的行：带楼/馆/室等字，或「教一 201」「理教302」「A-301」这种短前缀 + 房号 */
const LOCATION_RE = /楼|馆|室|区|号|[A-Z]\d{2,}|^[\u4e00-\u9fa5]{1,4}\s*[A-Z]?-?\d{2,4}$/

/**
 * 周次串。**必须带「周」字**，这是关键：
 * 强智等系统格子里写「01-02小节 第2-16周」，周字若可选，就会把节次「01-02」
 * 当成周次，整门课只落到第 1-2 周 —— 表现就是「只导入了一周」。
 * 允许前置「第」但不捕获；允许「1-8周(单)」「1-8,10-16周」「2-8周(双),9-12周」。
 */
const WEEKS_NUMS = String.raw`\d{1,2}(?:\s*[-~–—]\s*\d{1,2})?(?:\s*[,，]\s*\d{1,2}(?:\s*[-~–—]\s*\d{1,2})?)*`
const WEEKS_SEG = `${WEEKS_NUMS}\\s*周\\s*(?:[（(]\\s*[单双]\\s*[)）]|[单双])?`
const DEFAULT_WEEKS_RE = new RegExp(`(?:第)?(${WEEKS_SEG}(?:\\s*[,，]\\s*${WEEKS_SEG})*)`)

/** 行内标签前缀：「教师：」「上课周次:」等，剥掉才拿去当教师/教室 */
const LABEL_RE = /^\s*(?:授课教师|上课教师|教师|老师|上课周次|周次|上课地点|地点|教室|校区|课程名称|课程)\s*[:：]\s*/

/** 行内的节次片段：「01-02小节」「第1-2节」等，既不是教师也不是教室 */
const PERIOD_INLINE_RE = /第?\s*\d{1,2}\s*[-~–—]\s*\d{1,2}\s*小节|第?\s*\d{1,2}\s*[-~–—]\s*\d{1,2}\s*节|小节|节次/g

/**
 * 从格子里写的节次取区间：「(01-02小节)」「第1-2节」→ {start:1,end:2}。
 * 强智的课表行标签是「第一节…第十一节」，而真正占几节写在格子里，
 * 不取这个的话卡片只会占 1 行、高度不够显示教室。
 */
function periodFromBlock(block: string): { start: number; end: number } | null {
  const m = block.match(/(\d{1,2})\s*[-~–—]\s*(\d{1,2})\s*小?节/)
  if (!m) return null
  const a = Number(m[1])
  const b = Number(m[2])
  return a >= 1 && b >= a && b <= 20 ? { start: a, end: b } : null
}

/** 剥掉行内的节次与周次片段，剩下的才是教师/教室（强智常把课程、教师、节次、周次写在同一行） */
function residualOf(line: string, weeksRe: RegExp): string {
  return line
    .replace(PERIOD_INLINE_RE, ' ')
    .replace(new RegExp(weeksRe.source, 'g'), ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 清掉教务系统塞在教室/教师后面的冗余标记：
 * 「（全部）」「（单）」「（双）」是单双周标记，「星期四」是星期（网格里已经有了）。
 * 另外「3#教学楼（南）-3#B102」这种只保留最后的房号 —— 卡片上房号更具体也放得下。
 */
function cleanField(raw: string): string {
  const s = raw
    .replace(/[（(]\s*(?:全部|全周|单周|双周|单|双)\s*[)）]/g, '')
    .replace(/星期[一二三四五六日天]/g, '')
    .replace(/周[一二三四五六日天]/g, '')
    .replace(/[\s·,，;；]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  const parts = s.split(/[-–—]/).map((x) => x.trim()).filter(Boolean)
  if (parts.length >= 2) {
    const head = parts.slice(0, -1).join('-')
    const tail = parts[parts.length - 1]
    if (tail.length <= 8 && /[0-9]/.test(tail) && /楼|馆|区|号|教|苑/.test(head)) return tail
  }
  return s
}

function parseGridMode(grid: string[][], opts: HtmlGridOptions): RuleOutput {
  const diags: Diagnostic[] = []
  const courses: RuleCourse[] = []
  const headerRows = opts.headerRows ?? 1
  const periodCol = opts.periodCol ?? 0
  const startCol = opts.weekdayStartCol ?? 1
  const weeksRe = opts.weeksPattern ? new RegExp(opts.weeksPattern) : DEFAULT_WEEKS_RE
  const seen = new Map<string, RuleCourse>()
 
  grid.slice(headerRows).forEach((cells, ri) => {
    // 行标签给的节次（「1-2」「第一节」），取不到就用行号
    const rowPr = parsePeriodRange(cells[periodCol] ?? '') ?? { start: ri + 1, end: ri + 1 }
    for (let wd = 1; wd <= 7; wd++) {
      const raw = cells[startCol + wd - 1]
      if (!raw?.trim()) continue
      // 同一格可能有多门课（空行分隔）
      for (const block of raw.split(/\n{2,}/)) {
        const lines = block.split('\n').map((l) => l.trim().replace(LABEL_RE, '').trim()).filter(Boolean)
        if (lines.length === 0) continue
        // 节次优先取格子里写的（强智：「(01-02小节)」）
        const pr = periodFromBlock(block) ?? rowPr
        // 周次常写在课程名后面：「大学英语(1-16周)」「高等数学1-16周」
        const nameRaw = lines[0]
        const nameWm = nameRaw.match(weeksRe)
        const name = nameWm
          ? nameRaw.replace(nameWm[0], '').replace(/[（(]\s*[)）]/g, '').trim() || nameRaw
          : nameRaw
        const rest = lines.slice(1).join(' ')
        const wm = nameWm ?? rest.match(weeksRe) ?? block.match(weeksRe)
        if (!wm) {
          diags.push({ level: 'warn', code: 'NO_WEEKS', message: `「${name}」没有识别出周次，按整学期处理`, at: { snippet: block } })
        }
        const weeks = wm ? wm[1].replace(/周/g, '').replace(/[（(]/g, '').replace(/[)）]/g, '').replace(/\s+/g, '').trim() : '1-52'
        // 教师 / 教室从「残行」里挑：先把节次、周次、标签前缀都剥掉，再清掉（全部）/星期四 这类冗余
        const residual = lines.map((l) => residualOf(l, weeksRe))
        const tail = residual.slice(1)
        const locationRaw = tail.find((l) => l && LOCATION_RE.test(l))
        const location = cleanField(locationRaw ?? '') || undefined
        const cleanPhone = extractPhone(block)
        const phoneLine = cleanPhone ? tail.find((l) => l.replace(/[\s\-]/g, '').includes(cleanPhone)) : undefined
        const teacherRaw = tail.find((l) => l && l !== locationRaw && l !== phoneLine && !LOCATION_RE.test(l) && !/^\d+$/.test(l))
        const teacher = cleanField(teacherRaw ?? '') || undefined
        // rowspan 展开后同一门课出现在连续多行：合并为一个节次区间
        const key = `${name}|${wd}|${weeks}`
        const prev = seen.get(key)
        if (prev && pr.start <= prev.endPeriod + 1) {
          prev.endPeriod = Math.max(prev.endPeriod, pr.end)
          if (!prev.teacher && teacher) prev.teacher = teacher
          if (!prev.teacherPhone && cleanPhone) prev.teacherPhone = cleanPhone
          if (!prev.location && location) prev.location = location
          continue
        }
        const rc: RuleCourse = { name, teacher, teacherPhone: cleanPhone, location, weekday: wd, startPeriod: pr.start, endPeriod: pr.end, weeks }
        seen.set(key, rc)
        courses.push(rc)
      }
    }
  })
  return { courses, diagnostics: diags }
}
