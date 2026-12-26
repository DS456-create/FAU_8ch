// 產品追溯圖表（W2-2）：產品履歷頁與面試展示模式共用同一個繪圖函式，避免兩套畫法造成數值或標示不一致。
import { fmtNum, esc } from "./core.js?v=b8fd4f3565";
import { draw, extent } from "./charts.js?v=b8fd4f3565";
import { LOOPS } from "./trace.js?v=b8fd4f3565";

export const LP_CLS = { "LP-01": "s-lp1", "LP-02": "s-lp2", "LP-03": "s-lp3", "LP-04": "s-lp4" };
export const LP_VAR = { "LP-01": "var(--c-lp1)", "LP-02": "var(--c-lp2)", "LP-03": "var(--c-lp3)", "LP-04": "var(--c-lp4)" };
export const LP_SHAPE = { "LP-01": "circle", "LP-02": "square", "LP-03": "triangle", "LP-04": "diamond" };
export const LP_MARK = { "LP-01": "●", "LP-02": "■", "LP-03": "▲", "LP-04": "◆" };

/**
 * 四條迴路 × 各量測階段的插入損耗折線圖。
 * H＝trace.unitHistory() 的結果；spec＝規格上限；align＝S04 對準內控；onMeas({m, s}) 點選回呼。
 * 每個階段的判定門檻以短線段畫在該階段；超過門檻的點加紅圈（不只靠顏色）。
 * 回傳 measPts（點選索引 → 量測列）。
 */
export function drawLoopChart(el, H, { spec, align, onMeas, height = 330, margin, pointR = 4.2, labelSize = 11, xTickGap, width } = {}) {
  if (!H.stages.length) {
    el.innerHTML = `<p class="pending-box">無光學量測：產品在 ${esc(H.rejectOp ? H.rejectOp.Station_ID : "前段")} 判退，沒有進入主動對準與光學測試。</p>`;
    return [];
  }
  const S = H.stages;
  const measPts = [], points = [], deco = [], lines = [], labels = [];
  const allV = [align, spec];
  LOOPS.forEach((lp, li) => {
    const pts = [];
    S.forEach((s, si) => {
      const m = s.rows[li];
      if (!m) return;
      allV.push(m.IL_dB);
      const x = si + (li - 1.5) * 0.06;
      pts.push([x, m.IL_dB]);
      const over = s.limit != null && m.IL_dB > s.limit;
      if (over) deco.push({ x, y: m.IL_dB, shape: "circle", r: pointR * 2.1, cls: "s-bad", hollow: true, deco: true });
      points.push({ x, y: m.IL_dB, cls: LP_CLS[lp], shape: LP_SHAPE[lp], r: pointR, i: measPts.length, title: `${lp}｜${s.zh}｜${fmtNum(m.IL_dB)} dB${over ? `（超過 ${s.limit} dB）` : ""}` });
      measPts.push({ m, s });
    });
    lines.push({ pts, cls: LP_CLS[lp], width: 1.6 });
    const last = pts[pts.length - 1];
    if (last) labels.push({ x: last[0], y: last[1], text: lp, dx: 9, dy: 4, fill: LP_VAR[lp], bold: true, size: labelSize });
  });
  const seg = S.map((s, si) => ({ pts: [[si - 0.32, s.limit], [si + 0.32, s.limit]], cls: s.limit === align ? "s-warn" : "s-spec", width: 2, dash: true }));
  const [y0, y1] = extent(allV, 0.12);
  draw(el, {
    title: `${H.id} 四迴路插入損耗`, xDomain: [-0.5, S.length - 0.35], yDomain: [Math.max(0, y0), y1], yFormat: (v) => fmtNum(v, 2), yLabel: "插入損耗 IL（dB）",
    height, width, margin, xTickGap, xTicks: S.map((s, i) => ({ x: i, label: s.short })), lines: [...seg, ...lines], points: [...deco, ...points], labels,
    onPoint: onMeas ? (i) => onMeas(measPts[i]) : undefined,
  });
  return measPts;
}
