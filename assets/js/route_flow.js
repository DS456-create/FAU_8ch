// 產品流向圖：八站主流程＋前段判退分支（直接進入 S08）＋重工迴圈（S04 重新對準、S07 確認重測）。
// 製程頁（工程分析模式）與面試展示模式 A2 共用同一個繪圖函式；件數全部取自 station_flow.json（唯一產品數），
// 「筆紀錄」為過站紀錄數，兩者分開標示。
import { esc, fmtInt } from "./core.js?v=b8fd4f3565";

const W = 1500, GAP = 36, PADX = 10;
const BW = (W - 2 * PADX - 7 * GAP) / 8;
const Y0 = 112, BH = 200;

function splitName(s) {
  if (s.length <= 6) return [s];
  const k = Math.ceil(s.length / 2);
  return [s.slice(0, k), s.slice(k)];
}

/**
 * @param {HTMLElement} el
 * @param {{stations: object[], flowDoc: object, sel?: string, onSelect?: (id:string)=>void}} o
 */
export function routeFlow(el, { stations, flowDoc, sel = null, onSelect = null }) {
  const flow = Object.fromEntries(flowDoc.stations.map((s) => [s.Station_ID, s]));
  const st = [...stations].sort((a, b) => a.Route_Seq - b.Route_Seq);
  const rejects = (sid) => flow[sid].by_operation_result.filter((x) => x.Result_Code === "REJECT").reduce((s, x) => s + x.units, 0);
  const x0 = (i) => PADX + i * (BW + GAP), cx = (i) => x0(i) + BW / 2;
  const idx = (sid) => st.findIndex((s) => s.Station_ID === sid);
  const uid = `rf${Math.random().toString(36).slice(2, 8)}`;
  const rejSt = st.filter((s) => rejects(s.Station_ID) > 0);
  const rejTotal = rejSt.reduce((n, s) => n + rejects(s.Station_ID), 0);
  const yR = Y0 + BH + 58, H = yR + 62;
  const i08 = idx("S08");

  const boxes = st.map((s, i) => {
    const f = flow[s.Station_ID];
    const nm = splitName(s.Station_Name_ZH);
    const key = ["S04", "S05", "S07"].includes(s.Station_ID);
    return `<g data-id="${esc(s.Station_ID)}"${s.Station_ID === sel ? ' class="sel"' : ""}><title>${esc(s.Station_ID)} ${esc(s.Station_Name_ZH)}：${fmtInt(f.units_in)} 件進站、${fmtInt(f.records)} 筆過站紀錄</title>
      <rect class="rf-box${key ? " key" : ""}" x="${x0(i)}" y="${Y0}" width="${BW}" height="${BH}" rx="14"/>
      <text class="rf-sid" x="${x0(i) + 14}" y="${Y0 + 34}" font-size="23">${esc(s.Station_ID)}</text>
      ${nm.map((t, k) => `<text class="rf-nm" x="${x0(i) + 14}" y="${Y0 + 66 + k * 25}" font-size="20">${esc(t)}</text>`).join("")}
      <text class="rf-n" x="${x0(i) + 14}" y="${Y0 + 152}" font-size="30">${fmtInt(f.units_in)}<tspan font-size="17" dx="4">件</tspan></text>
      <text class="rf-sub" x="${x0(i) + 14}" y="${Y0 + 180}" font-size="16">${fmtInt(f.records)} 筆紀錄</text></g>`;
  }).join("");

  const arrows = st.slice(0, -1).map((s, i) =>
    `<line class="rf-main" x1="${x0(i) + BW + 3}" y1="${Y0 + BH / 2}" x2="${x0(i + 1) - 9}" y2="${Y0 + BH / 2}" marker-end="url(#${uid}-m)"/>`).join("");

  const loop = (sid, top, label) => {
    const i = idx(sid);
    if (i < 0) return "";
    const c = cx(i);
    return `<path class="rf-loop" d="M ${c - 34} ${Y0} C ${c - 34} ${Y0 - 62}, ${c + 34} ${Y0 - 62}, ${c + 34} ${Y0 - 7}" marker-end="url(#${uid}-l)"/>
      <text class="rf-sub" x="${c}" y="${Y0 - 80}" font-size="16" text-anchor="middle">${esc(top)}</text>
      <text class="rf-loop-t" x="${c}" y="${Y0 - 56}" font-size="20" text-anchor="middle" dy="-4">${esc(label)}</text>`;
  };

  const rej = rejSt.length ? `${rejSt.map((s) => {
      const c = cx(idx(s.Station_ID));
      return `<line class="rf-rej" x1="${c}" y1="${Y0 + BH}" x2="${c}" y2="${yR}"/>
        <text class="rf-rej-t" x="${c + 8}" y="${Y0 + BH + 34}" font-size="17">判退 ${fmtInt(rejects(s.Station_ID))}</text>`;
    }).join("")}
    <polyline class="rf-rej" points="${cx(idx(rejSt[0].Station_ID))},${yR} ${cx(i08)},${yR} ${cx(i08)},${Y0 + BH + 9}" marker-end="url(#${uid}-r)"/>
    <text class="rf-rej-t" x="${(cx(idx("S04")) + cx(idx("S07"))) / 2}" y="${yR + 36}" font-size="20" text-anchor="middle">前段判退 ${fmtInt(rejTotal)} 件直接進入 S08 處置：沒有 S04–S07 過站紀錄、沒有光學量測</text>` : "";

  const label = `產品流向：${st.map((s) => `${s.Station_ID} ${fmtInt(flow[s.Station_ID].units_in)} 件`).join("、")}；前段判退 ${rejTotal} 件直接進入 S08；S04 重新對準 ${flowDoc.rework.realign_units} 件、S07 確認重測 ${flowDoc.rework.retest_units} 件。`;
  el.innerHTML = `<svg class="route-flow" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
    <defs>${[["m", "ah-main"], ["r", "ah-rej"], ["l", "ah-loop"]].map(([k, c]) =>
      `<marker id="${uid}-${k}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path class="${c}" d="M0,0 L10,5 L0,10 z"/></marker>`).join("")}</defs>
    ${arrows}${loop("S04", "點膠前（膠未固化）", `↻ 重新對準 ${fmtInt(flowDoc.rework.realign_units)} 件`)}${loop("S07", "已固化，不能重對", `↻ 確認重測 ${fmtInt(flowDoc.rework.retest_units)} 件`)}
    ${rej}${boxes}</svg>`;
  el.dataset.rejected = String(rejTotal);
  if (onSelect) el.querySelectorAll("g[data-id]").forEach((g) => g.addEventListener("click", () => onSelect(g.dataset.id)));
  return { rejected: rejTotal };
}
