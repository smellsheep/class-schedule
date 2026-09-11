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
 * 强智（jsxsd）**经典课表页**：一次返回全学期课表，每个格子里都带周次
 * （新版「个人中心」的课表控件是按周渲染的，只有当前一周）。
 * 用页面自己的会话直接抓，不跳转、不改动用户当前所在页面。
 *
 * 返回 JSON 串：{ url, html, param, values }
 *   html   —— 只取含「星期」表头的那张表（页面别的内容不带，省桥接带宽）
 *   param  —— 页面里「周次」下拉的参数名（用来逐周再抓）
 *   values —— 该下拉的可选周次
 * 拿不到就返回空串，调用方退回解析当前页。
 */
export const CLASSIC_KB_JS = `
var urls = ['/jsxsd/xskb/xskb_list.do', '/jsxsd/xskb/xskb_list.do?Ves632DSdyV=NEW_XSD_PYGL'];
var page = '';
var hitUrl = '';
for (var i = 0; i < urls.length; i++) {
  try {
    var res = await fetch(urls[i], { credentials: 'include' });
    if (!res.ok) continue;
    var t = await res.text();
    // 登录页/错误页没有「星期」表头；课表页一定有
    if (t.length > 800 && /星期/.test(t)) { page = t; hitUrl = urls[i]; break; }
  } catch (e) {}
}
if (!page) return '';

/* 按嵌套深度切出所有 table，挑含「星期」且自身不再套表的那张（真正的课表） */
function __kbTable(html) {
  var re = /<table\\b[^>]*>|<\\/table\\s*>/gi, m, stack = [], spans = [];
  while ((m = re.exec(html))) {
    if (m[0].charAt(1) === '/') { var s = stack.pop(); if (s !== undefined) spans.push([s, re.lastIndex]); }
    else stack.push(m.index);
  }
  for (var i = 0; i < spans.length; i++) {
    var seg = html.slice(spans[i][0], spans[i][1]);
    if (!/星期/.test(seg)) continue;
    if (!/<table/i.test(seg.slice(seg.indexOf('>') + 1))) return seg;
  }
  for (var j = 0; j < spans.length; j++) {
    var seg2 = html.slice(spans[j][0], spans[j][1]);
    if (/星期/.test(seg2)) return seg2;
  }
  return '';
}

/* 「周次」下拉：选项值大多是个位数/两位数（1..40）的那个 select */
var param = '', values = [];
var sels = page.match(/<select[\\s\\S]*?<\\/select>/gi) || [];
var best = 0;
for (var k = 0; k < sels.length; k++) {
  var nm = sels[k].match(/\\bname\\s*=\\s*["']?([\\w.\\-]+)/i);
  if (!nm) continue;
  var opts = sels[k].match(/<option[\\s\\S]*?<\\/option>/gi) || [];
  var vals = [];
  for (var o = 0; o < opts.length; o++) {
    var vm = opts[o].match(/\\bvalue\\s*=\\s*["']?([^"'\\s>]+)/i);
    var v = vm ? vm[1] : '';
    if (v && /^\\d{1,2}$/.test(v) && Number(v) >= 1 && Number(v) <= 40) vals.push(v);
  }
  if (vals.length > best) { best = vals.length; param = nm[1]; values = vals; }
}
if (best < 2) { param = ''; values = []; }

return JSON.stringify({ url: hitUrl, html: __kbTable(page), param: param, values: values });
`

/** 逐周抓经典课表页：返回那一周的表 HTML（拿不到返回空串） */
export function qzWeekJs(url: string, param: string, value: string): string {
  const u = `${url}${url.includes('?') ? '&' : '?'}${param}=${encodeURIComponent(value)}`
  return `
try {
  var res = await fetch(${JSON.stringify(u)}, { credentials: 'include' });
  if (!res.ok) return '';
  var t = await res.text();
  if (t.length < 400 || !/星期/.test(t)) return '';
  var re = /<table\\b[^>]*>|<\\/table\\s*>/gi, m, stack = [], spans = [];
  while ((m = re.exec(t))) {
    if (m[0].charAt(1) === '/') { var s = stack.pop(); if (s !== undefined) spans.push([s, re.lastIndex]); }
    else stack.push(m.index);
  }
  for (var i = 0; i < spans.length; i++) {
    var seg = t.slice(spans[i][0], spans[i][1]);
    if (!/星期/.test(seg)) continue;
    if (!/<table/i.test(seg.slice(seg.indexOf('>') + 1))) return seg;
  }
  return '';
} catch (e) { return ''; }
`
}

/** 诊断：把当前页面记录到的 fetch/XHR 与经典课表页探测结果一并带回 */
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
