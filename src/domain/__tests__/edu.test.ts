import { describe, expect, it } from 'vitest'
import { guessTerm, parseJcs, parseZfKbList, termLabel, zcdToWeeks } from '../edu/zhengfang'
import { detectSystem, hostOf, isTimetablePage, scrubUrl } from '../edu/systems'
import { schoolByUrl, schoolCount, searchSchools, urlFromQuery } from '../edu/schools'
import { wrapRun, zfTermOptions, PROBE_JS } from '../edu/scripts'
import { isNewer, issueUrl } from '../edu/release'
import { mergeByWeeks, weekCoverage } from '../edu/qiangzhi'
import { parseHtml } from '../importers/html'

describe('正方新版课表解析', () => {
  it('周次串逐段解析，单双周只作用于本段', () => {
    expect(zcdToWeeks('1-16周').weeks).toBe('1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16')
    expect(zcdToWeeks('1-8周(单)').weeks).toBe('1,3,5,7')
    expect(zcdToWeeks('2-8周(双),9-12周').weeks).toBe('2,4,6,8,9,10,11,12')
    expect(zcdToWeeks('1,3,5-7周').weeks).toBe('1,3,5,6,7')
  })

  it('节次串支持 3-4 / 0304 / 5', () => {
    expect(parseJcs('3-4')).toEqual([3, 4])
    expect(parseJcs('0304')).toEqual([3, 4])
    expect(parseJcs('5')).toEqual([5, 5])
    expect(parseJcs('11-13')).toEqual([11, 13])
    expect(parseJcs('x')).toBeNull()
  })

  it('kbList → 规则输出，坏行进诊断不进课程', () => {
    const out = parseZfKbList({
      kbList: [
        { kcmc: '高等数学', xm: '张三', cdmc: '教 101', xqj: '1', jcs: '1-2', zcd: '1-16周' },
        { kcmc: '体育', xm: '', cdmc: '操场', xqj: '3', jcs: '7-8', zcd: '1-8周(单),10-16周' },
        { kcmc: '', xqj: '2', jcs: '3-4', zcd: '1-16周' },
        { kcmc: '坏星期', xqj: '9', jcs: '3-4', zcd: '1-16周' },
      ],
      xsxx: { XM: '不应出现' },
    })
    expect(out.courses).toHaveLength(2)
    expect(out.courses[0]).toMatchObject({ name: '高等数学', teacher: '张三', location: '教 101', weekday: 1, startPeriod: 1, endPeriod: 2 })
    expect(out.courses[1]).toMatchObject({ name: '体育', weekday: 3, startPeriod: 7, endPeriod: 8, weeks: '1,3,5,7,10,11,12,13,14,15,16' })
    expect(out.courses[1].teacher).toBeUndefined()
    expect(out.diagnostics.map((d) => d.code)).toEqual(['EMPTY_NAME', 'BAD_WEEKDAY'])
    expect(JSON.stringify(out)).not.toContain('不应出现')
    expect(out.timeGrid).toBeUndefined()
  })

  it('空列表给一条错误诊断', () => {
    const out = parseZfKbList({ kbList: [] })
    expect(out.courses).toHaveLength(0)
    expect(out.diagnostics[0].code).toBe('EMPTY')
  })

  it('学期文案与猜测', () => {
    expect(termLabel({ xnm: '2025', xqm: '3' })).toBe('2025–2026 学年 第 1 学期')
    expect(termLabel({ xnm: '2025', xqm: '12' })).toBe('2025–2026 学年 第 2 学期')
    expect(guessTerm(new Date(2026, 8, 6))).toEqual({ xnm: '2026', xqm: '3' })
    expect(guessTerm(new Date(2026, 2, 1))).toEqual({ xnm: '2025', xqm: '12' })
    expect(guessTerm(new Date(2026, 0, 10))).toEqual({ xnm: '2025', xqm: '3' })
  })

  it('课表页下拉 → 当前与上一学年的学期', () => {
    const opts = zfTermOptions({ xnm: ['2023', '2024', '2025', '2026'], xqm: ['3', '12', '16'], sel: { xnm: '2025', xqm: '3' } })
    expect(opts).toEqual([
      { xnm: '2025', xqm: '3' }, { xnm: '2025', xqm: '12' }, { xnm: '2025', xqm: '16' },
      { xnm: '2024', xqm: '3' }, { xnm: '2024', xqm: '12' }, { xnm: '2024', xqm: '16' },
    ])
  })
})

describe('教务系统指纹', () => {
  it('按地址认系统', () => {
    expect(detectSystem('https://jwglxt.sdu.edu.cn/jwglxt/xtgl/index_initMenu.html')).toBe('zhengfang_new')
    expect(detectSystem('http://jwxt.xxx.edu.cn/jsxsd/framework/xsMain.jsp')).toBe('qiangzhi')
    expect(detectSystem('http://jw.xxx.edu.cn/', 'urp')).toBe('urp')
    expect(detectSystem('http://jw.xxx.edu.cn/')).toBeNull()
  })

  it('课表页判断', () => {
    expect(isTimetablePage('zhengfang_new', 'https://x/jwglxt/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default', '')).toBe(true)
    expect(isTimetablePage('zhengfang_new', 'https://x/jwglxt/xtgl/index_initMenu.html', '课表')).toBe(false)
    expect(isTimetablePage('qiangzhi', 'http://x/jsxsd/xskb/xskb_list.do', '学生个人课表')).toBe(true)
    expect(isTimetablePage(null, 'http://x/login', '统一身份认证')).toBe(false)
  })

  it('地址脱敏只留主机和路径', () => {
    expect(scrubUrl('https://jw.x.edu.cn/jwglxt/kbcx/a.html?gnmkdm=N2151&su=2021001#x')).toBe('https://jw.x.edu.cn/jwglxt/kbcx/a.html')
    expect(hostOf('https://jw.x.edu.cn/a/b')).toBe('jw.x.edu.cn')
  })
})

describe('学校索引', () => {
  it('内置索引非空，可按名字与网址搜索', () => {
    expect(schoolCount()).toBeGreaterThan(1000)
    const r = searchSchools('山东大学')
    expect(r[0].name).toBe('山东大学')
    expect(r[0].url).toMatch(/^https?:\/\//)
    expect(searchSchools('sdu.edu.cn').length).toBeGreaterThan(0)
    expect(searchSchools('')).toEqual([])
  })

  it('输入网址时补协议；同主机可回查学校', () => {
    expect(urlFromQuery('jwglxt.sdu.edu.cn/jwglxt')).toBe('http://jwglxt.sdu.edu.cn/jwglxt')
    expect(urlFromQuery('https://a.b.edu.cn')).toBe('https://a.b.edu.cn')
    expect(urlFromQuery('山东')).toBeNull()
    const s = searchSchools('浙江大学')[0]
    expect(schoolByUrl(s.url)?.name).toBe('浙江大学')
  })
})

describe('注入脚本包装', () => {
  it('结果经 TtBridge.post 回传，带 id', async () => {
    const posted: string[] = []
    const g = globalThis as unknown as { TtBridge?: { post: (s: string) => void } }
    g.TtBridge = { post: (s) => posted.push(s) }
    try {
      new Function(wrapRun('r1', 'return 1 + 1;'))()
      new Function(wrapRun('r2', 'throw new Error("boom");'))()
      await new Promise((r) => setTimeout(r, 0))
    } finally {
      delete g.TtBridge
    }
    expect(posted.map((s) => JSON.parse(s))).toEqual([
      { id: 'r1', ok: true, r: 2 },
      { id: 'r2', ok: false, e: 'boom' },
    ])
  })
})

describe('未识别页出口', () => {
  it('版本比较：只认数字段，前缀 v 可有可无', () => {
    expect(isNewer('v1.4.56', '1.4.55')).toBe(true)
    expect(isNewer('1.5', '1.4.55')).toBe(true)
    expect(isNewer('1.4.55', '1.4.55')).toBe(false)
    expect(isNewer('1.4.9', 'v1.4.55')).toBe(false)
    expect(isNewer('nightly', '1.4.55')).toBe(false)
    expect(isNewer('1.5.0', '')).toBe(false)
  })

  it('反馈链接只带脱敏地址、系统猜测、版本号', () => {
    const u = new URL(issueUrl({ url: 'http://jw.x.edu.cn/kbcx/list.jsp?JSESSIONID=abc&xh=2021001', system: 'zhengfang_new', version: '1.4.55' }))
    expect(u.pathname).toBe('/shuakami/timetable/issues/new')
    const body = u.searchParams.get('body') ?? ''
    expect(body).toContain('http://jw.x.edu.cn/kbcx/list.jsp')
    expect(body).not.toContain('JSESSIONID')
    expect(body).not.toContain('2021001')
    expect(body).toContain('正方教务')
    expect(body).toContain('1.4.55')
  })
})

describe('非正方系统兜底：页面表格通用解析', () => {
  it('课表网格 HTML 能解出课程', () => {
    const html = `<html><body><table>
      <tr><th>节次</th><th>星期一</th><th>星期二</th><th>星期三</th><th>星期四</th><th>星期五</th></tr>
      <tr><td>1-2</td><td>高等数学<br>1-16周<br>教一 201<br>张三</td><td></td><td>大学英语<br>1-8周(单)<br>外语楼 305</td><td></td><td></td></tr>
      <tr><td>3-4</td><td></td><td>程序设计<br>3-18周<br>信息楼 A102</td><td></td><td></td><td></td></tr>
    </table></body></html>`
    const out = parseHtml(html, { mode: 'grid' })
    expect(out.courses.map((c) => [c.name, c.weekday, c.startPeriod, c.endPeriod, c.weeks, c.location])).toEqual([
      ['高等数学', 1, 1, 2, '1-16', '教一 201'],
      ['大学英语', 3, 1, 2, '1-8单', '外语楼 305'],
      ['程序设计', 2, 3, 4, '3-18', '信息楼 A102'],
    ])
  })

  it('登录页没有课表表格 → 无课程，进未识别', () => {
    const out = parseHtml('<html><body><form><input name="u"><input name="p"></form></body></html>', { mode: 'grid' })
    expect(out.courses).toHaveLength(0)
    expect(out.diagnostics[0].code).toBe('NO_TABLE')
  })

  it('课表套在外层布局表里：自动挑内层课表，不被外层带偏', () => {
    const html = `<html><body><table width="100%"><tr><td>
      <table>
        <tr><th>节次</th><th>星期一</th><th>星期二</th></tr>
        <tr><td>1-2</td><td>高等数学<br>1-16周<br>教一 201</td><td></td></tr>
      </table>
    </td></tr></table></body></html>`
    const out = parseHtml(html, { mode: 'grid' })
    expect(out.courses.map((c) => [c.name, c.weekday, c.startPeriod, c.endPeriod])).toEqual([['高等数学', 1, 1, 2]])
  })

  it('强智格：不能把节次「01-02小节」当成周次，且剥掉「教师：」前缀', () => {
    const html = `<html><body><table>
      <tr><th>节次</th><th>星期一</th><th>星期二</th></tr>
      <tr><td>01-02小节</td><td>专业教育<br>教师：李玲<br>01-02小节 第2-16周<br>B102</td><td></td></tr>
      <tr><td>03-04小节</td><td></td><td>操作系统<br>教师：韩辉 03-04小节 第1-8周(单)<br>B311</td></tr>
    </table></body></html>`
    const out = parseHtml(html, { mode: 'grid' })
    expect(out.courses.map((c) => [c.name, c.teacher, c.weeks, c.weekday, c.startPeriod, c.location])).toEqual([
      ['专业教育', '李玲', '2-16', 1, 1, 'B102'],
      ['操作系统', '韩辉', '1-8单', 2, 3, 'B311'],
    ])
  })
})

describe('强智课表：逐周读页面，反推每门课的周次', () => {
  const kb = (rows: string) =>
    parseHtml(`<table><tr><th>节次</th><th>星期一</th><th>星期二</th></tr>${rows}</table>`, { mode: 'grid' })

  it('周次写在课程名后面也能拆出来', () => {
    const out = kb('<tr><td>01-02小节</td><td>大学英语(1-16周)<br>张三<br>一教101</td><td></td></tr>')
    expect(out.courses[0]).toMatchObject({
      name: '大学英语', teacher: '张三', location: '一教101', weeks: '1-16', startPeriod: 1, endPeriod: 2,
    })
  })

  it('每个字段各自包在 <div> 里也能按行拆开', () => {
    const html = '<table><tr><th>节次</th><th>星期一</th></tr><tr><td>01-02小节</td><td><div>高等数学</div><div>1-16周</div><div>李四</div><div>B201</div></td></tr></table>'
    const out = parseHtml(html, { mode: 'grid' })
    expect(out.courses[0]).toMatchObject({ name: '高等数学', teacher: '李四', location: 'B201', weeks: '1-16' })
  })

  it('节次「01-02小节」解析为 1-2 节；周次覆盖 16 周', () => {
    const out = kb('<tr><td>01-02小节</td><td>高等数学<br>1-16周</td><td></td></tr>')
    expect(out.courses[0]).toMatchObject({ startPeriod: 1, endPeriod: 2 })
    expect(weekCoverage(out)).toBe(16)
  })

  it('节次取格子里写的「(01-02小节)」，卡片才会跨两节', () => {
    const out = kb('<tr><td>第一节</td><td>专业教育<br>教师: 李玲<br>(01-02小节)第2-16周(全周)</td><td></td></tr>')
    expect(out.courses[0]).toMatchObject({
      name: '专业教育', teacher: '李玲', startPeriod: 1, endPeriod: 2, weeks: '2-16',
    })
  })

  it('行标签是「第一节」这种中文序号也能解析', () => {
    const out = kb('<tr><td>第一节</td><td>高等数学<br>1-16周</td><td></td></tr>')
    expect(out.courses[0]).toMatchObject({ startPeriod: 1, endPeriod: 1 })
  })

  it('教室清掉「（全部）」「星期四」这类冗余，只留房号', () => {
    const out = kb('<tr><td>第一节</td><td>专业教育<br>教师: 李玲<br>3#教学楼（南）-3#B102（全部）星期四<br>(01-02小节)第2-16周</td><td></td></tr>')
    expect(out.courses[0]).toMatchObject({ name: '专业教育', teacher: '李玲', location: '3#B102', weeks: '2-16' })
  })

  it('逐周结果合并：每门课的周次 = 它出现过的那几周', () => {
    // 注意：格子里故意不写周次，验证「靠出现周反推」也能算对
    const w1 = kb('<tr><td>01-02小节</td><td>高等数学<br>教师: 张三</td><td></td></tr>')
    const w2 = kb('<tr><td>01-02小节</td><td>高等数学<br>教师: 张三</td><td>大学英语<br>教师: 李四</td></tr>')
    const w3 = kb('<tr><td>01-02小节</td><td>高等数学<br>教师: 张三</td><td></td></tr>')
    const merged = mergeByWeeks([{ n: 1, out: w1 }, { n: 2, out: w2 }, { n: 3, out: w3 }])
    const byName = Object.fromEntries(merged.courses.map((x) => [x.name, x.weeks]))
    expect(byName['高等数学']).toBe('1,2,3')
    expect(byName['大学英语']).toBe('2')
    expect(merged.courses).toHaveLength(2)
  })
})

describe('探测脚本穿过同源 iframe（强智 frameset）', () => {
  interface FakeWin {
    document: { title: string; getElementsByTagName: () => { innerText: string }[]; getElementById: () => null }
    frames?: FakeWin[]
    location?: { href: string }
  }
  const doc = (kb: boolean) => ({
    title: 'x',
    getElementsByTagName: () => (kb ? [{ innerText: '节次 星期一 星期二' }] : []),
    getElementById: () => null,
  })

  const runProbe = (top: FakeWin, href: string) => {
    const g = globalThis as unknown as { window?: unknown; document?: unknown; location?: unknown }
    g.window = top
    g.document = top.document
    g.location = { href }
    try {
      return new Function(PROBE_JS)() as { table: boolean; kbUrl: string }
    } finally {
      delete g.window
      delete g.document
      delete g.location
    }
  }

  it('顶层无表、课表在子帧里 → 也算找到，并回传子帧地址', () => {
    const leaf: FakeWin = { document: doc(true), location: { href: 'https://x/jsxsd/xskb/xskb_list.do' } }
    const top: FakeWin = { document: doc(false), frames: [leaf], location: { href: 'https://x/jsxsd/framework/xsMain.jsp' } }
    const r = runProbe(top, 'https://x/jsxsd/framework/xsMain.jsp')
    expect(r.table).toBe(true)
    expect(r.kbUrl).toBe('https://x/jsxsd/xskb/xskb_list.do')
  })

  it('顶层与子帧都没有课表 → 不误报', () => {
    const top: FakeWin = { document: doc(false), frames: [{ document: doc(false) }] }
    const r = runProbe(top, 'https://x/login')
    expect(r.table).toBe(false)
  })
})
