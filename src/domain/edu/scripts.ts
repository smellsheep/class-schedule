/**
 * 注入到学校页面里执行的脚本。每段都是一个 async 函数体，返回值经 TtBridge.post 回传。
 * 只在用户点「导入」（以及进入课表页后探测课程数）时执行；不读表单、不读 Cookie。
 */

export interface ProbeResult {
  url: string
  title: string
  /** 页面上有像课表的表格（表头带星期）；顶层或同源 iframe 里找到的都算 */
  table: boolean
  /** 找到课表表格的那个文档的地址（用于反馈/诊断） */
  kbUrl?: string
  /** 正方新版课表页的学年/学期下拉 */
  zf: { xnm: string[]; xqm: string[]; sel: { xnm: string; xqm: string } } | null
}

/**
 * 同源 iframe 递归查找（注入脚本用，必须自包含）。
 * 强智等系统的主页面是 frameset：左侧菜单一帧、右侧内容一帧，课表在内容帧里，
 * 而且点菜单时**顶层地址不变**（不触发导航事件）。所以探测/读取都不能只看顶层文档。
 * 跨域帧访问会抛异常，一律 try/catch 跳过；深度上限 3 层。
 */
const FRAME_FIND = `
function __kbDoc(doc) {
  try {
    var ts = doc.getElementsByTagName('table');
    for (var i = 0; i < ts.length; i++) {
      if (/星期|周一|Monday|Mon\\b/i.test(ts[i].innerText || ts[i].textContent || '')) return true;
    }
  } catch (e) {}
  return false;
}
function __findWin(win, depth) {
  if (depth > 3) return null;
  var d = null;
  try { d = win.document; } catch (e) { return null; }
  if (__kbDoc(d)) return win;
  var fs = null;
  try { fs = win.frames; } catch (e) { return null; }
  if (!fs) return null;
  for (var i = 0; i < fs.length; i++) {
    var r = null;
    try { r = __findWin(fs[i], depth + 1); } catch (e) {}
    if (r) return r;
  }
  return null;
}
`

export const PROBE_JS = `
var r = { url: location.href, title: document.title, table: false, kbUrl: '', zf: null };
${FRAME_FIND}
var win = __findWin(window, 0);
if (win) {
  r.table = true;
  try { r.kbUrl = win.location.href; } catch (e) {}
}
function __zfOf(doc) {
  try {
    var xn = doc.getElementById('xnm'), xq = doc.getElementById('xqm');
    if (xn && xq && xn.tagName === 'SELECT' && xq.tagName === 'SELECT') {
      var opt = function (sel) {
        return Array.prototype.map.call(sel.options, function (o) { return String(o.value || '').trim(); })
          .filter(function (v) { return v !== ''; });
      };
      return { xnm: opt(xn), xqm: opt(xq), sel: { xnm: String(xn.value || ''), xqm: String(xq.value || '') } };
    }
  } catch (e) {}
  return null;
}
r.zf = __zfOf(document);
if (!r.zf && win) { try { r.zf = __zfOf(win.document); } catch (e) {} }
return r;
`

/** 正方新版：POST 个人课表接口，只回传排课字段 */
export function zfFetchJs(xnm: string, xqm: string): string {
  const body = `xnm=${encodeURIComponent(xnm)}&xqm=${encodeURIComponent(xqm)}`
  return `
var p = location.pathname, i = p.indexOf('/jwglxt/');
var base = i >= 0 ? p.slice(0, i) : '';
var res = await fetch(base + '/jwglxt/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N253508', {
  method: 'POST', credentials: 'include',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' },
  body: ${JSON.stringify(body)}
});
if (!res.ok) throw new Error('HTTP ' + res.status);
var j = await res.json();
var list = (j && j.kbList) || [];
return list.map(function (c) { return { kcmc: c.kcmc, xm: c.xm, cdmc: c.cdmc, xqj: c.xqj, jcs: c.jcs, zcd: c.zcd }; });
`
}

/** 课表所在文档的 HTML，给通用表格解析（顶层没课表时自动落到同源 iframe 里那份） */
export const PAGE_HTML_JS = `
${FRAME_FIND}
var win = __findWin(window, 0) || window;
return win.document.documentElement.outerHTML;
`

/** 课表所在文档的可见文字，给「让 AI 转换」 */
export const PAGE_TEXT_JS = `
${FRAME_FIND}
var win = __findWin(window, 0) || window;
return (win.document.body && win.document.body.innerText) || '';
`

/**
 * 强智「教学时间表」逐周读取。
 *
 * 为什么要逐周：页面默认只渲染**当前选中的那一周**，而且不同版本格子里写的东西
 * 不一样（有的是「第2-16周」，有的干脆不带周次）。所以直接**按页面自己的周次下拉
 * 一周围一周围地走一遍**，用「哪几周出现过这门课」反推每门课的真实周次 ——
 * 不依赖格子里的文字格式，结果一定准。
 *
 * 返回 JSON：[{ n: 周次数字, rows: [[该行各单元格文本, ...], ...] }]
 * 页面里找不到周次控件就返回空串，调用方退回「解析当前页」。
 */
export const QZ_WEEKS_JS = `
${FRAME_FIND}

/* 周次下拉：选项文本像「第X周」的 >= 2 个的那个 select */
function __weekSelect(doc) {
  var sels = doc.getElementsByTagName('select');
  for (var i = 0; i < sels.length; i++) {
    var opts = sels[i].options || [];
    var n = 0;
    for (var j = 0; j < opts.length; j++) {
      if (/^第?[0-9一二三四五六七八九十]+周$/.test(String(opts[j].text || '').replace(/\\s/g, ''))) n++;
    }
    if (n >= 2) return sels[i];
  }
  return null;
}

/* 选某一项：优先点 layui 渲染出来的 dd，其次改原生 select 并派发 change */
function __pick(sel, value) {
  try {
    var box = sel.closest ? sel.closest('.layui-form-select') : null;
    if (box) {
      var dds = box.getElementsByTagName('dd');
      for (var i = 0; i < dds.length; i++) {
        if (String(dds[i].getAttribute('lay-value')) === String(value)) { dds[i].click(); return true; }
      }
    }
  } catch (e) {}
  try {
    sel.value = value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  } catch (e) {}
  return false;
}

/*
 * 取含「星期」的那张表（最内层）每行的单元格文本。
 * 直接用 DOM 而不是整页正则：快得多，而且 innerText 天然把 <br> / 块级元素当换行，
 * 正好对上「课程名 / 教师: xxx / (01-02小节)第2-16周(全周)」这种多行单元格。
 */
function __rowsOf(win) {
  var tables = win.document.getElementsByTagName('table');
  var pick = null;
  for (var i = 0; i < tables.length; i++) {
    var t = tables[i];
    if (!/星期/.test(t.innerText || t.textContent || '')) continue;
    var subs = t.getElementsByTagName('table');
    var hasInner = false;
    for (var j = 0; j < subs.length; j++) {
      if (/星期/.test(subs[j].innerText || subs[j].textContent || '')) { hasInner = true; break; }
    }
    if (!hasInner) { pick = t; break; }
  }
  if (!pick) return null;
  var out = [];
  var trs = pick.getElementsByTagName('tr');
  for (var r = 0; r < trs.length; r++) {
    var cells = [];
    var kids = trs[r].children;
    for (var c = 0; c < kids.length; c++) {
      var tag = String(kids[c].tagName || '').toLowerCase();
      if (tag !== 'td' && tag !== 'th') continue;
      var txt = kids[c].innerText || kids[c].textContent || '';
      /* 强智常把教室/教师塞在 title 属性里（悬停提示），一并收集成额外行 */
      try {
        var titled = kids[c].querySelectorAll('[title]');
        for (var q = 0; q < titled.length; q++) {
          var tv = titled[q].getAttribute('title');
          if (tv && txt.indexOf(tv) < 0) txt += '\\n' + tv;
        }
        var own = kids[c].getAttribute ? kids[c].getAttribute('title') : '';
        if (own && txt.indexOf(own) < 0) txt += '\\n' + own;
      } catch (e) {}
      /* 隐藏元素（display:none / 未渲染）里的文字也收：有些版本把教室放在看不见的节点里 */
      try {
        var all = kids[c].getElementsByTagName('*');
        for (var z = 0; z < all.length; z++) {
          var el = all[z];
          var vis = el.getClientRects ? el.getClientRects().length : 1;
          if (vis > 0) continue;
          var ht = String(el.textContent || '').replace(/\\s+/g, ' ').trim();
          if (ht && ht.length <= 40 && txt.indexOf(ht) < 0) txt += '\\n' + ht;
        }
      } catch (e) {}
      cells.push(txt.split('\\n').map(function (x) { return x.trim(); }).filter(Boolean).join('\\n'));
    }
    out.push(cells);
  }
  return out;
}

/* 选项文本 → 周次数字：「第一周」/「第10周」/「1周」→ 1 / 10 / 1 */
function __weekNum(text) {
  var t = String(text || '').replace(/\\s/g, '').replace(/^第/, '').replace(/周$/, '');
  if (/^[0-9]+$/.test(t)) return parseInt(t, 10);
  var d = '一二三四五六七八九';
  if (t === '十') return 10;
  if (t.charAt(0) === '十') { var a = d.indexOf(t.charAt(1)); return a >= 0 ? 10 + a + 1 : 0; }
  var i = d.indexOf(t.charAt(0));
  if (i < 0) return 0;
  if (t.length === 1) return i + 1;
  if (t.charAt(1) === '十') {
    var b = t.length > 2 ? d.indexOf(t.charAt(2)) : -1;
    return (i + 1) * 10 + (b >= 0 ? b + 1 : 0);
  }
  return 0;
}

var win0 = __findWin(window, 0) || window;
var sel = __weekSelect(win0.document);
if (!sel) return '';

var opts = sel.options || [];
var targets = [];
for (var k = 0; k < opts.length; k++) {
  var t = String(opts[k].text || '').replace(/\\s/g, '');
  if (!/^第?[0-9一二三四五六七八九十]+周$/.test(t)) continue;
  var n = __weekNum(t);
  if (n >= 1) targets.push({ v: String(opts[k].value), n: n });
}
if (targets.length < 2) return '';

var weeks = [];
var last = '';
for (var w = 0; w < targets.length && w < 25; w++) {
  if (!__pick(sel, targets[w].v)) continue;
  /* 轮询到表格内容真的变了再读，避免 AJAX 还没回来就读到上一周 */
  var rows = null;
  for (var s2 = 0; s2 < 12; s2++) {
    await new Promise(function (r) { setTimeout(r, 150); });
    var cur = __rowsOf(__findWin(window, 0) || window);
    if (!cur) continue;
    var sig = JSON.stringify(cur);
    if (sig !== last) { rows = cur; last = sig; break; }
  }
  if (!rows) {
    var fallback = __rowsOf(__findWin(window, 0) || window);
    if (fallback) { rows = fallback; last = JSON.stringify(fallback); }
  }
  if (rows) weeks.push({ n: targets[w].n, rows: rows });
}
return JSON.stringify(weeks);
`

/** 诊断：经典课表页探测摘要（HTTP 状态 / 长度 / 是否含表头 / 是否被弹回登录页） */
export const CLASSIC_PROBE_JS = `
var out = '';
try {
  var res = await fetch('/jsxsd/xskb/xskb_list.do?Ves632DSdyV=NEW_XSD_PYGL', { credentials: 'include' });
  var t = await res.text();
  out = 'status=' + res.status + ' len=' + t.length
    + ' 星期=' + /星期/.test(t) + ' 周=' + ((t.match(/周/g) || []).length)
    + ' 登录页=' + /LoginToXk|loginForm/.test(t)
    + '\\n' + t.slice(0, 1200);
} catch (e) {
  out = 'ERR ' + String((e && e.message) || e);
}
return out;
`

/**
 * 强智「教学时间表」默认只渲染**当前选中的那一周**（下拉里有「全部 / 第一周 … 第 N 周」）。
 * 这里把下拉切到「全部」（并顺带勾上「显示非本周课程」），让页面一次列出整学期的课，
 * 等 AJAX 重画完再把课表那张表回传。
 *
 * 只认真正的 <select> 与 checkbox —— 不做「点任意文字是全部的元素」这种危险操作；
 * 页面里没有这类控件就返回空串，调用方按原样处理（不改动用户页面）。
 */
export const QZ_ALL_WEEKS_JS = `
${FRAME_FIND}
var win = __findWin(window, 0) || window;
var doc = win.document;
var touched = false;

try {
  var sels = doc.getElementsByTagName('select');
  for (var i = 0; i < sels.length; i++) {
    var opts = sels[i].options || [];
    for (var j = 0; j < opts.length; j++) {
      var t = String(opts[j].text || '').replace(/\\s/g, '');
      if (t === '全部' || t === '全部周次') {
        if (String(sels[i].value) !== String(opts[j].value)) {
          sels[i].value = opts[j].value;
          sels[i].dispatchEvent(new Event('change', { bubbles: true }));
          touched = true;
        }
        break;
      }
    }
  }
} catch (e) {}

try {
  var ins = doc.getElementsByTagName('input');
  for (var k = 0; k < ins.length; k++) {
    if (String(ins[k].type).toLowerCase() !== 'checkbox') continue;
    var host = ins[k].parentNode;
    var lab = host ? String(host.innerText || host.textContent || '') : '';
    if (/显示非本周课程/.test(lab) && !ins[k].checked) { ins[k].click(); touched = true; }
  }
} catch (e) {}

if (!touched) return '';

/* 等 AJAX 把课表重画完 */
for (var s = 0; s < 10; s++) { await new Promise(function (r) { setTimeout(r, 250); }); }

var w2 = __findWin(window, 0) || window;
var html = w2.document.documentElement.outerHTML;
var re = /<table\\b[^>]*>|<\\/table\\s*>/gi, m, stack = [], spans = [];
while ((m = re.exec(html))) {
  if (m[0].charAt(1) === '/') { var st = stack.pop(); if (st !== undefined) spans.push([st, re.lastIndex]); }
  else stack.push(m.index);
}
for (var q = 0; q < spans.length; q++) {
  var seg = html.slice(spans[q][0], spans[q][1]);
  if (!/星期/.test(seg)) continue;
  if (!/<table/i.test(seg.slice(seg.indexOf('>') + 1))) return seg;
}
return '';
`

/**
 * 把函数体包成一次性调用：结果经 TtBridge.post 回传 { id, ok, r | e }。
 * 同步异常和 Promise 拒绝都收进 e。
 */
export function wrapRun(id: string, body: string): string {
  return `(function(){var __id=${JSON.stringify(id)};function __post(o){try{TtBridge.post(JSON.stringify(o))}catch(e){}}
try{Promise.resolve((async function(){${body}\n})()).then(function(r){__post({id:__id,ok:true,r:r===undefined?null:r})},function(e){__post({id:__id,ok:false,e:String((e&&e.message)||e)})})}
catch(e){__post({id:__id,ok:false,e:String((e&&e.message)||e)})}})();`
}

/** 正方课表页下拉 → 可选学期：当前学年与上一学年，最新的排前 */
export function zfTermOptions(zf: NonNullable<ProbeResult['zf']>): { xnm: string; xqm: string }[] {
  const years = zf.xnm.map(Number).filter((y) => Number.isFinite(y)).sort((a, b) => b - a)
  const cur = Number(zf.sel.xnm)
  const pick = Number.isFinite(cur) && years.includes(cur) ? years.filter((y) => y === cur || y === cur - 1) : years.slice(0, 2)
  const order = ['3', '12', '16']
  const xqms = [...zf.xqm].sort((a, b) => order.indexOf(a) - order.indexOf(b))
  const out: { xnm: string; xqm: string }[] = []
  for (const y of pick) for (const q of xqms) out.push({ xnm: String(y), xqm: q })
  return out
}
