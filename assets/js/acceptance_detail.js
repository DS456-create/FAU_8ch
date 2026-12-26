// 明細層網站端驗收（W2-1／W2-2）：在瀏覽器以公開 JSON 重算，與匯出程式 detail_checks()（Python）互相獨立。
// 不改動原有 230 項驗收（acceptance.js）；本檔另列 W 系列編號。
import { sum, realignRate, retestRate } from "./kpi.js?v=b8fd4f3565";
import { unitHistory, STATIONS } from "./trace.js?v=b8fd4f3565";

export function runDetailAcceptance(T, manifest, equipDaily) {
  const res = [];
  const chk = (id, label, got, exp, tol = 0) => {
    const ok = typeof exp === "boolean" ? got === exp : got != null && Math.abs(+got - +exp) <= tol;
    res.push({ id, label, got, exp, tol, ok });
  };
  const rowsOf = (n) => (manifest.files.find((f) => f.name === `${n}.json`) || {}).rows;
  const { units, route, optical, loop } = T;
  const batches = [...T.batches.values()], mats = [...T.materials.values()];
  // W01 列數＝manifest（匯出時已與 Excel 對帳）
  for (const [n, len] of [["fact_route", route.length], ["fact_optical", optical.length], ["fact_loop", loop.length], ["cure_batches", batches.length],
    ["materials", mats.length], ["hold_review", T.holdReview.size]]) chk("W01", `${n} 列數 = manifest`, len, rowsOf(n));
  // W02 主鍵唯一
  const uniq = (a, k) => new Set(a.map((r) => r[k])).size === a.length && a.every((r) => r[k] != null);
  chk("W02", "fact_route 主鍵唯一", uniq(route, "Process_Record_ID"), true);
  chk("W02", "fact_optical 主鍵唯一", uniq(optical, "Meas_ID"), true);
  chk("W02", "fact_loop 主鍵唯一", uniq(loop, "Loop_Key"), true);
  chk("W02", "cure_batches 主鍵唯一", uniq(batches, "Cure_Batch_ID"), true);
  // W03 外鍵
  const miss = (a, k, set) => a.filter((r) => r[k] != null && !set.has(r[k])).length;
  const R = new Set(route.map((r) => r.Process_Record_ID));
  chk("W03", "過站 → 產品（缺漏）", miss(route, "Unit_ID", T.U), 0);
  chk("W03", "量測 → 產品（缺漏）", miss(optical, "Unit_ID", T.U), 0);
  chk("W03", "量測 → 過站紀錄（缺漏）", miss(optical, "Process_Record_ID", R), 0);
  for (const c of ["Align_First_Meas_ID", "Align_Final_Meas_ID", "PostCure_Meas_ID", "Final_Meas_ID"]) chk("W03", `迴路 ${c} → 量測（缺漏）`, miss(loop, c, T.measById), 0);
  chk("W03", "產品固化批次 → cure_batches（缺漏）", miss(units, "Cure_Batch_ID", T.batches), 0);
  chk("W03", "產品材料批號 → materials（缺漏）", ["PIC_Lot_ID", "FAU_Lot_ID", "ADH_Lot_ID"].reduce((s, k) => s + miss(units, k, T.materials), 0), 0);
  // W04 粒度：每組 4 迴路；重工以唯一產品計
  const g = new Map();
  for (const m of optical) { const k = `${m.Unit_ID}|${m.Stage_Code}|${m.Test_Type_Code}|${m.Attempt_No}`; g.set(k, (g.get(k) || 0) + 1); }
  chk("W04", "每件 × 階段 × 類型 × 次數 = 4 筆（不符組數）", [...g.values()].filter((n) => n !== 4).length, 0);
  const uu = (tt) => new Set(optical.filter((m) => m.Test_Type_Code === tt).map((m) => m.Unit_ID)).size;
  chk("W04", `重新對準：${optical.filter((m) => m.Test_Type_Code === "REALIGN").length} 列量測 → 唯一產品 = K08 分子`, uu("REALIGN"), realignRate(units).numerator);
  chk("W04", `確認重測：${optical.filter((m) => m.Test_Type_Code === "RETEST").length} 列量測 → 唯一產品 = K04 分子`, uu("RETEST"), retestRate(units).numerator);
  // W05 產品層推導欄 = 由明細重算（證明 KPI 與明細同源）
  const meanBy = (rows, f) => { const m = new Map(); for (const r of rows) { const k = r.Unit_ID; const a = m.get(k) || [0, 0]; a[0] += f(r); a[1]++; m.set(k, a); } return new Map([...m].map(([k, [s, n]]) => [k, s / n])); };
  const maxDiff = (mp, col) => Math.max(...units.filter((u) => u[col] != null).map((u) => Math.abs((mp.get(u.Unit_ID) ?? NaN) - u[col])));
  chk("W05", "U_IL_Align_First = 首次對準 4 迴路平均（最大差）", maxDiff(meanBy(optical.filter((m) => m.Stage_Code === "ALIGN" && m.First_Test_Flag === 1), (m) => m.IL_dB), "U_IL_Align_First"), 0, 1e-9);
  chk("W05", "U_IL_Align_Last = 最後一次對準 4 迴路平均（最大差）", maxDiff(meanBy(optical.filter((m) => m.Stage_Code === "ALIGN" && m.Last_Test_In_Stage_Flag === 1), (m) => m.IL_dB), "U_IL_Align_Last"), 0, 1e-9);
  chk("W05", "U_IL_Final_First = 最終首測 4 迴路平均（最大差）", maxDiff(meanBy(optical.filter((m) => m.Stage_Code === "FINAL" && m.First_Test_Flag === 1), (m) => m.IL_dB), "U_IL_Final_First"), 0, 1e-9);
  chk("W05", "U_DIL_Cure = 4 迴路 ΔIL_cure 平均（最大差）", maxDiff(meanBy(loop, (l) => l.Delta_IL_Cure_dB), "U_DIL_Cure"), 0, 1e-9);
  // W06 固化配對
  let bad = 0, d = 0;
  for (const l of loop) {
    const a = T.measById.get(l.Align_Final_Meas_ID), p = T.measById.get(l.PostCure_Meas_ID);
    if (!(a && p && a.Stage_Code === "ALIGN" && a.Last_Test_In_Stage_Flag === 1 && p.Stage_Code === "POST_CURE" && a.Loop_ID === l.Loop_ID && p.Loop_ID === l.Loop_ID && a.Unit_ID === l.Unit_ID)) bad++;
    else d = Math.max(d, Math.abs(p.IL_dB - a.IL_dB - l.Delta_IL_Cure_dB));
  }
  chk("W06", "配對量測：同件同迴路、最後一次對準 → 固化後（不符筆數）", bad, 0);
  chk("W06", "ΔIL_cure = 固化後 − 最後一次對準（最大差，3 位小數）", d, 0, 1.5e-3);
  // W07 批次共用時間
  const th = route.filter((r) => r.Operation_Code === "THERMAL_CURE");
  chk("W07", "熱固化全部為批次共用、不計入設備工時", th.every((r) => r.Time_Basis_Code === "BATCH_SHARED" && r.Equip_Busy_Count_Flag === 0), true);
  const cnt = new Map(); for (const u of units) if (u.Cure_Batch_ID) cnt.set(u.Cure_Batch_ID, (cnt.get(u.Cure_Batch_ID) || 0) + 1);
  chk("W07", "批次件數 = 該批產品數（不符批數）", batches.filter((b) => cnt.get(b.Cure_Batch_ID) !== b.Batch_Units).length, 0);
  const ovBusy = sum(equipDaily.filter((r) => r.Equipment_ID.startsWith("OV")), (r) => r.Busy_min);
  chk("W07", "烘烤爐占用 = Σ批次占用（一批算一次）", sum(batches, (b) => b.Oven_Occupied_min), ovBusy, 0.1);
  chk("W07", "陷阱值：Σ產品在爐時間（不可當設備工時）", sum(th, (r) => r.Duration_min), sum(batches, (b) => b.Unit_Process_min_Sum), 0.1);
  // W08 SPC 點 → 量測（推導）
  let spcBad = 0;
  const t0 = performance.now();
  const H = units.map((u) => unitHistory(T, u.Unit_ID));
  const tAll = performance.now() - t0;
  for (const h of H) for (const s of h.spc) if (!s.matches) spcBad++;
  chk("W08", `全部 ${T.spcPoints.length} 個 SPC 管制點可推導對應量測且重算吻合（不吻合點數）`, spcBad, 0);
  chk("W08", "每件產品在每張管制圖最多 1 點", Math.max(...H.map((h) => { const c = new Map(); h.spc.forEach((s) => c.set(s.point.Chart_ID, (c.get(s.point.Chart_ID) || 0) + 1)); return Math.max(0, ...c.values()); })), 1);
  // W09 全部產品可查詢、路徑正確、空值處理
  chk("W09", "全部產品可建立完整履歷", H.filter(Boolean).length, units.length);
  chk("W09", "每件產品都有 S01 與 S08 紀錄（缺少件數）", H.filter((h) => !h.stations[0].entered || !h.stations[7].entered).length, 0);
  const rej = H.filter((h) => h.flags.frontReject);
  chk("W09", "前段判退產品：S04–S07 全部未經過、無量測（不符件數）", rej.filter((h) => !["S04", "S05", "S06", "S07"].every((s) => h.skipped.includes(s)) || h.optical.length).length, 0);
  chk("W09", "未進入 S07 的產品重測次數顯示「不適用」（retestCount = null 件數）", H.filter((h) => h.retestCount == null).length, sum(units, (u) => (u.Entered_S07_Flag === 1 ? 0 : 1)));
  chk("W09", "XY 估計只出現在 S04 對準量測（其他階段非空筆數）", optical.filter((m) => m.Stage_Code !== "ALIGN" && m.X_In_Est_um != null).length, 0);
  chk("W09", "八站定義", STATIONS.length, 8);
  // W10 AL-03 管制圖監控期訊號（旗標去重，直接讀 Excel 判定）
  const a3 = T.spcPoints.filter((p) => p.Chart_ID === "SPC-AL03-ALIGN" && p.SPC_Phase_Code === "MONITOR");
  chk("W10", "AL-03 監控期管制點數", a3.length, 264);
  chk("W10", "AL-03 監控期 Signal_Flag 合計（規則1 或 規則2，以點去重）", sum(a3, (p) => p.Signal_Flag), sum(a3, (p) => (p.Rule1_Flag || p.Rule2_Flag ? 1 : 0)));
  return { res, timing: { unitHistoryAllMs: tAll, perUnitMs: tAll / units.length } };
}
