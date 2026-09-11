import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { animate, motion, useIsPresent, useMotionValue, useTransform } from 'motion/react'
import { App as CapApp } from '@capacitor/app'
import type { NormalizedCourse, RuleOutput } from '../domain/importer'
import type { RuleManifest } from '../domain/rules'
import { parseHtml, timetableGrid } from '../domain/importers/html'
import { SYSTEM_LABEL, detectSystem, hostOf, isTimetablePage, scrubUrl, type EduSystemId } from '../domain/edu/systems'
import { schoolByUrl, searchSchools, urlFromQuery, type School } from '../domain/edu/schools'
import { zfTermOptions, type ProbeResult } from '../domain/edu/scripts'
import { betterQz, mergeQzWeeks, parseQzPage, weeksVary, type QzPage } from '../domain/edu/qiangzhi'
import { parseZfKbList, termLabel, type ZfTerm } from '../domain/edu/zhengfang'
import { LATEST_RELEASE_API, RELEASES_URL, isNewer, issueUrl } from '../domain/edu/release'
import { edu, nativeEdu, type EduNav } from './edu-browser'
import { EDU_RULE, keepEduSession, setEduBrowserOpen, type EduSyncSource } from './edu-sync'
import { copyText, haptic, nativeToast } from './widgets'
import { BackButton, FADE, Loader, Page, PrimaryButton, Row, SLIDE, Sheet, SheetClose, SheetHead, TopBar, dockStyle, tint } from './ui'

/* 教务导入：选学校 → 内置浏览器里自己登录、打开课表页 → 读当前页 → 预览（复用 ImportRunPage）。
   浏览器会话按学校独立，默认离开时清掉，开了保持登录的学校才保留；只在用户点「导入」后读取当前页面 / 同源课表接口。 */

/** 预览页用的规则对象；不进 BUILTIN_RULES，规则列表里不出现 */
export { EDU_RULE }

export interface EduFailInfo {
  url: string
  system: EduSystemId | null
  /** 点导入时页面的正文文字；给「让 AI 转换」用 */
  text: string
}

/* ---------------- 最近使用 ---------------- */

const RECENT_KEY = 'tt.edu.recent'
const RECENT_MAX = 5

function isSchool(x: unknown): x is School {
  if (typeof x !== 'object' || x === null) return false
  const o = x as Record<string, unknown>
  return typeof o.name === 'string' && typeof o.url === 'string' && (o.system === null || typeof o.system === 'string')
}

function loadRecent(): School[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter(isSchool) : []
  } catch {
    return []
  }
}

function rememberSchool(s: School) {
  const list = [s, ...loadRecent().filter((x) => x.url !== s.url)].slice(0, RECENT_MAX)
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list))
  } catch {
    /* 忽略 */
  }
}

/** 系统浏览器打开外链（GitHub）。原生壳里非本站地址由 Capacitor 转交系统浏览器 */
function openExternal(url: string) {
  window.open(url, '_blank', 'noopener')
}

const systemText = (s: EduSystemId | null) => (s ? SYSTEM_LABEL[s] : '网页')

function Chevron() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" style={{ stroke: 'var(--c-ink5)' }} strokeWidth="2.4" strokeLinecap="round" className="flex-none"><path d="m9 5 7 7-7 7" /></svg>
  )
}

function SchoolRow({ s, onClick }: { s: School; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center px-4 py-3.5 text-left transition-colors active:bg-(--c-bg)">
      <span className="min-w-0 flex-1 truncate text-[14px] font-bold text-(--c-ink)">{s.name}</span>
      <span className="mr-2.5 flex-none text-[12px] font-medium text-(--c-ink4)">{systemText(s.system)}</span>
      <Chevron />
    </button>
  )
}

/* ---------------- 选择学校 ---------------- */

export function EduSchoolPage({ onBack, onOpen }: { onBack: () => void; onOpen: (school: School) => void }) {
  const [q, setQ] = useState('')
  const [recent] = useState<School[]>(loadRecent)
  const inputRef = useRef<HTMLInputElement>(null)
  const typing = q.trim() !== ''
  const results = useMemo(() => searchSchools(q), [q])
  const url = urlFromQuery(q)
  const direct = useMemo<School | null>(() => (url ? (schoolByUrl(url) ?? { name: hostOf(url), system: null, url }) : null), [url])
  const list = typing ? [...(direct ? [direct] : []), ...results.filter((s) => s.url !== direct?.url)] : recent

  const pick = (s: School) => {
    rememberSchool(s)
    onOpen(s)
  }

  return (
    <Page>
      <div className="flex-1 overflow-y-auto px-5 pb-10 [scrollbar-width:none]">
        <TopBar title="选择学校" onBack={onBack} />

        <div className="mt-6 flex h-[44px] items-center rounded-[14px] bg-(--c-surface) px-4">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" style={{ stroke: 'var(--c-ink4)' }} strokeWidth="2.4" strokeLinecap="round" className="mr-2.5 flex-none"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && list[0]) pick(list[0])
            }}
            placeholder="学校名或教务网址"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[14.5px] font-semibold text-(--c-ink) outline-none placeholder:font-medium placeholder:text-(--c-ink4)"
          />
          {typing && (
            <button onClick={() => { setQ(''); inputRef.current?.focus() }} className="ml-2 flex h-5 w-5 flex-none items-center justify-center rounded-full bg-(--c-surface2)">
              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" style={{ stroke: 'var(--c-ink3)' }} strokeWidth="3" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          )}
        </div>

        {!typing && recent.length > 0 && <div className="mt-6 text-[12.5px] font-semibold text-(--c-ink3)">最近</div>}
        {list.length > 0 && (
          <div className={`${typing ? 'mt-4' : 'mt-2.5'} divide-y divide-(--c-surface2) overflow-hidden rounded-[16px] bg-(--c-surface)`}>
            {list.map((s) => <SchoolRow key={s.url} s={s} onClick={() => pick(s)} />)}
          </div>
        )}
        {typing && list.length === 0 && (
          <div className="mt-8 text-center text-[13px] font-medium text-(--c-ink4)">没有匹配的学校，可直接输入教务网址</div>
        )}
      </div>
    </Page>
  )
}

/* ---------------- 选学期（正方） ---------------- */

function EduTermSheet({ zf, onClose, onPick }: { zf: NonNullable<ProbeResult['zf']>; onClose: () => void; onPick: (t: ZfTerm) => void }) {
  const dismiss = useRef<(() => void) | null>(null)
  const options = useMemo(() => zfTermOptions(zf), [zf])
  const [sel, setSel] = useState<ZfTerm>(() => options.find((t) => t.xnm === zf.sel.xnm && t.xqm === zf.sel.xqm) ?? options[0] ?? zf.sel)
  return (
    <Sheet
      onClose={onClose}
      dismissRef={dismiss}
      className="px-5 pb-1"
      header={<SheetHead title="导入哪个学期？" trail={<SheetClose onClick={() => dismiss.current?.()} />} />}
      footer={
        <div className="px-5 pt-2">
          <PrimaryButton onClick={() => { onPick(sel); dismiss.current?.() }}>继续</PrimaryButton>
        </div>
      }
    >
      <div className="space-y-2 pt-1">
        {options.map((t) => {
          const on = t.xnm === sel.xnm && t.xqm === sel.xqm
          return (
            <button
              key={`${t.xnm}-${t.xqm}`}
              onClick={() => { haptic('selection'); setSel(t) }}
              className="flex w-full items-center rounded-[12px] px-3.5 py-3 text-left"
              style={{ background: on ? 'var(--c-accent-soft)' : 'var(--c-row-muted)', boxShadow: on ? 'inset 0 0 0 1.5px var(--c-accent)' : undefined }}
            >
              <span className="mr-3 flex h-[17px] w-[17px] flex-none items-center justify-center rounded-full border-[1.8px]" style={{ borderColor: on ? 'var(--c-accent)' : 'var(--c-radio-border)', background: on ? 'var(--c-accent)' : 'transparent' }}>
                {on && <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.6"><path d="m6 12.5 4 4 8-9" /></svg>}
              </span>
              <span className={`text-[13.5px] font-bold text-(--c-ink) ${on ? '' : 'opacity-55'}`}>{termLabel(t)}</span>
            </button>
          )
        })}
      </div>
    </Sheet>
  )
}

/* ---------------- 内置浏览器 ---------------- */

/** 系统返回键：先让页面自己后退，退不了再离开 */
export const eduBack: { current: (() => Promise<void>) | null } = { current: null }

type Ready =
  | { kind: 'none' }
  | { kind: 'table' }
  | { kind: 'zf'; zf: NonNullable<ProbeResult['zf']>; count: number | null }

const HTML_CLASS = 'tt-edu'

/** 强智逐周抓取的上限：一个学期最多这么多周 */
const MAX_WEEKS = 25

/*
 * 地址栏里的加载进度：一层淡色填充从左往右铺满胶囊（Safari 的做法）。
 * 不直接跟真实进度跳：只往前走，很快走到上报的位置，等网络时继续慢慢蠕动到 9 成，
 * 加载完成直接拉满再淡出，不倒退不闪。
 */
function LoadFill({ loading, progress }: { loading: boolean; progress: number }) {
  const x = useMotionValue(0)
  const op = useMotionValue(0)
  const width = useTransform(x, (v) => `${v * 100}%`)
  const started = useRef(false)
  useEffect(() => {
    if (loading) {
      started.current = true
      if (x.get() >= 1) x.set(0)
      const target = Math.max(x.get(), 0.12 + (progress / 100) * 0.78)
      const fade = animate(op, 1, { duration: 0.15 })
      const step = animate(x, target, { type: 'tween', ease: [0.25, 1, 0.5, 1], duration: 0.35 })
      let creep: ReturnType<typeof animate> | null = null
      void step.then(() => {
        creep = animate(x, 0.9, { type: 'tween', ease: 'linear', duration: 14 })
      })
      return () => {
        fade.stop()
        step.stop()
        creep?.stop()
      }
    }
    if (!started.current) return
    let done = false
    const fill = animate(x, 1, { type: 'tween', ease: [0.25, 1, 0.5, 1], duration: 0.2 })
    let fade: ReturnType<typeof animate> | null = null
    void fill.then(() => {
      if (done) return
      fade = animate(op, 0, { duration: 0.25 })
      void fade.then(() => {
        if (!done) x.set(0)
      })
    })
    return () => {
      done = true
      fill.stop()
      fade?.stop()
    }
  }, [loading, progress, x, op])
  return <motion.div aria-hidden style={{ width, opacity: op, background: 'color-mix(in oklab, var(--c-accent) 14%, transparent)' }} className="pointer-events-none absolute inset-y-0 left-0" />
}

export function EduBrowserPage({ school, active, onBack, onImport, onFail }: {
  school: School
  /** 预览页盖在上方时为 false：应用恢复不透明、触摸不再透给学校页面，会话保留以便退回 */
  active: boolean
  onBack: () => void
  /** src：保持登录自动更新时的抓取来源 */
  onImport: (out: RuleOutput, src: EduSyncSource) => void
  onFail: (info: EduFailInfo) => void
}) {
  const native = nativeEdu()
  const [nav, setNav] = useState<EduNav>({ url: school.url, title: '', loading: native, progress: 0, canGoBack: false, painted: false })
  const [ready, setReady] = useState<Ready>({ kind: 'none' })
  const [opened, setOpened] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sheet, setSheet] = useState(false)
  /** 离场时学校页面的定格图；'' 表示已离场但没拿到图 */
  const [shot, setShot] = useState<string | null>(null)
  const hole = useRef<HTMLDivElement>(null)
  const pill = useRef<HTMLButtonElement>(null)
  const left = useRef(false)
  const present = useIsPresent()

  const sys = detectSystem(nav.url, school.system)
  const onPage = !nav.loading && !nav.error && isTimetablePage(sys, nav.url, nav.title)
  /* 页面加载完成后胶囊常驻。识别不出课表页时也要能点：点了会进「没有识别到课表」页，
     那里有「让 AI 转换」兜底，不会像以前那样卡死（强智 frameset 就是识别不出的情况）。 */
  const can = !nav.error && !nav.loading
  const showPill = !nav.loading

  /*
   * 原生页面在推入动画期间就开始加载（此时应用仍不透明，看不到它）；
   * 动画结束后再把应用切透明，洞里的幕布等页面画出首帧才淡去。原生会话在页面卸载（退场动画结束）时才关；
   * 开了保持登录的学校保留会话，否则打开和关闭都清。
   */
  useEffect(() => {
    const off = edu.onNav(setNav)
    setEduBrowserOpen(true)
    void edu.open(school.url, keepEduSession(school.url))
    const t = window.setTimeout(() => {
      if (left.current) return
      document.documentElement.classList.add(HTML_CLASS)
      setOpened(true)
    }, SLIDE.duration * 1000 + 40)
    return () => {
      window.clearTimeout(t)
      off()
      document.documentElement.classList.remove(HTML_CLASS)
      setEduBrowserOpen(false)
      void edu.close(keepEduSession(school.url))
    }
  }, [school.url])

  /* 被上层直接出栈（导入完成回课表、深链接）：退场一开始就恢复不透明 */
  useEffect(() => {
    if (present || left.current) return
    left.current = true
    document.documentElement.classList.remove(HTML_CLASS)
  }, [present])

  /* 定格图上屏的同一帧恢复不透明，洞里由图接替真页面，随后的退场动画看不出接缝 */
  useLayoutEffect(() => {
    if (shot !== null) document.documentElement.classList.remove(HTML_CLASS)
  }, [shot])

  /* 透明洞与悬浮胶囊的矩形交给原生：洞里触摸给学校页面，胶囊留给自己；抽屉打开、预览页盖住、离场中整页不透传 */
  const departed = shot !== null
  const sendFrame = useCallback(() => {
    const h = hole.current
    const p = pill.current
    if (!h) return
    const a = h.getBoundingClientRect()
    const b = p?.getBoundingClientRect()
    void edu.frame({
      top: a.top,
      bottom: Math.max(0, window.innerHeight - a.bottom),
      keep: b ? [{ x: b.left, y: b.top, w: b.width, h: b.height }] : [],
      interactive: opened && !sheet && active && !departed,
    })
  }, [opened, sheet, active, departed])

  useEffect(() => {
    sendFrame()
    if (typeof ResizeObserver === 'undefined') return
    const h = hole.current
    const p = pill.current
    if (!h) return
    const ro = new ResizeObserver(() => sendFrame())
    ro.observe(h)
    if (p) ro.observe(p)
    return () => ro.disconnect()
  }, [sendFrame, showPill])

  /* 胶囊出现后补发几次几何：字体/安全区晚到位时首帧测量会偏，原生手里的 keep 矩形就过期了 */
  useEffect(() => {
    if (!showPill) return
    const ts = [80, 240, 700, 1600].map((d) => window.setTimeout(() => sendFrame(), d))
    return () => ts.forEach((t) => window.clearTimeout(t))
  }, [showPill, sendFrame])

  /* 兜底：只要浏览器页在前台，就确保 <html> 带 tt-edu（应用透明 + 隐藏旧页面）。
     原来的 setTimeout 逻辑一旦被 left.current 提前拦截，类就不会加上，旧页面就会透出来。 */
  useEffect(() => {
    if (!native) return
    const el = document.documentElement
    const on = opened && !departed
    if (on) el.classList.add(HTML_CLASS)
    else el.classList.remove(HTML_CLASS)
    return () => { el.classList.remove(HTML_CLASS) }
  }, [native, opened, departed])

  /* 首次加载完成后用一条 toast 提示去向；已经探到课表表格就不再提示（否则会误导） */
  const hinted = useRef(false)
  useEffect(() => {
    if (hinted.current || !opened || nav.loading || nav.error) return
    if (onPage || ready.kind !== 'none') {
      hinted.current = true
      return
    }
    const t = window.setTimeout(() => {
      if (hinted.current) return
      hinted.current = true
      nativeToast('登录后打开课表页')
    }, 1200)
    return () => window.clearTimeout(t)
  }, [opened, nav.loading, nav.error, onPage, ready])

  /*
   * 探测页面结构：顶层或同源 iframe 里找到课表表格，胶囊才显示「导入课表」。
   * 强智等系统的主页面是 frameset（左侧菜单一帧、右侧内容一帧），课表在内容帧里，
   * 点左侧菜单时**顶层地址不变**、不触发导航事件，所以不能只在导航时探一次；
   * 浏览器页在前台时每 1.5s 重探，保证「课表出现 → 胶囊可用」不会漏。
   * 结果不变时返回原对象，避免无谓的重渲染。
   */
  useEffect(() => {
    if (!native || !opened || departed || !active) return
    let alive = true
    const tick = async () => {
      try {
        const p = await edu.probe()
        if (!alive) return
        if (p.zf && sys === 'zhengfang_new') {
          const zf = p.zf
          setReady((prev) =>
            prev.kind === 'zf' && prev.zf.sel.xnm === zf.sel.xnm && prev.zf.sel.xqm === zf.sel.xqm
              ? prev
              : { kind: 'zf', zf, count: null },
          )
        } else {
          const kind = p.table ? 'table' : 'none'
          setReady((prev) => (prev.kind === kind ? prev : { kind }))
        }
      } catch {
        /* 页面还没准备好或读不到：下一轮再试 */
      }
    }
    void tick()
    const timer = window.setInterval(() => void tick(), 1500)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [native, opened, departed, active, sys])

  /* 正方：探到学期下拉后取一次当前学期的课程数，显示在胶囊上 */
  useEffect(() => {
    if (ready.kind !== 'zf' || ready.count !== null) return
    let alive = true
    void (async () => {
      try {
        const list = await edu.zfFetch(ready.zf.sel.xnm, ready.zf.sel.xqm)
        if (!alive) return
        const n = parseZfKbList(list).courses.length
        setReady((prev) => (prev.kind === 'zf' && prev.count === null ? { ...prev, count: n } : prev))
      } catch {
        /* 取不到课程数就不显示数字 */
      }
    })()
    return () => {
      alive = false
    }
  }, [ready])

  /* 离场：先把学校页面定格贴进洞里，再交给调用方出栈；图解码好了才上屏，避免露一帧底色 */
  const leave = useCallback(async () => {
    if (left.current) return
    left.current = true
    let src = opened ? await edu.snapshot() : null
    if (src) {
      try {
        const img = new Image()
        img.src = src
        await img.decode()
      } catch {
        src = null
      }
    }
    setShot(src ?? '')
  }, [opened])
  const goBack = useCallback(async () => {
    await leave()
    onBack()
  }, [leave, onBack])

  useEffect(() => {
    eduBack.current = async () => {
      const { went } = await edu.back()
      if (!went) await goBack()
    }
    return () => {
      eduBack.current = null
    }
  }, [goBack])

  const fail = async () => {
    let text = ''
    try {
      text = await edu.pageText()
    } catch {
      /* 页面读不到正文：AI 转换项不显示 */
    }
    await leave()
    onFail({ url: nav.url, system: sys, text })
  }

  /* 预览页自带底色盖在上方，学校页面继续留在下面：预览页退回时从它上面滑开 */
  const finish = async (out: RuleOutput, term?: ZfTerm) => {
    if (out.courses.length === 0) return fail()
    haptic('success')
    setSheet(false)
    onImport(out, { school, pageUrl: nav.url, term })
  }

  const importGeneric = async () => {
    setBusy(true)
    try {
      let out: RuleOutput | null = null
      /* 强智：走经典课表页（一次给全学期）。见 importQiangzhi。 */
      if (sys === 'qiangzhi') out = await importQiangzhi()
      if (!out || out.courses.length === 0) out = parseHtml(await edu.pageHtml(), { mode: 'grid' })
      await finish(out)
    } catch {
      await fail()
    } finally {
      setBusy(false)
    }
  }

  /**
   * 强智专用导入：新版「个人中心」的课表控件只有当前一周，必须换数据源。
   * 1) 用当前会话抓经典课表页（通常一次就是全学期、每格带周次）；
   * 2) 若该页也没给出周次，就用页面自己的「周次」下拉逐周抓，按
   *    「哪几周出现过这门课」反推周次；
   * 3) 逐周结果若每周都一样（说明周次参数没生效），不采用，退回经典页那次解析。
   */
  const importQiangzhi = async (): Promise<RuleOutput | null> => {
    let page: QzPage | null = null
    try {
      page = parseQzPage(await edu.classicKb())
    } catch {
      return null
    }
    if (!page) return null
    const base = parseHtml(page.html, { mode: 'grid' })
    if (!page.param || page.values.length < 2) return base.courses.length > 0 ? base : null

    const parts: { value: string; out: RuleOutput }[] = []
    for (const v of page.values.slice(0, MAX_WEEKS)) {
      try {
        const html = await edu.qzWeek(page.url, page.param, v)
        if (!html) continue
        const o = parseHtml(html, { mode: 'grid' })
        if (o.courses.length > 0) parts.push({ value: v, out: o })
      } catch {
        /* 这一周没抓到：跳过，不影响其他周 */
      }
    }
    if (!weeksVary(parts)) return base.courses.length > 0 ? base : null
    return betterQz(base, mergeQzWeeks(parts))
  }

  const importZf = async (t: ZfTerm) => {
    setBusy(true)
    try {
      const list = await edu.zfFetch(t.xnm, t.xqm)
      await finish({ ...parseZfKbList(list), semester: { name: termLabel(t) } }, t)
    } catch {
      await fail()
    } finally {
      setBusy(false)
    }
  }

  const onImportTap = () => {
    if (busy) return
    if (ready.kind === 'zf') setSheet(true)
    else void importGeneric()
  }

  /* 诊断用：把课表表格原文 / 正文 / 经典课表页探测结果复制到剪贴板（解析不理想时发回来定位） */
  const copyRaw = async () => {
    try {
      const [html, text] = await Promise.all([edu.pageHtml(), edu.pageText()])
      const grid = timetableGrid(html)
      const body = grid.map((row) => row.map((c) => c.replace(/\n/g, ' ⏎ ')).join(' | ')).join('\n')
      let classic = ''
      try {
        classic = await edu.classicProbe()
      } catch {
        classic = 'ERR'
      }
      const payload = [
        `URL: ${scrubUrl(nav.url)}`,
        `TITLE: ${nav.title}`,
        '--- 表格 ---',
        body,
        '--- 正文 ---',
        text.replace(/\s+/g, ' ').slice(0, 1200),
        '--- 经典课表页 ---',
        classic,
      ].join('\n')
      await copyText(payload)
      nativeToast('已复制，发给我即可')
    } catch {
      nativeToast('复制失败')
    }
  }

  const label = nav.error === 'ssl'
    ? '证书错误，无法打开'
    : nav.error
      ? '页面打不开'
      : ready.kind === 'zf' && ready.count !== null
        ? `导入 ${ready.count} 门课`
        : ready.kind === 'none'
          ? '读取本页课程'
          : '导入课表'
  const secure = /^https:/i.test(nav.url)
  /* 洞上的幕布：应用底色，等学校页面画出首帧才淡去，不露白块 */
  const veil = native && !(opened && (nav.painted || !!nav.error))

  return (
    <Page keep>
      <div className="relative flex flex-1 flex-col overflow-hidden">
        {/* 顶栏自己铺底色：下面的学校页面多为白底，胶囊不能直接压在上面 */}
        <div className="flex items-center gap-3 bg-(--c-bg) px-5 pt-[max(52px,calc(env(safe-area-inset-top)+22px))] pb-4">
          <BackButton onClick={() => void goBack()} />
          <div className="relative flex h-9 min-w-0 flex-1 items-center overflow-hidden rounded-full bg-(--c-surface) px-4">
            <LoadFill loading={nav.loading} progress={nav.progress} />
            {secure && (
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" style={{ stroke: 'var(--c-ink4)' }} strokeWidth="2.4" className="relative mr-2 flex-none"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
            )}
            <span className="relative min-w-0 flex-1 truncate text-[12.5px] font-semibold text-(--c-ink2)">{hostOf(nav.url)}</span>
          </div>
          {/* 加载中是“停止”，加载完是“刷新” */}
          <button
            onClick={() => void copyRaw()}
            aria-label="复制表格原文"
            className="flex h-9 flex-none items-center justify-center rounded-full bg-(--c-surface) px-2.5 text-[12px] font-bold text-(--c-ink3) transition-transform duration-150 active:scale-[.92]"
          >
            复制
          </button>
          <button
            onClick={() => void (nav.loading ? edu.stop() : edu.reload())}
            aria-label={nav.loading ? '停止' : '刷新'}
            className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-(--c-surface) transition-transform duration-150 active:scale-[.92]"
          >
            {nav.loading ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" style={{ stroke: 'var(--c-ink)' }} strokeWidth="2.4" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" style={{ stroke: 'var(--c-ink)' }} strokeWidth="2.4" strokeLinecap="round"><path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5" /></svg>
            )}
          </button>
        </div>

        {/* 透明洞：原生 WebView 在下面显示学校页面；离场时换成它的定格图 */}
        <div ref={hole} className="relative flex flex-1 items-center justify-center">
          {!native && (
            <div className="rounded-[14px] bg-(--c-surface) px-4 py-2.5 text-[12.5px] font-medium text-(--c-ink4)">内置浏览器仅在应用内可用</div>
          )}
          <motion.div aria-hidden initial={false} animate={{ opacity: veil ? 1 : 0 }} transition={FADE} className="pointer-events-none absolute inset-0 bg-(--c-bg)" />
          {shot && <img src={shot} alt="" className="pointer-events-none absolute inset-0 h-full w-full" />}
        </div>

        {showPill && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[max(36px,calc(env(safe-area-inset-bottom)+20px))] z-[9] flex justify-center">
          <button
            ref={pill}
            onClick={onImportTap}
            disabled={!can || busy}
            className={`pointer-events-auto flex h-[36px] items-center gap-1.5 rounded-full px-4 text-[13px] font-bold transition-transform duration-150 active:scale-[.97] ${can ? 'text-(--c-accent)' : 'text-(--c-ink3)'}`}
            style={dockStyle}
          >
            {busy && <Loader size={13} />}
            {label}
          </button>
        </div>
        )}

        {sheet && ready.kind === 'zf' && (
          <EduTermSheet zf={ready.zf} onClose={() => setSheet(false)} onPick={(t) => void importZf(t)} />
        )}
      </div>
    </Page>
  )
}

/* ---------------- 预览缩略图 ---------------- */

const GRID_H = 152

/** 一周课表缩略图：按节次比例放色块，只看分布不看字 */
export function PreviewGrid({ courses, periods }: { courses: NormalizedCourse[]; periods: number }) {
  const days = courses.some((c) => c.rules.some((r) => r.weekday === 7)) ? 7 : courses.some((c) => c.rules.some((r) => r.weekday === 6)) ? 6 : 5
  const n = Math.max(1, periods)
  const cols = Array.from({ length: days }, (_, i) => i + 1)
  const marks = [0.25, 0.5, 0.75].map((f) => Math.round(GRID_H * f))
  return (
    <div className="rounded-[16px] bg-(--c-surface) px-3 pt-2.5 pb-3">
      <div className="flex gap-[4px]">
        {cols.map((d) => <div key={d} className="flex-1 text-center text-[9.5px] font-semibold text-(--c-ink4)">{'一二三四五六日'[d - 1]}</div>)}
      </div>
      <div className="relative mt-1.5 flex gap-[4px]" style={{ height: GRID_H }}>
        {marks.map((t) => <div key={t} className="absolute inset-x-0 h-px bg-(--c-line2)" style={{ top: t }} />)}
        {cols.map((d) => (
          <div key={d} className="relative flex-1">
            {courses.flatMap((c) =>
              c.rules.filter((r) => r.weekday === d).map((r, i) => (
                <div
                  key={`${c.course.identityKey}-${i}`}
                  className="absolute inset-x-0 overflow-hidden rounded-[5px] px-1 py-[3px] text-[7.5px] leading-[1.25] font-bold"
                  style={{
                    top: ((r.startPeriod - 1) / n) * GRID_H,
                    height: Math.max(6, ((r.endPeriod - r.startPeriod + 1) / n) * GRID_H - 1),
                    background: tint(c.course.color, 14),
                    color: `color-mix(in srgb, ${c.course.color} 88%, var(--c-ink-mix))`,
                  }}
                >
                  {c.course.name}
                </div>
              )),
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/* ---------------- 未识别 ---------------- */

async function appVersion(): Promise<string> {
  try {
    return (await CapApp.getInfo()).version
  } catch {
    return ''
  }
}

async function latestRelease(): Promise<{ tag: string; url: string } | null> {
  try {
    const res = await fetch(LATEST_RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } })
    if (!res.ok) return null
    const j: unknown = await res.json()
    if (typeof j !== 'object' || j === null) return null
    const o = j as Record<string, unknown>
    if (typeof o.tag_name !== 'string') return null
    return { tag: o.tag_name, url: typeof o.html_url === 'string' ? o.html_url : RELEASES_URL }
  } catch {
    return null
  }
}

export function EduFailPage({ info, onBack, onAi }: { info: EduFailInfo; onBack: () => void; onAi: (text: string) => void }) {
  const [version, setVersion] = useState('')
  const [update, setUpdate] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void (async () => {
      const [v, latest] = await Promise.all([appVersion(), latestRelease()])
      if (!alive) return
      setVersion(v)
      if (latest && v && isNewer(latest.tag, v)) setUpdate(latest.url)
    })()
    return () => {
      alive = false
    }
  }, [])

  const text = info.text.trim()
  return (
    <Page>
      <div className="flex flex-1 flex-col overflow-hidden px-5">
        <div className="flex-1 overflow-y-auto pb-6 [scrollbar-width:none]">
          <TopBar title="没有识别到课表" onBack={onBack} />

          <div className="mt-6 rounded-[16px] bg-(--c-surface) px-4 py-3.5">
            <div className="text-[11.5px] font-semibold text-(--c-ink4)">页面</div>
            <div className="mt-1.5 truncate font-mono text-[12.5px] text-(--c-ink)">{scrubUrl(info.url).replace(/^https?:\/\//, '')}</div>
            {info.system && <div className="mt-1 text-[11.5px] font-medium text-(--c-ink4)">{SYSTEM_LABEL[info.system]}</div>}
          </div>

          <div className="mt-6 divide-y divide-(--c-surface2) overflow-hidden rounded-[16px] bg-(--c-surface)">
            {text && <Row title="让 AI 转换" desc="把页面文字连同 Prompt 交给 AI" onClick={() => onAi(text)} />}
            {update && <Row title="更新到最新版本" desc="新版本可能已支持这个页面" onClick={() => openExternal(update)} />}
            <Row title="反馈这个页面" desc="只提交页面地址、系统猜测和版本号" onClick={() => openExternal(issueUrl({ url: info.url, system: info.system, version }))} />
          </div>
        </div>

        <div className="flex-none pt-2 pb-[max(22px,env(safe-area-inset-bottom))]">
          <button onClick={onBack} className="w-full rounded-[18px] bg-(--c-surface) py-[15px] text-[15px] font-bold text-(--c-ink) transition-transform duration-150 active:scale-[.985]">返回</button>
        </div>
      </div>
    </Page>
  )
}
