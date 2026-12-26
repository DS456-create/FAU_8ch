// 工程事件時間軸（E01／E02 共用）
// 揭露規則（WEBSITE_DATA_SPEC §5.4）：時點 t 只顯示 known_at ≤ t 的事件；確認根因只在 confirmed_at ≤ t 時顯示。
// 注意：公開 JSON 本身可被任何人讀取，因此 JSON 內只放「工程師當時的紀錄」與「確認後的根因」，
//       從不包含模擬器預設真因；此元件的揭露規則用來呈現「當時知道什麼」的工程敘事。
import { esc, fmtTime, codeLabel } from "./core.js?v=b8fd4f3565";

const EVID_CLASS = { DATA_TABLE: "ok", SIM_RECORD: "pending", PLAN: "", MIXED: "pending" };

// 事件紀錄原文不改寫（events.json 保持原樣）；遮蔽原因很長且重複出現，顯示時縮短，完整原因只在時間軸下方說明一次。
const REDACT = /〔數值不公開[^〕]*〕/g;
const brief = (s) => String(s ?? "").replace(REDACT, "〔數值不公開〕");

export function mountTimeline(el, { events, codeMap, onChange, title }) {
  const END = "9999-12-31T23:59:59"; // 期末：顯示全部資料（含最後事件之後才量完的產品）
  const stops = [...new Set(events.flatMap((e) => [e.known_at, e.root_cause && e.root_cause.confirmed_at].filter(Boolean)))].sort();
  stops.push(END);
  let idx = stops.length - 1;
  let timer = null;
  el.innerHTML = `
    <div class="timeline-ctrl" role="group" aria-label="${esc(title || "時間軸控制")}">
      <button type="button" class="btn ghost" data-act="prev" aria-label="上一個時點">◀</button>
      <input type="range" min="0" max="${stops.length - 1}" step="1" value="${idx}" aria-label="時點">
      <button type="button" class="btn ghost" data-act="next" aria-label="下一個時點">▶</button>
      <span>時點：<span class="now" aria-live="polite"></span></span>
      <button type="button" class="btn" data-act="play">從頭播放</button>
    </div>
    <p class="muted" style="font-size:.88rem">預設停在期末（全部紀錄）。選擇回放時，拖曳時點即可看到「工程師在那個時間點知道什麼」：之後才發生的紀錄不顯示，根因要到確認時點才出現。</p>
    <ol class="events"></ol>
    ${events.some((e) => /〔數值不公開/.test(JSON.stringify(e))) ? `<p class="muted redact-note" style="font-size:.85rem">〔數值不公開〕：該數值由模擬設定推導，公開會洩漏模型設定。</p>` : ""}`;
  const range = el.querySelector("input");
  const now = el.querySelector(".now");
  const list = el.querySelector(".events");
  const playBtn = el.querySelector('[data-act="play"]');
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function render() {
    const t = stops[idx];
    range.value = idx;
    now.textContent = t === END ? "期末（全部資料）" : fmtTime(t);
    const vis = events.filter((e) => e.known_at <= t);
    list.innerHTML = vis.map((e) => card(e, t, codeMap)).join("") || `<li class="muted">此時點尚無事件紀錄。</li>`;
    if (onChange) onChange(t);
  }
  function stop() { clearInterval(timer); timer = null; playBtn.textContent = "從頭播放"; }
  range.addEventListener("input", () => { stop(); idx = +range.value; render(); });
  el.querySelector('[data-act="prev"]').addEventListener("click", () => { stop(); idx = Math.max(0, idx - 1); render(); });
  el.querySelector('[data-act="next"]').addEventListener("click", () => { stop(); idx = Math.min(stops.length - 1, idx + 1); render(); });
  playBtn.addEventListener("click", () => {
    if (timer) return stop();
    idx = 0; render();
    if (reduce) return; // 尊重「減少動態效果」：只跳到起點，由使用者逐步前進
    playBtn.textContent = "暫停";
    timer = setInterval(() => { if (idx >= stops.length - 1) return stop(); idx++; render(); }, 1600);
  });
  render();
  return { setIndex(i) { idx = i; render(); }, stops };
}

function card(e, t, codeMap) {
  const ev = e.Evidence_Source_Code;
  const sim = ev === "SIM_RECORD";
  const rc = e.root_cause;
  let rcHtml;
  if (!rc) rcHtml = `<span class="rc-hidden">（此紀錄當時尚未確認根因）</span>`;
  else if (!rc.confirmed_at) rcHtml = esc(rc.text);
  else if (rc.confirmed_at <= t) rcHtml = `<span class="rc-shown">${esc(rc.text)}</span> <small>（確認時點 ${esc(fmtTime(rc.confirmed_at))}）</small>`;
  else rcHtml = `<span class="rc-hidden">此時尚未確認根因（將於 ${esc(fmtTime(rc.confirmed_at))} 確認）</span>`;
  const L = (k, v, extra = "") => (v ? `<p class="layer"><b>${k}</b>${extra}${esc(brief(v))}</p>` : "");
  return `<li><article class="card ev${sim ? " sim" : ""}">
    <div class="ev-head"><time datetime="${esc(e.known_at)}">${esc(fmtTime(e.known_at))}</time>
      <span class="mono">${esc(e.Event_ID)}</span><strong>${esc(e.Event_Type_ZH || e.Event_Type_Code)}</strong>
      <span class="chip ${EVID_CLASS[ev] || ""}" title="證據來源">${esc(codeLabel(codeMap, "EVIDENCE_SOURCE", ev))}</span>
      ${e.Affected_Equipment_ID ? `<span class="chip">${esc(e.Affected_Equipment_ID)}</span>` : ""}</div>
    ${L("① 現象", e.Observation_ZH)}
    ${L("② 品質判定", e.Quality_Classification_ZH)}
    ${L("③ 當時懷疑", e.Suspected_Cause_ZH, e.Suspected_Cause_ZH && !e.Suspected_Cause_ZH.startsWith("—") ? '<span class="hyp">［假設］</span> ' : "")}
    ${L("處置", e.Action_ZH)}${L("驗證方式", e.Verification_Method_ZH)}
    <p class="layer"><b>④ 確認根因</b>${rcHtml}</p>
    ${e.Evidence_Note_ZH ? `<p class="layer"><b>證據說明</b><small>${esc(e.Evidence_Note_ZH)}</small></p>` : ""}
    ${e.Description_ZH ? `<p class="layer muted"><b>說明</b>${esc(e.Description_ZH)}</p>` : ""}
    ${sim ? `<p class="layer"><small>虛線框＝模擬事件紀錄（工程假設），沒有原始資料表。</small></p>` : ""}
  </article></li>`;
}
