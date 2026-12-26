// 輕量 SVG 圖表（無外部函式庫）。顏色一律用 CSS 類別（.s-al01 等），支援深淺色主題。
import { esc, fmtNum } from "./core.js?v=b8fd4f3565";
import { quantile } from "./kpi.js?v=b8fd4f3565";

function niceStep(range, n) {
  const raw = range / Math.max(1, n);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
}
export function ticks(a, b, n = 5) {
  if (!(b > a)) return [a];
  const s = niceStep(b - a, n);
  const out = [];
  for (let v = Math.ceil(a / s) * s; v <= b + s * 1e-9; v += s) out.push(+v.toFixed(10));
  return out;
}
export function extent(values, pad = 0.05) {
  const v = values.filter((x) => x != null && isFinite(x));
  if (!v.length) return [0, 1];
  let lo = Math.min(...v), hi = Math.max(...v);
  if (lo === hi) { lo -= 1; hi += 1; }
  const d = (hi - lo) * pad;
  return [lo - d, hi + d];
}

function shape(kind, x, y, r) {
  if (kind === "diamond") return `<path d="M${x},${y - r * 1.4}L${x + r * 1.4},${y}L${x},${y + r * 1.4}L${x - r * 1.4},${y}Z"`;
  if (kind === "triangle") return `<path d="M${x},${y - r * 1.5}L${x + r * 1.4},${y + r}L${x - r * 1.4},${y + r}Z"`;
  if (kind === "square") return `<path d="M${x - r},${y - r}h${r * 2}v${r * 2}h${-r * 2}Z"`;
  if (kind === "tdown") return `<path d="M${x},${y + r * 1.5}L${x + r * 1.4},${y - r}L${x - r * 1.4},${y - r}Z"`;
  return `<circle cx="${x}" cy="${y}" r="${r}"`;
}

/**
 * 通用座標圖。
 * o = { title, height, xDomain:[a,b], yDomain:[a,b], xTicks:[{x,label}], yFormat, yLabel, xLabel,
 *       bars:[{x0,x1,y,cls,title}], lines:[{pts:[[x,y]],cls,dash,width}], points:[{x,y,cls,shape,r,title,i,hollow}],
 *       hlines:[{y,cls,dash,label}], vlines:[{x,cls,dash,label}], y2:{domain,format,label,lines:[…]}, onPoint(i) }
 */
export function draw(el, o) {
  // o.width：版面寬度已知時直接指定（W2-2：簡報中未顯示的投影片 clientWidth = 0，改用固定版面寬度）
  const W = Math.max(280, Math.round(o.width || el.clientWidth || 600));
  const H = o.height || Math.round(Math.min(380, Math.max(230, W * 0.42)));
  // margin 可覆寫（W2-2：簡報模式字級較大，需較寬的座標軸邊界）
  const m = Object.assign({ t: 16, r: o.y2 ? 56 : 18, b: o.xLabel ? 46 : 32, l: 58 }, o.margin || {});
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const [x0, x1] = o.xDomain, [y0, y1] = o.yDomain;
  const X = (v) => m.l + ((v - x0) / (x1 - x0 || 1)) * iw;
  const Y = (v) => m.t + ih - ((v - y0) / (y1 - y0 || 1)) * ih;
  const yf = o.yFormat || ((v) => fmtNum(v, 2));
  const parts = [];
  // 格線與 Y 軸
  parts.push(`<g class="grid">${ticks(y0, y1, 5).map((t) => `<line x1="${m.l}" x2="${m.l + iw}" y1="${Y(t)}" y2="${Y(t)}"/>`).join("")}</g>`);
  parts.push(`<g class="axis">${ticks(y0, y1, 5).map((t) => `<text x="${m.l - 6}" y="${Y(t) + 4}" text-anchor="end">${esc(yf(t))}</text>`).join("")}
    <line x1="${m.l}" x2="${m.l}" y1="${m.t}" y2="${m.t + ih}"/><line x1="${m.l}" x2="${m.l + iw}" y1="${m.t + ih}" y2="${m.t + ih}"/></g>`);
  if (o.yLabel) parts.push(`<text class="ttl" transform="translate(${o.yLabelX || 13},${m.t + ih / 2}) rotate(-90)" text-anchor="middle">${esc(o.yLabel)}</text>`);
  if (o.xLabel) parts.push(`<text class="ttl" x="${m.l + iw / 2}" y="${H - 6}" text-anchor="middle">${esc(o.xLabel)}</text>`);
  // X 刻度（自動稀疏化避免重疊）
  if (o.xTicks && o.xTicks.length) {
    const maxN = Math.max(2, Math.floor(iw / (o.xTickGap || 58)));
    const step = Math.ceil(o.xTicks.length / maxN);
    parts.push(`<g class="axis">${o.xTicks.filter((_, i) => i % step === 0).map((t) =>
      `<line x1="${X(t.x)}" x2="${X(t.x)}" y1="${m.t + ih}" y2="${m.t + ih + 4}"/><text x="${X(t.x)}" y="${m.t + ih + 16}" text-anchor="middle">${esc(t.label)}</text>`).join("")}</g>`);
  }
  for (const b of o.bars || []) {
    const yy = Y(Math.max(y0, Math.min(y1, b.y)));
    parts.push(`<rect class="bar ${b.cls || ""}" x="${X(b.x0)}" y="${yy}" width="${Math.max(1, X(b.x1) - X(b.x0))}" height="${Math.max(0, Y(y0) - yy)}">${b.title ? `<title>${esc(b.title)}</title>` : ""}</rect>`);
  }
  const hv = [];
  for (const h of o.hlines || []) {
    if (h.y < y0 || h.y > y1) continue;
    hv.push(`<line class="${h.cls || "s-muted"}" x1="${m.l}" x2="${m.l + iw}" y1="${Y(h.y)}" y2="${Y(h.y)}" stroke-width="1.5" ${h.dash ? 'stroke-dasharray="6 4"' : ""}/>`);
    if (h.label) hv.push(h.left
      ? `<text x="${m.l + 4}" y="${Y(h.y) - 4}" class="${h.cls || ""}" style="stroke:none">${esc(h.label)}</text>`
      : `<text x="${m.l + iw - 2}" y="${Y(h.y) - 4}" text-anchor="end" class="${h.cls || ""}" style="stroke:none">${esc(h.label)}</text>`);
  }
  for (const v of o.vlines || []) {
    if (v.x < x0 || v.x > x1) continue;
    hv.push(`<line class="${v.cls || "s-muted"}" x1="${X(v.x)}" x2="${X(v.x)}" y1="${m.t}" y2="${m.t + ih}" stroke-width="1.5" ${v.dash ? 'stroke-dasharray="6 4"' : ""}/>`);
    if (v.label) hv.push(`<text x="${X(v.x) + 4}" y="${m.t + 12 + (v.offset || 0)}" class="${v.cls || ""}" style="stroke:none">${esc(v.label)}</text>`);
  }
  parts.push(hv.join(""));
  const line = (l, XX, YY) => {
    const segs = [];
    let cur = [];
    for (const [x, y] of l.pts) {
      if (y == null || !isFinite(y)) { if (cur.length) segs.push(cur); cur = []; continue; }
      cur.push(`${XX(x).toFixed(1)},${YY(y).toFixed(1)}`);
    }
    if (cur.length) segs.push(cur);
    return segs.map((s) => `<polyline class="${l.cls || "s-accent"}" points="${s.join(" ")}" fill="none" style="fill:none" stroke-width="${l.width || 2}" ${l.dash ? 'stroke-dasharray="5 4"' : ""}/>`).join("");
  };
  for (const l of o.lines || []) parts.push(line(l, X, Y));
  if (o.y2) {
    const [a, b] = o.y2.domain;
    const Y2 = (v) => m.t + ih - ((v - a) / (b - a || 1)) * ih;
    parts.push(`<g class="axis">${ticks(a, b, 5).map((t) => `<text x="${m.l + iw + 6}" y="${Y2(t) + 4}">${esc(o.y2.format(t))}</text>`).join("")}<line x1="${m.l + iw}" x2="${m.l + iw}" y1="${m.t}" y2="${m.t + ih}"/></g>`);
    if (o.y2.label) parts.push(`<text class="ttl" transform="translate(${W - 8},${m.t + ih / 2}) rotate(90)" text-anchor="middle">${esc(o.y2.label)}</text>`);
    for (const l of o.y2.lines || []) parts.push(line(l, X, Y2));
    for (const p of o.y2.points || []) parts.push(`${shape("circle", X(p.x), Y2(p.y), p.r || 3.5)} class="${p.cls || "s-accent"}">${p.title ? `<title>${esc(p.title)}</title>` : ""}</circle>`);
  }
  for (const p of o.points || []) {
    const r = p.r || 3;
    // deco＝純裝飾標記（例如超限紅圈）：不可點選、不攔截滑鼠
    const attrs = p.hollow ? `style="fill:var(--surface);fill-opacity:${p.deco ? 0 : 1};${p.deco ? "pointer-events:none" : ""}" stroke-width="2"` : "";
    const tag = p.shape && p.shape !== "circle" ? "path" : "circle";
    parts.push(`${shape(p.shape, X(p.x), Y(p.y), r)} class="${p.deco ? "" : "pt "}${p.cls || "s-accent"}" ${attrs} data-i="${p.i ?? ""}" tabindex="${o.onPoint ? 0 : -1}">${p.title ? `<title>${esc(p.title)}</title>` : ""}</${tag}>`);
  }
  // 直接標示（W2-2）：例如在折線末端標迴路名稱、在長條上標數值
  for (const t of o.labels || []) {
    parts.push(`<text x="${X(t.x) + (t.dx || 0)}" y="${Y(t.y) + (t.dy || 0)}" text-anchor="${t.anchor || "start"}" class="${t.cls || ""}" style="stroke:none;${t.fill ? `fill:${t.fill};` : ""}font-size:${t.size || 11}px;font-weight:${t.bold ? 700 : 400}">${esc(t.text)}</text>`);
  }
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.title || "圖表")}">${parts.join("")}</svg>`;
  if (o.onPoint) {
    el.querySelectorAll(".pt").forEach((n) => {
      const fire = () => o.onPoint(+n.dataset.i);
      n.addEventListener("click", fire);
      n.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fire(); } });
    });
  }
}

/** 水平長條（HTML，可讀性與手機友善）。items=[{label, value, text, cls, segments:[{v,cls,label}]}] */
export function hbars(el, items, { max = null, note = "" } = {}) {
  const mx = max ?? Math.max(1, ...items.map((i) => (i.segments ? i.segments.reduce((s, x) => s + x.v, 0) : i.value)));
  el.innerHTML = `<div role="list" style="display:grid;gap:8px">${items.map((i) => {
    const segs = i.segments || [{ v: i.value, cls: i.cls || "s-accent", label: "" }];
    return `<div role="listitem" style="display:grid;grid-template-columns:minmax(90px,9em) 1fr minmax(64px,auto);gap:8px;align-items:center;font-size:.9rem">
      <span>${esc(i.label)}</span>
      <span style="display:flex;height:16px;background:var(--surface-2);border-radius:4px;overflow:hidden">${segs.map((s) =>
        `<span class="${s.cls}" title="${esc(s.label || "")}" style="width:${(100 * s.v) / mx}%;background:currentColor;opacity:.85"></span>`).join("")}</span>
      <span class="num" style="text-align:right">${esc(i.text ?? String(i.value))}</span></div>`;
  }).join("")}</div>${note ? `<p class="muted" style="font-size:.85rem;margin-top:8px">${note}</p>` : ""}`;
}

/**
 * 時間甘特圖（W2-2，產品履歷與簡報共用）。
 * o = { rows:[{key,label}], items:[{row, t0, t1, cls, batch, title, label, i}], waits:[{row,t0,t1,title}],
 *       bands:[{t0,t1,label,cls}], marks:[{t,label,cls}], height, onItem(i) }
 * 時間字串為 ISO（模擬工廠當地時間，不做時區換算）。batch=true 以斜線填滿表示「批次共用設備時間」。
 */
export function gantt(el, o) {
  const P = (s) => Date.parse(s);
  const W = Math.max(300, Math.round(el.clientWidth || 700));
  const rowH = o.rowH || 26;
  const m = { t: 22, r: 16, b: 30, l: 112 };
  const H = o.height || m.t + m.b + rowH * o.rows.length;
  const iw = W - m.l - m.r;
  const all = [...o.items.flatMap((x) => [P(x.t0), P(x.t1)]), ...(o.waits || []).flatMap((x) => [P(x.t0), P(x.t1)]),
    ...(o.bands || []).flatMap((x) => [P(x.t0), P(x.t1)]), ...(o.marks || []).map((x) => P(x.t))].filter(isFinite);
  let a = Math.min(...all), b = Math.max(...all);
  if (!(b > a)) b = a + 3600e3;
  const pad = (b - a) * 0.01; a -= pad; b += pad;
  const X = (t) => m.l + ((P(t) - a) / (b - a)) * iw;
  const rowIdx = new Map(o.rows.map((r, i) => [r.key, i]));
  const Yr = (k) => m.t + rowIdx.get(k) * rowH;
  const span = (b - a) / 3600e3;
  const stepH = [0.25, 0.5, 1, 2, 3, 6, 12, 24, 48, 96].find((h) => span / h <= Math.max(3, Math.floor(iw / 80))) || 168;
  const t0 = new Date(Math.ceil(a / (stepH * 3600e3)) * stepH * 3600e3);
  const pad2 = (n) => String(n).padStart(2, "0");
  // ISO 字串沒有時區：Date.parse 以瀏覽器本地時間解析，這裡也用本地欄位格式化，兩者抵銷，顯示值＝資料原值（不做時區換算）
  const fmt = (ms) => { const d = new Date(ms); return stepH >= 24 ? `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}` : `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
  let s = `<defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="var(--surface)"/><rect width="2.4" height="6" fill="var(--c-batch)"/></pattern></defs>`;
  s += `<g class="grid">`;
  for (let t = t0.getTime(); t <= b; t += stepH * 3600e3) s += `<line x1="${m.l + ((t - a) / (b - a)) * iw}" x2="${m.l + ((t - a) / (b - a)) * iw}" y1="${m.t}" y2="${H - m.b}"/>`;
  s += `</g><g class="axis">`;
  let lastX = -1e9;
  for (let t = t0.getTime(); t <= b; t += stepH * 3600e3) {
    const x = m.l + ((t - a) / (b - a)) * iw;
    if (x - lastX < 70) continue;
    lastX = x;
    s += `<text x="${x}" y="${H - m.b + 16}" text-anchor="middle">${esc(fmt(t))}</text>`;
  }
  s += o.rows.map((r, i) => `<text x="${m.l - 8}" y="${m.t + i * rowH + rowH / 2 + 4}" text-anchor="end">${esc(r.label)}</text>`).join("");
  s += `<line x1="${m.l}" x2="${m.l + iw}" y1="${H - m.b}" y2="${H - m.b}"/></g>`;
  for (const bd of o.bands || []) {
    const x0 = X(bd.t0), x1 = X(bd.t1);
    s += `<rect class="${bd.cls || "s-warn"}" x="${x0}" y="${m.t - 14}" width="${Math.max(2, x1 - x0)}" height="${H - m.b - m.t + 14}" style="fill-opacity:.10;stroke-opacity:.5" stroke-dasharray="4 3"><title>${esc(bd.label || "")}</title></rect>`;
    if (bd.label) s += `<text x="${x0 + 4}" y="${m.t - 4}" class="glabel">${esc(bd.label)}</text>`;
  }
  for (const w of o.waits || []) {
    if (!rowIdx.has(w.row)) continue;
    const y = Yr(w.row) + rowH / 2;
    s += `<line x1="${X(w.t0)}" x2="${X(w.t1)}" y1="${y}" y2="${y}" style="stroke:var(--c-wait)" stroke-width="2" stroke-dasharray="2 3"><title>${esc(w.title || "")}</title></line>`;
  }
  for (const it of o.items) {
    if (!rowIdx.has(it.row)) continue;
    const x0 = X(it.t0), x1 = X(it.t1), y = Yr(it.row) + 4;
    const cls = it.batch ? "gbar batch" : `gbar ${it.cls || "s-accent"}`;
    s += `<rect class="${cls} pt" x="${x0}" y="${y}" width="${Math.max(3, x1 - x0)}" height="${rowH - 8}" rx="2" data-i="${it.i ?? ""}" tabindex="${o.onItem ? 0 : -1}"${it.batch ? ' stroke="var(--c-batch)" stroke-width="1"' : ""}>${it.title ? `<title>${esc(it.title)}</title>` : ""}</rect>`;
    if (it.label && x1 - x0 > 26) s += `<text class="glabel" x="${x0 + 3}" y="${y + rowH / 2}" style="pointer-events:none">${esc(it.label)}</text>`;
  }
  for (const mk of o.marks || []) {
    const x = X(mk.t);
    s += `<line class="${mk.cls || "s-muted"}" x1="${x}" x2="${x}" y1="${m.t - 6}" y2="${H - m.b}" stroke-width="1.5" stroke-dasharray="5 3"/>`;
    if (mk.label) s += `<text class="${mk.cls || ""}" style="stroke:none" x="${x + 3}" y="${m.t - 8}">${esc(mk.label)}</text>`;
  }
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.title || "時間甘特圖")}">${s}</svg>`;
  if (o.onItem) el.querySelectorAll(".pt").forEach((n) => n.addEventListener("click", () => o.onItem(+n.dataset.i)));
}

/** 箱形圖＋抖動散點。groups=[{label, values, cls}] */
export function boxStrip(el, groups, { yLabel = "", yFormat = (v) => fmtNum(v, 2), hlines = [], title = "" } = {}) {
  const all = groups.flatMap((g) => g.values);
  const [y0, y1] = extent(all, 0.08);
  const W = Math.max(280, Math.round(el.clientWidth || 600));
  const H = Math.round(Math.min(360, Math.max(240, W * 0.45)));
  const m = { t: 16, r: 16, b: 34, l: 58 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const Y = (v) => m.t + ih - ((v - y0) / (y1 - y0)) * ih;
  const bw = iw / groups.length;
  let s = `<g class="grid">${ticks(y0, y1, 5).map((t) => `<line x1="${m.l}" x2="${m.l + iw}" y1="${Y(t)}" y2="${Y(t)}"/>`).join("")}</g>`;
  s += `<g class="axis">${ticks(y0, y1, 5).map((t) => `<text x="${m.l - 6}" y="${Y(t) + 4}" text-anchor="end">${esc(yFormat(t))}</text>`).join("")}<line x1="${m.l}" x2="${m.l}" y1="${m.t}" y2="${m.t + ih}"/></g>`;
  if (yLabel) s += `<text class="ttl" transform="translate(13,${m.t + ih / 2}) rotate(-90)" text-anchor="middle">${esc(yLabel)}</text>`;
  for (const h of hlines) s += `<line class="${h.cls || "s-muted"}" x1="${m.l}" x2="${m.l + iw}" y1="${Y(h.y)}" y2="${Y(h.y)}" stroke-dasharray="6 4"/>`;
  groups.forEach((g, gi) => {
    const cx = m.l + bw * (gi + 0.5);
    const v = [...g.values].sort((a, b) => a - b);
    if (!v.length) return;
    const q1 = quantile(v, 0.25), q2 = quantile(v, 0.5), q3 = quantile(v, 0.75), iqr = q3 - q1;
    const lo = v.find((x) => x >= q1 - 1.5 * iqr), hi = [...v].reverse().find((x) => x <= q3 + 1.5 * iqr);
    const w = Math.min(70, bw * 0.4);
    // 抖動散點（決定性偽隨機，重繪位置不變）
    g.values.forEach((y, i) => {
      const j = (((i * 9301 + 49297) % 233280) / 233280 - 0.5) * w * 1.6;
      s += `<circle class="${g.cls}" cx="${cx + j}" cy="${Y(y)}" r="2.2" style="opacity:.45"><title>${esc(yFormat(y))}</title></circle>`;
    });
    s += `<line class="s-muted" x1="${cx}" x2="${cx}" y1="${Y(lo)}" y2="${Y(q1)}"/><line class="s-muted" x1="${cx}" x2="${cx}" y1="${Y(q3)}" y2="${Y(hi)}"/>`;
    s += `<rect class="${g.cls}" x="${cx - w / 2}" y="${Y(q3)}" width="${w}" height="${Math.max(1, Y(q1) - Y(q3))}" style="fill-opacity:.15" stroke-width="2"/>`;
    s += `<line class="${g.cls}" x1="${cx - w / 2}" x2="${cx + w / 2}" y1="${Y(q2)}" y2="${Y(q2)}" stroke-width="3"/>`;
    s += `<text x="${cx}" y="${H - 12}" text-anchor="middle" class="ttl">${esc(g.label)}</text>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${s}</svg>`;
}
