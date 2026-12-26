// 共用核心：路徑、資料載入、格式化、頁首／導覽／頁尾、主題、錯誤蒐集
// 所有數字一律來自 assets/data/*.json（由 tools/export_public_json.py 從 V2 Excel 產生），不得寫死。

export const ROOT = document.documentElement.dataset.root || ".";
// 資產版本：HTML 與所有 import 都帶同一個 ?v=（tools/stamp_asset_version.py 依全部前端檔案內容計算），
// 網站更新後網址改變，瀏覽器不會拿舊快取的模組與新頁面混用。測試以 data-asset-version 核對。
export const ASSET_VERSION = new URL(import.meta.url).searchParams.get("v") || "unstamped";
document.documentElement.dataset.assetVersion = ASSET_VERSION;
export const url = (p) => `${ROOT}/${p}`;

// ---------- 錯誤蒐集（供自動測試讀取 data-js-errors） ----------
window.__errors = [];
function recordError(msg) {
  window.__errors.push(String(msg));
  document.documentElement.dataset.jsErrors = String(window.__errors.length);
}
window.addEventListener("error", (e) => recordError(e.message || e.type));
window.addEventListener("unhandledrejection", (e) => recordError(e.reason && e.reason.message ? e.reason.message : e.reason));

// ---------- 資料載入 ----------
const cache = new Map();
export function loadJSON(name) {
  if (!cache.has(name)) {
    const p = fetch(url(`assets/data/${name}.json`), { cache: "no-cache" }).then((r) => {
      if (!r.ok) throw new Error(`無法載入 ${name}.json（HTTP ${r.status}）`);
      return r.json();
    });
    cache.set(name, p);
  }
  return cache.get(name);
}
export function toRows(doc) {
  const cols = doc.columns.map((c) => c.code);
  return doc.rows.map((r) => {
    const o = {};
    for (let i = 0; i < cols.length; i++) o[cols[i]] = r[i];
    return o;
  });
}
export async function loadTable(name) {
  return toRows(await loadJSON(name));
}
export async function loadContent(name) {
  const r = await fetch(url(`assets/content/${name}.json`), { cache: "no-cache" });
  if (!r.ok) throw new Error(`無法載入 ${name}.json`);
  return r.json();
}

// ---------- 格式化 ----------
const MINUS = "−";
const neg = (s) => s.replace(/^-/, MINUS);
export const fmtInt = (v) => (v == null ? "—" : Math.round(v).toLocaleString("en-US"));
export const fmtPct = (v, d = 2) => (v == null || !isFinite(v) ? "不適用" : `${(v * 100).toFixed(d)}%`);
export const fmtNum = (v, d = 3) => (v == null || !isFinite(v) ? "—" : neg(Number(v).toFixed(d)));
export const fmtDb = (v, d = 3) => (v == null || !isFinite(v) ? "—" : `${neg(Number(v).toFixed(d))} dB`);
export const fmtTime = (s) => (s ? s.replace("T", " ").slice(0, 16) : "—");
export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function codeLabel(codeMap, type, code) {
  const r = codeMap.find((x) => x.Code_Type === type && x.Code === code);
  return r ? r.Name_ZH : code;
}

// ---------- 版面注入 ----------
const NAV = [
  ["", "首頁", "home"],
  ["process/", "八站製程", "process"],
  ["quality/", "品質儀表板", "quality"],
  ["unit/", "產品履歷", "unit"],
  ["e01/", "E01 設備異常", "e01"],
  ["e02/", "E02 材料固化", "e02"],
  ["physics/", "物理與限制", "physics"],
  ["data/", "資料與驗算", "data"],
];
// 雙展示模式：工程分析模式（本導覽列的所有頁面）／面試展示模式（presentation/，Reveal.js）
export const PRESENT_PATH = "presentation/";

function themeInit() {
  let t = null;
  try { t = localStorage.getItem("fau-theme"); } catch (e) { /* 私密模式 */ }
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
}
themeInit();

function themeLabel() {
  const t = document.documentElement.dataset.theme;
  return t === "dark" ? "深色" : t === "light" ? "淺色" : "自動";
}

/** 安全檢查：返回位置只允許站內相對路徑（避免被當成任意網址跳轉） */
export function safeFrom(p) {
  if (!p || typeof p !== "string") return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(p) || p.startsWith("//") || p.startsWith("/") || p.startsWith("\\") || p.includes("..")) return null;
  return p;
}

/** 由面試展示模式（或其他頁）帶 ?from= 進入時，在頁首下方顯示返回列；產品履歷頁有自己的返回按鈕（#back） */
function returnBar(page) {
  const q = new URLSearchParams(location.search), from = safeFrom(q.get("from"));
  if (!from || page === "unit") return null;
  const d = document.createElement("div");
  d.className = "wrap return-bar";
  d.innerHTML = `<a id="page-back" class="btn ghost" href="${esc(url(from))}">← 返回：${esc(q.get("fromLabel") || "上一頁")}</a>`;
  return d;
}

export function renderChrome() {
  const page = document.body.dataset.page;
  const header = document.createElement("header");
  header.className = "site-header";
  header.innerHTML = `
    <a class="skip" href="#main">跳到主要內容</a>
    <div class="wrap">
      <a class="brand" href="${url("")}">FAU 封裝試量產線<small>矽光子 PIC × 8 芯 FAU｜合成資料工程作品集</small></a>
      <nav class="nav" id="site-nav" aria-label="主要導覽">
        <ul>${NAV.map(([h, l, k]) => `<li><a href="${url(h)}"${k === page ? ' aria-current="page"' : ""}>${l}</a></li>`).join("")}
          <li><a class="present-link" href="${url(PRESENT_PATH)}" title="切換到面試展示模式（Reveal.js 簡報）">▶ 面試展示</a></li></ul>
      </nav>
      ${dataNoteHtml("icon-btn")}
      <button class="icon-btn theme-btn" type="button" aria-label="切換主題">◐ <span>${themeLabel()}</span></button>
      <button class="icon-btn menu-btn" type="button" aria-expanded="false" aria-controls="site-nav">☰ 選單</button>
    </div>`;
  document.body.prepend(header);
  const rb = returnBar(page);
  if (rb) header.after(rb);
  wireDataNote(header);

  const nav = header.querySelector("#site-nav");
  const mb = header.querySelector(".menu-btn");
  mb.addEventListener("click", () => {
    const open = nav.classList.toggle("open");
    mb.setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && nav.classList.contains("open")) { nav.classList.remove("open"); mb.setAttribute("aria-expanded", "false"); mb.focus(); }
  });
  const tb = header.querySelector(".theme-btn");
  tb.addEventListener("click", () => {
    const cur = document.documentElement.dataset.theme;
    const next = cur === "dark" ? "light" : cur === "light" ? "auto" : "dark";
    if (next === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = next;
    try { if (next === "auto") localStorage.removeItem("fau-theme"); else localStorage.setItem("fau-theme", next); } catch (e) { /* 忽略 */ }
    tb.querySelector("span").textContent = themeLabel();
    window.dispatchEvent(new Event("themechange"));
  });

  const footer = document.createElement("footer");
  footer.className = "site-footer";
  footer.innerHTML = `<div class="wrap"><p>合成製程模擬資料｜資料來源：<span class="mf">載入中…</span>｜<a href="${url("data/")}">資料與驗算</a></p></div>`;
  document.body.append(footer);
  loadJSON("manifest").then((m) => {
    footer.querySelector(".mf").innerHTML = `<code>${esc(m.source.workbook)}</code>（MD5 <code>${esc(m.source.md5)}</code>）`;
  }).catch((e) => showLoadError(e));
}

// ---------- 資料說明（低干擾入口：頁首一個按鈕，展開後才顯示完整資料性質、假設與限制） ----------
// 工程分析模式與面試展示模式共用同一段說明文字，避免兩處說法不一致。
export function dataNoteHtml(btnClass) {
  return `<details class="data-note"><summary class="${btnClass}" title="資料性質、工程假設與限制">ⓘ 資料說明</summary>
    <div class="data-note-body" role="note">
      <p><strong>合成製程模擬資料</strong>：依公開技術資料與明示假設建立，不是任何真實公司、設備或產線的資料。良率、損耗與工時都是模型輸出，不代表實際製造能力。</p>
      <p>唯一原始資料來源為 Excel V2 定版檔；網站與簡報的數字都由同一份公開 JSON 即時計算。資料內部一致、可驗算，不代表符合任何真實工廠規格。</p>
      <p><a href="${url("physics/#limits")}">工程假設與研究限制</a>｜<a href="${url("data/")}">資料與驗算</a></p>
    </div></details>`;
}
export function wireDataNote(root) {
  const d = root.querySelector("details.data-note");
  if (!d) return;
  document.addEventListener("click", (e) => { if (d.open && !d.contains(e.target)) d.open = false; });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && d.open) { d.open = false; d.querySelector("summary").focus(); } });
}

export function showLoadError(e) {
  recordError(e.message || e);
  const main = document.getElementById("main");
  if (!main || main.querySelector(".notice.err")) return;
  const d = document.createElement("div");
  d.className = "notice err";
  d.setAttribute("role", "alert");
  const fileHint = location.protocol === "file:" ? "此網站需以本機伺服器開啟（直接雙擊 HTML 無法讀取 JSON）。請依 README 執行 serve.bat。" : "請重新整理；若持續失敗，請確認 assets/data/ 已由匯出工具產生。";
  d.innerHTML = `資料載入失敗：${esc(e.message || e)}。${fileHint}<br>本頁不會顯示任何預設或假數字。`;
  main.prepend(d);
}

// ---------- KPI 卡片 ----------
// 公開畫面只顯示工程資訊（數值、分子分母、日期口徑、公式）；內部驗收編號（AT-xxx）與比對結果
// 保留在 data-at／data-check 屬性供自動測試與「資料與驗算」頁使用，不顯示在卡片上。
// 唯一例外：即時計算與驗收預期值「不符」時一定顯示紅色警示（錯誤不得隱藏）。
export function kpiCard({ label, value, frac = "", basis = "", at = [], def = null, check = null, extra = "" }) {
  const chips = [];
  if (basis) chips.push(`<span class="chip basis">${esc(basis)}</span>`);
  if (check === false) chips.push(`<a class="chip bad" href="${url("data/")}">✕ 與驗收預期值不符</a>`);
  const f = def ? formulaBlock(def) : "";
  const attrs = `${at.length ? ` data-at="${esc(at.join(" "))}"` : ""}${check === null ? "" : ` data-check="${check ? "ok" : "fail"}"`}`;
  return `<div class="card kpi"${attrs}><div class="label"><span>${esc(label)}</span></div>
    <div class="value">${value}</div>${frac ? `<div class="frac">${frac}</div>` : ""}${extra}
    <div class="meta">${chips.join("")}</div>${f}</div>`;
}
// 公式說明中的舊用語在顯示時更正（kpi_definitions.json 屬核心資料，不改檔）：基準期內也有 1 點超過 UCL，因此不稱「首次」
const defNote = (s) => String(s ?? "").replace("首次 SPC 訊號日", "監控期首個規則 1 訊號日");
export function formulaBlock(d) {
  return `<details class="formula" data-kpi="${esc(d.id)}"><summary>ⓘ 公式、分子與分母</summary><div class="fbody"><dl>
    <dt>名稱</dt><dd>${esc(d.zh)}（${esc(d.en)}）</dd>
    <dt>公式</dt><dd><code>${esc(d.formula)}</code></dd>
    ${d.numerator && d.numerator !== "—" ? `<dt>分子</dt><dd>${esc(d.numerator)}</dd><dt>分母</dt><dd>${esc(d.denominator)}</dd>` : ""}
    <dt>單位</dt><dd>${esc(d.unit)}</dd><dt>日期口徑</dt><dd>${esc(d.basis)}</dd>
    <dt>注意</dt><dd>${esc(defNote(d.note))}</dd></dl></div></details>`;
}
export async function kpiDefs() {
  const d = await loadJSON("kpi_definitions");
  return Object.fromEntries(d.kpis.map((k) => [k.id, k]));
}

export function close(a, b, tol) {
  if (a == null || b == null) return a == null && b == null;
  return Math.abs(a - b) <= tol;
}

// 簡易節流重繪
export function onResize(fn) {
  let t = null;
  let w = document.documentElement.clientWidth;
  // 只在「寬度」改變時重繪（高度改變不觸發，避免重繪造成的無限循環）
  const ro = new ResizeObserver(() => {
    const nw = document.documentElement.clientWidth;
    if (nw === w) return;
    w = nw;
    clearTimeout(t); t = setTimeout(fn, 120);
  });
  ro.observe(document.documentElement);
  window.addEventListener("themechange", fn);
}

export async function boot(init) {
  renderChrome();
  try {
    await init();
    document.documentElement.dataset.ready = "1";
  } catch (e) {
    showLoadError(e);
    document.documentElement.dataset.ready = "error";
  }
}
