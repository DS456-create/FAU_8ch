// 工程事件摘要（E01 四步：訊號 → 停機隔離 → 根因與改善 → 監控結案）
// 工程分析模式（e01/ 頁）與面試展示模式（presentation/ C1）共用同一個函式：數字全部由公開資料即時計算，
// 文字取自事件紀錄（Excel V2 → events.json），不寫死數值、不另寫一套簡報計算。
import { by, byDays, vals, mean, sd, fpy } from "./kpi.js?v=b8fd4f3565";

export const E01_PERIODS = [["基準期", 1, 5], ["異常期", 6, 10], ["調查期", 11, 13], ["改善後", 14, 20]];

/** AL-03 首次對準（產品平均）各期統計 */
export function e01Periods(units) {
  const al3 = by(units, "Align_Equipment_ID", "AL-03");
  const st = (a, z) => { const v = vals(byDays(al3, a, z), "U_IL_Align_First"); return { n: v.length, m: mean(v), s: sd(v) }; };
  return { base: st(1, 5), abn: st(6, 10), imp: st(14, 20) };
}

/**
 * @returns {{periods, steps: Array<{key, time, title, cls, facts: Array<[string,string]>, note?: string}>, scope, held}}
 *   facts 為 [標籤, 內容] 純文字（呼叫端負責跳脫與排版）
 */
export function e01Story({ units, pts, lims, events, fmt }) {
  const { num, int, pct, time } = fmt;
  const md = (t) => (t ? `${+t.slice(5, 7)}/${+t.slice(8, 10)} ${t.slice(11, 16)}` : "—");
  const ev = (id) => events.find((e) => e.Event_ID === id) || {};
  const P = e01Periods(units);
  const L = lims.find((l) => l.Chart_ID === "SPC-AL03-ALIGN");
  const unitDay = new Map(units.map((u) => [u.Unit_ID, u.Input_Day_Seq]));

  // ① 監控期（工作日 6 起）首個 SPC 訊號（AL-03）。基準期 1–5 只用來建立界限，不計為監控訊號
  const al3pts = pts.filter((p) => p.Chart_ID === "SPC-AL03-ALIGN" && p.SPC_Phase_Code === "MONITOR").sort((a, b) => (a.Point_Time < b.Point_Time ? -1 : 1));
  const first = al3pts.find((p) => p.Signal_Flag === 1);
  const e1 = ev("EV-E01-01"), e2 = ev("EV-E01-02");
  const r1Upto = (t) => al3pts.filter((p) => p.Rule1_Flag === 1 && p.Point_Time <= t).length; // 截至某時點的規則 1 累積點數

  // ② 停機與隔離：追溯範圍（起點＝監控期首個規則 1 訊號日）
  const scope = units.filter((u) => u.E01_Scope_Flag === 1);
  const ht = (k) => scope.filter((u) => u.Hold_Type_Code === k).length;
  const held = scope.filter((u) => u.Hold_Flag === 1);
  const e3 = ev("EV-E01-03");

  // ③ 根因確認與改善措施
  const e4 = ev("EV-E01-04"), e6 = ev("EV-E01-06");
  const rc = e6.root_cause ? e6.root_cause.text.replace(/^確認：/, "") : "";
  const qc = String(e6.Quality_Classification_ZH || "");
  const symptomLink = qc.includes("；") ? qc.slice(qc.lastIndexOf("；") + 1) : "";
  const fix = String(e4.Action_ZH || "");

  // ④ 改善後監控（投入工作日 14–20）：平均、離散度、同期各設備 SPC 超界點、只 ADH-A 的 FPY
  const sig = (eq) => pts.filter((p) => p.Chart_ID === `SPC-${eq.replace("-", "")}-ALIGN` && p.SPC_Phase_Code === "MONITOR"
    && (unitDay.get(p.Unit_ID) || 0) >= 14 && (unitDay.get(p.Unit_ID) || 0) <= 20 && p.Rule1_Flag === 1).length;
  const fA = fpy(by(byDays(by(units, "Align_Equipment_ID", "AL-03"), 14, 20), "Adhesive_Type", "ADH-A"));
  const e7 = ev("EV-E01-07");

  const steps = [
    { key: "signal", time: e1.known_at, title: "監控期首個 SPC 訊號", cls: "warn", facts: [
      ["訊號", `${first.Unit_ID} 個別值 ${num(first.Value_dB)} dB > UCL ${num(L.UCL_dB)}（CL ${num(L.CL_dB)}，規則 1）`],
      ["時間", `量測 ${md(first.Point_Time)} → 發現 ${md(e1.known_at)}`],
      ["當時懷疑［假設］", String(e1.Suspected_Cause_ZH || "").replace(/^初步懷疑：/, "")],
      ["當時判斷", "只知道現象、不知道原因：SPC 訊號 ≠ 根因"],
    ].filter(([, v]) => v) },
    { key: "hold", time: e3.known_at, title: "停機與產品隔離", cls: "bad", facts: [
      ["處置", "AL-03 停機；追溯範圍起點＝監控期首個規則 1 訊號日（現場可觀察）"],
      ["追溯範圍", `${int(scope.length)} 件＝庫存隔離 ${ht("STOCK_HOLD")}＋在製品暫停 ${ht("WIP_HOLD")}＋隔離前已報廢 ${ht("SCOPE_SCRAPPED")}`],
      ["處置落差（待檢討）", `首個訊號 ${md(first.Point_Time)} → ${md(e2.known_at)} 累積 ${r1Upto(e2.known_at)} 點超界 → ${md(e3.known_at)} 停機（累積 ${r1Upto(e3.known_at)} 點）；未提早停機的原因沒有紀錄`],
      ["當時的症狀分類", String(e3.Quality_Classification_ZH || "")],
    ].filter(([, v]) => v) },
    { key: "root", time: e6.root_cause ? e6.root_cause.confirmed_at : e6.known_at, title: "根因確認與改善措施", cls: "ok", facts: [
      ["根因", rc],
      ["症狀 ≠ 根因", symptomLink],
      ["改善", fix],
      ["隔離品複判", `實際隔離 ${held.length} 件：合格入庫 ${held.filter((u) => u.Final_Disposition_Code === "STORE").length}、報廢 ${held.filter((u) => u.Final_Disposition_Code === "SCRAP").length}（依最終測試資料）`],
    ].filter(([, v]) => v) },
    { key: "close", time: e7.known_at, title: "改善後監控結案", cls: "ok", facts: [
      ["首次對準", `基準 ${num(P.base.m)} dB（SD ${num(P.base.s)}，n=${P.base.n}）→ 改善後 ${num(P.imp.m)} dB（SD ${num(P.imp.s)}，n=${P.imp.n}）`],
      ["同期超界點", `AL-03 ${sig("AL-03")}｜AL-01 ${sig("AL-01")}｜AL-02 ${sig("AL-02")}（規則 1，工作日 14–20）`],
      ["FPY（只 ADH-A）", `AL-03 ${pct(fA.value)}（${fA.numerator}/${fA.denominator}）`],
    ], note: "平均與離散度回到基準水準、超界點與其他設備同水準；只監控 7 個工作日，長期穩定性仍需持續 SPC。" },
  ];
  for (const s of steps) s.timeText = time(s.time);
  return { periods: P, steps, scope, held, firstSignal: first, limits: L };
}

/**
 * E01 圍堵範圍與口徑對帳：工程分析模式 e01/ 頁 ④⑤ 與面試展示模式 C4 共用（同一套計算，不另寫簡報版）。
 * 範圍起點＝監控期首個規則 1 訊號當日 08:00（停機當下現場可觀察），不是模擬器設定的異常起始時間。
 * 口徑對帳：投入日口徑（工作日 14–20，只 ADH-A）vs 結案事件時點口徑（只計結案當下已首測的產品）。
 */
export function e01Containment({ units, pts, events }) {
  const ev = (id) => events.find((e) => e.Event_ID === id) || {};
  const al3 = pts.filter((p) => p.Chart_ID === "SPC-AL03-ALIGN");
  const firstSig = al3.filter((p) => p.SPC_Phase_Code === "MONITOR" && p.Signal_Flag === 1).sort((a, b) => (a.Point_Time < b.Point_Time ? -1 : 1))[0];
  const baseOver = al3.filter((p) => p.SPC_Phase_Code === "BASELINE" && p.Rule1_Flag === 1);
  const scope = units.filter((u) => u.E01_Scope_Flag === 1);
  const ht = (k) => scope.filter((u) => u.Hold_Type_Code === k).length;
  const held = scope.filter((u) => u.Hold_Flag === 1);
  const wd14 = units.filter((u) => u.Input_Day_Seq === 14).map((u) => u.Input_Date).sort()[0];
  const tStart = `${wd14}T08:00:00`, tClose = ev("EV-E01-07").known_at;
  const recon = ["AL-01", "AL-02", "AL-03"].map((e) => ({
    eq: e,
    byInput: fpy(by(byDays(by(units, "Align_Equipment_ID", e), 14, 20), "Adhesive_Type", "ADH-A")),
    byEvent: fpy(units.filter((u) => u.Align_Equipment_ID === e && u.Adhesive_Type === "ADH-A" && u.First_Align_Start_Time >= tStart && u.First_Test_Time && u.First_Test_Time <= tClose)),
  }));
  return {
    firstSig, baseOver, scopeStart: `${firstSig.Point_Time.slice(0, 10)} 08:00`, stopAt: ev("EV-E01-03").known_at,
    scope, hold: { stock: ht("STOCK_HOLD"), wip: ht("WIP_HOLD"), scrapped: ht("SCOPE_SCRAPPED") },
    held, heldStore: held.filter((u) => u.Final_Disposition_Code === "STORE").length, heldScrap: held.filter((u) => u.Final_Disposition_Code === "SCRAP").length,
    tStart, tClose, recon,
  };
}
