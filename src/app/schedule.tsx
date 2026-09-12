import React, { useMemo, useRef, useState } from 'react'
import type { Semester } from '../domain/types'
import { fmtMinutes } from '../domain/dates'
import {
  DURATION_STEP, MAX_DURATION, MAX_PERIODS, MIN_DURATION, MIN_PERIODS,
  breakBefore, draftFromGrid, endOf, gridFromDraft, invalidPeriods,
  parseScheduleText, resetEnd, setCount, setDuration, setEnd, setStart, type ScheduleDraft,
} from '../domain/schedule'
import { store } from './store'
import { camera } from './camera'
import { ocrAvailable, ocrText } from './ocr'
import { nativeToast } from './widgets'
import { Page, PrimaryButton, Row, Sheet, SheetClose, SheetHead, Stepper, Switch, TimeWheels, TopBar } from './ui'

/* 作息时间：与原型 ScheduleScreen 逐屏一致 */

const gapText = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分` : ''}` : `${m} 分`)
const breakName = (start: number) => (start < 15 * 60 ? '午休' : start < 20 * 60 ? '晚饭' : '休息')

type Pick = { i: number; which: 'start' | 'end' }

/** 节次行：序号 26 | 开始胶囊 | 箭头 | 下课胶囊 | 时长，两个胶囊平分余宽 */
const COL_IDX = 'w-[26px] flex-none'
const COL_DUR = 'ml-3 w-[46px] flex-none text-right'

function ArrowIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" style={{ stroke: 'var(--c-ink4)' }} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mx-2 flex-none">
      <path d="M4 12h16M14 6l6 6-6 6" />
    </svg>
  )
}

export function SchedulePage({ sem, onBack }: { sem: Semester; onBack: () => void }) {
  const [d, setD] = useState<ScheduleDraft>(() => draftFromGrid(sem.timeGrid))
  const [pick, setPick] = useState<Pick | null>(null)
  const [importing, setImporting] = useState(false)
  const bad = useMemo(() => new Set(invalidPeriods(d)), [d])
  const n = d.starts.length
  const dirty = useMemo(() => JSON.stringify(gridFromDraft(d)) !== JSON.stringify(sem.timeGrid), [d, sem.timeGrid])

  return (
    <Page>
      <div className="flex-1 overflow-y-auto px-5 pb-[130px] [scrollbar-width:none]">
        <TopBar title="作息时间" onBack={onBack} />

        <div className="mt-6 divide-y divide-(--c-surface2) overflow-hidden rounded-[16px] bg-(--c-surface)">
          <Row title="从时间表导入" desc="粘贴学校「教学时间表」的文字，自动套用每节时间" onClick={() => setImporting(true)} />
        </div>

        <div className="mt-5 rounded-[18px] bg-(--c-surface) px-4">
          <div className="flex items-center py-3">
            <span className="flex-1 text-[14px] font-semibold text-(--c-ink)">总节数</span>
            <Stepper value={n} unit="节" min={MIN_PERIODS} max={MAX_PERIODS} onChange={(v) => setD(setCount(d, v))} />
          </div>
          <div className="flex items-center border-t border-(--c-line2) py-3">
            <span className="flex-1 text-[14px] font-semibold text-(--c-ink)">标准时长</span>
            <Stepper value={d.duration} unit="分" min={MIN_DURATION} max={MAX_DURATION} step={DURATION_STEP} onChange={(v) => setD(setDuration(d, v))} />
          </div>
        </div>

        <div className="mt-5 flex items-baseline px-0.5">
          <span className="flex-1 text-[12px] font-bold tracking-[-.01em] text-(--c-ink5)">节次</span>
        </div>
        <div className="mt-2 rounded-[18px] bg-(--c-surface) px-4">
          <div className="flex items-center pt-3 pb-1 text-[11px] font-semibold text-(--c-ink5)">
            <span className={COL_IDX} />
            <span className="flex-1 text-center">开始</span>
            <span className="mx-2 w-[16px] flex-none" />
            <span className="flex-1 text-center">下课</span>
            <span className={COL_DUR}>时长</span>
          </div>
          {d.starts.map((s, i) => {
            const e = endOf(d, i)
            const custom = d.ends[i] != null
            const gap = breakBefore(d, i)
            const big = gap >= 60
            const wrong = bad.has(i)
            return (
              <React.Fragment key={i}>
                {i > 0 && (
                  <div className={`flex items-center ${big ? 'h-[30px]' : 'h-[18px]'}`}>
                    <span className={COL_IDX} />
                    <span className={`flex-1 border-t border-dashed ${big ? 'border-(--c-line)' : 'border-(--c-line2)'}`} />
                    <span className={`px-2 text-[11px] font-semibold tabular-nums ${gap < 0 ? 'text-(--c-danger)' : big ? 'text-(--c-ink4)' : 'text-(--c-ink5)'}`}>
                      {gap < 0 ? `重叠 ${gapText(-gap)}` : `${big ? `${breakName(s)} ` : ''}${gapText(gap)}`}
                    </span>
                    <span className={`flex-1 border-t border-dashed ${big ? 'border-(--c-line)' : 'border-(--c-line2)'}`} />
                  </div>
                )}
                <div className="flex items-center py-1.5">
                  <span className={`${COL_IDX} text-[12.5px] font-bold tabular-nums text-(--c-ink4)`}>{i + 1}</span>
                  <button
                    onClick={() => setPick({ i, which: 'start' })}
                    className={`flex-1 rounded-[10px] bg-(--c-surface2) py-1.5 text-center text-[15px] font-bold tabular-nums transition-transform duration-150 active:scale-[.96] ${wrong ? 'text-(--c-danger)' : 'text-(--c-ink)'}`}
                  >
                    {fmtMinutes(s)}
                  </button>
                  <ArrowIcon />
                  <button
                    onClick={() => setPick({ i, which: 'end' })}
                    className={`flex-1 rounded-[10px] py-1.5 text-center text-[15px] tabular-nums transition-transform duration-150 active:scale-[.96] ${custom ? 'font-bold text-(--c-ink)' : 'font-medium text-(--c-ink4)'}`}
                    style={custom ? { boxShadow: 'inset 0 0 0 1.5px var(--c-accent)' } : undefined}
                  >
                    {fmtMinutes(e)}
                  </button>
                  <span className={`${COL_DUR} text-[12px] font-semibold tabular-nums ${custom ? 'text-(--c-accent)' : 'text-(--c-ink5)'}`}>{e - s} 分</span>
                </div>
              </React.Fragment>
            )
          })}
          <div className="h-2" />
        </div>
      </div>

      <div className="flex-none px-5 pt-2 pb-[max(22px,env(safe-area-inset-bottom))]">
        <PrimaryButton
          disabled={!dirty || bad.size > 0}
          onClick={() => {
            store.setSemester({ ...sem, timeGrid: gridFromDraft(d) })
            onBack()
          }}
        >保存</PrimaryButton>
      </div>

      {pick && (
        <ScheduleTimeSheet
          draft={d}
          pick={pick}
          onApply={(next) => setD(next)}
          onClose={() => setPick(null)}
        />
      )}

      {importing && (
        <ScheduleImportSheet
          onApply={(next) => {
            setD(next)
            nativeToast(`已套用 ${next.starts.length} 节时间，记得点保存`)
          }}
          onClose={() => setImporting(false)}
        />
      )}
    </Page>
  )
}

/**
 * 粘贴学校「教学时间表」的文字，解析出每节的上课时间直接套用。
 * 认「第1节 08:30-9:15」「第 2 节 9:25—10:10」「第一节 8:30-9:15」；
 * 「预备」「上午/下午/晚上」等无关行忽略。
 */
function ScheduleImportSheet({ onApply, onClose }: { onApply: (d: ScheduleDraft) => void; onClose: () => void }) {
  const dismiss = useRef<(() => void) | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const parsed = useMemo(() => parseScheduleText(text), [text])
  const draft = useMemo(() => (parsed.slots.length > 0 ? draftFromGrid(parsed.slots) : null), [parsed])
  const empty = text.trim() !== '' && parsed.slots.length === 0

  /** 选一张时间表图片 → 原生识别 → 文字回填到下面的输入框（走同一套解析与预览） */
  const pickImage = async () => {
    if (busy) return
    setBusy(true)
    try {
      const picked = await camera.pick()
      const uri = picked[0]?.uri
      if (!uri) return
      const recognized = await ocrText(uri)
      if (!recognized) {
        nativeToast(ocrAvailable() ? '没识别出文字，换张更清晰的图试试' : '图片识别仅在 iOS 应用内可用')
        return
      }
      setText((prev) => (prev.trim() ? `${prev.trim()}\n` : '') + recognized)
    } catch {
      nativeToast('识别失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      onClose={onClose}
      dismissRef={dismiss}
      className="px-5 pb-1"
      header={<SheetHead title="导入上课时间" sub="上传时间表图片自动识别，或直接粘贴文字" trail={<SheetClose onClick={() => dismiss.current?.()} />} />}
      footer={
        <div className="px-5 pt-2">
          <PrimaryButton
            disabled={!draft}
            onClick={() => {
              if (!draft) return
              onApply(draft)
              dismiss.current?.()
            }}
          >
            {parsed.slots.length > 0 ? `套用 ${parsed.slots.length} 节时间` : '套用'}
          </PrimaryButton>
        </div>
      }
    >
      <button
        onClick={() => void pickImage()}
        disabled={busy}
        className={`flex w-full items-center justify-center rounded-[14px] py-3 text-[14px] font-bold transition-transform duration-150 active:scale-[.98] ${busy ? 'bg-(--c-row-muted) text-(--c-ink4)' : 'bg-(--c-accent-soft) text-(--c-accent)'}`}
      >
        {busy ? '识别中…' : '选择时间表图片识别'}
      </button>
      <div className="mt-3 mb-1.5 text-[12px] font-semibold text-(--c-ink4)">或粘贴文字</div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={5}
        placeholder={'第1节 08:30-9:15\n第2节 9:25-10:10\n…'}
        className="w-full resize-none rounded-[14px] bg-(--c-row-muted) px-3.5 py-3 text-[13.5px] font-medium text-(--c-ink) outline-none placeholder:text-(--c-ink5)"
      />
      {parsed.slots.length > 0 && (
        <div className="mt-3 max-h-[240px] space-y-1.5 overflow-y-auto [scrollbar-width:none]">
          {parsed.slots.map((s) => (
            <div key={s.index} className="flex items-center rounded-[12px] bg-(--c-row-muted) px-3.5 py-2">
              <span className="w-14 flex-none text-[12.5px] font-bold text-(--c-ink4)">第 {s.index} 节</span>
              <span className="flex-1 text-[13.5px] font-semibold tabular-nums text-(--c-ink)">{fmtMinutes(s.start)} – {fmtMinutes(s.end)}</span>
            </div>
          ))}
        </div>
      )}
      {empty && (
        <div className="mt-3 text-[12.5px] font-medium text-(--c-danger)">没认出节次时间，请确认内容里有「第1节 08:30-9:15」这样的行</div>
      )}
    </Sheet>
  )
}

/** 改某节开始 / 下课：时:分滚轮；改开始时可选「后续节次同步平移」；改过的下课可恢复标准时长 */
function ScheduleTimeSheet({ draft, pick, onApply, onClose }: { draft: ScheduleDraft; pick: Pick; onApply: (d: ScheduleDraft) => void; onClose: () => void }) {
  const dismiss = useRef<(() => void) | null>(null)
  const { i, which } = pick
  const [m, setM] = useState(which === 'start' ? draft.starts[i] : endOf(draft, i))
  const [shift, setShift] = useState(true)
  const isStart = which === 'start'
  const preview = isStart ? setStart(draft, i, m, shift) : setEnd(draft, i, m)
  const last = draft.starts.length - 1
  const custom = draft.ends[i] != null
  const sub = isStart
    ? `${fmtMinutes(preview.starts[i])} – ${fmtMinutes(endOf(preview, i))}`
    : `${fmtMinutes(draft.starts[i])} – ${fmtMinutes(endOf(preview, i))}`
  return (
    <Sheet
      onClose={onClose}
      dismissRef={dismiss}
      className="px-5 pb-1"
      header={<SheetHead title={`第 ${i + 1} 节 ${isStart ? '开始' : '下课'}`} sub={sub} trail={<SheetClose onClick={() => dismiss.current?.()} />} />}
      footer={
        <div className="px-5 pt-2">
          <PrimaryButton onClick={() => { onApply(preview); dismiss.current?.() }}>确定</PrimaryButton>
        </div>
      }
    >
      <TimeWheels minutes={m} onChange={setM} step={5} className="py-3" />
      {isStart && i < last && (
        <div className="mt-1 flex items-center rounded-[14px] bg-(--c-row-muted) px-3.5 py-3">
          <span className="flex-1 text-[13.5px] font-semibold text-(--c-ink)">后续节次同步平移</span>
          <Switch on={shift} onChange={setShift} />
        </div>
      )}
      {!isStart && custom && (
        <div className="mt-1 flex items-center rounded-[14px] bg-(--c-row-muted) px-3.5 py-3">
          <span className="flex-1 text-[13.5px] font-semibold text-(--c-ink)">标准时长 {draft.duration} 分</span>
          <button onClick={() => { onApply(resetEnd(draft, i)); dismiss.current?.() }} className="text-[13px] font-bold text-(--c-accent) transition-opacity active:opacity-60">
            恢复
          </button>
        </div>
      )}
    </Sheet>
  )
}
