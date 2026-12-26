// 產品追溯核心（W2-2）：工程分析模式（unit/ 頁）與面試展示模式（presentation/）共用，不得各自重寫。
// 規則：
//  * 只讀公開 JSON（tools/export_public_json.py 由 Excel V2 產生）；不補造 Excel 沒有的欄位。
//  * 粒度：fact_route＝1 件 × 1 次過站；fact_optical＝1 件 × 1 迴路 × 1 次量測；fact_loop＝1 件 × 1 迴路。
//    件數一律用唯一 Unit_ID 計算，不可用量測列數。
//  * 空值 ≠ 0：未量測、不適用、未知都以 null 表示，由畫面層顯示文字。
//  * SPC 管制點在 Excel 中沒有 Meas_ID：AL 管制圖的點＝該件「最後一次對準」4 迴路平均；DILCURE 的點＝該件 4 迴路 ΔIL_cure 平均。
//    這是推導關係（匯出驗收 D09 已逐點驗證 2,372 點），畫面必須標示「推導」。
import { loadJSON, loadTable } from "./core.js?v=b8fd4f3565";

export const STATIONS = ["S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08"];
export const LOOPS = ["LP-01", "LP-02", "LP-03", "LP-04"];
// 量測階段的顯示順序（工程時間順序）
export const STAGE_ORDER = [
  { key: "ALIGN|FIRST", zh: "首次對準", short: "首次對準" },
  { key: "ALIGN|REALIGN", zh: "重新對準（點膠前）", short: "重新對準" },
  { key: "POST_CURE|FIRST", zh: "固化後量測（S06）", short: "固化後" },
  { key: "FINAL|FIRST", zh: "最終首測（S07）", short: "最終首測" },
  { key: "FINAL|RETEST", zh: "確認重測（S07）", short: "確認重測" },
];

let core = null;
let detail = null;

/** 產品層與小型維度資料（首頁級大小，可立即用於搜尋與情境入口） */
export function loadCore() {
  if (!core) {
    core = Promise.all([loadTable("fact_unit"), loadTable("code_map"), loadJSON("meta")]).then(([units, codeMap, meta]) => {
      const U = new Map(units.map((u) => [u.Unit_ID, u]));
      return { units, U, codeMap, meta };
    });
  }
  return core;
}

const groupBy = (rows, key) => {
  const m = new Map();
  for (const r of rows) {
    const k = r[key];
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
};

/** 明細層（按需載入，同一頁只下載與解析一次；loadJSON 內部已快取） */
export function loadDetail(onProgress) {
  if (!detail) {
    const t0 = performance.now();
    const names = ["fact_route", "fact_optical", "fact_loop", "cure_batches", "materials", "hold_review", "spc_points", "spc_limits",
      "equipment", "stations", "events"];
    let done = 0;
    detail = Promise.all(names.map((n) => loadJSON(n).then((d) => { done++; if (onProgress) onProgress(done, names.length, n); return d; })))
      .then(async (docs) => {
        const t1 = performance.now();
        const D = Object.fromEntries(names.map((n, i) => [n, docs[i]]));
        const rows = (n) => {
          const cols = D[n].columns.map((c) => c.code);
          return D[n].rows.map((r) => { const o = {}; for (let i = 0; i < cols.length; i++) o[cols[i]] = r[i]; return o; });
        };
        const C = await loadCore();
        const route = rows("fact_route"), optical = rows("fact_optical"), loop = rows("fact_loop");
        const T = {
          ...C,
          route, optical, loop,
          routeBy: groupBy(route, "Unit_ID"), opticalBy: groupBy(optical, "Unit_ID"), loopBy: groupBy(loop, "Unit_ID"),
          measById: new Map(optical.map((m) => [m.Meas_ID, m])),
          batches: new Map(rows("cure_batches").map((b) => [b.Cure_Batch_ID, b])),
          materials: new Map(rows("materials").map((m) => [m.Material_Lot_ID, m])),
          holdReview: new Map(rows("hold_review").map((h) => [h.Unit_ID, h.Hold_Review_ZH])),
          spcBy: groupBy(rows("spc_points"), "Unit_ID"),
          spcPoints: rows("spc_points"),
          limits: new Map(rows("spc_limits").map((l) => [l.Chart_ID, l])),
          equipment: new Map(rows("equipment").map((e) => [e.Equipment_ID, e])),
          stations: new Map(rows("stations").map((s) => [s.Station_ID, s])),
          events: D.events.events,
          opticalRef: D.fact_optical.reference,
          timeBasisZh: D.fact_route.time_basis_zh,
          pairingRuleZh: D.fact_loop.pairing_rule_zh,
          timing: { fetchParseMs: t1 - t0, indexMs: 0 },
        };
        T.timing.indexMs = performance.now() - t1;
        return T;
      });
  }
  return detail;
}

const minutesBetween = (a, b) => (a && b ? (Date.parse(b) - Date.parse(a)) / 60000 : null);
const mean = (v) => { const x = v.filter((n) => n != null && isFinite(n)); return x.length ? x.reduce((s, n) => s + n, 0) / x.length : null; };

/** 單件產品完整履歷（純計算，不碰 DOM） */
export function unitHistory(T, id) {
  const u = T.U.get(id);
  if (!u) return null;
  const route = [...(T.routeBy.get(id) || [])].sort((a, b) => (a.Start_Time < b.Start_Time ? -1 : a.Start_Time > b.Start_Time ? 1 : a.Route_Seq - b.Route_Seq));
  const optical = [...(T.opticalBy.get(id) || [])].sort((a, b) => (a.Meas_Time < b.Meas_Time ? -1 : a.Meas_Time > b.Meas_Time ? 1 : a.Loop_ID < b.Loop_ID ? -1 : 1));
  const loops = [...(T.loopBy.get(id) || [])].sort((a, b) => (a.Loop_ID < b.Loop_ID ? -1 : 1));

  // ---- 八站：依實際過站紀錄；沒有紀錄的站＝未經過（前段判退直接跳到 S08）
  const stations = STATIONS.map((sid) => {
    const ops = route.filter((r) => r.Station_ID === sid);
    const st = T.stations.get(sid) || {};
    return {
      Station_ID: sid, name: st.Station_Name_ZH || sid, entered: ops.length > 0, ops,
      start: ops.length ? ops[0].Start_Time : null, end: ops.length ? ops[ops.length - 1].End_Time : null,
      unitOpMin: ops.filter((o) => o.Time_Basis_Code === "UNIT_OP").reduce((s, o) => s + (o.Duration_min || 0), 0),
      batchMin: ops.filter((o) => o.Time_Basis_Code === "BATCH_SHARED").reduce((s, o) => s + (o.Duration_min || 0), 0),
      waitMin: ops.reduce((s, o) => s + (o.Wait_Before_min || 0), 0),
      equipment: [...new Set(ops.map((o) => o.Equipment_ID).filter(Boolean))],
      results: ops.map((o) => o.Result_Code),
    };
  });
  const skipped = stations.filter((s) => !s.entered).map((s) => s.Station_ID);
  const rejectOp = route.find((r) => r.Result_Code === "REJECT");

  // ---- 光學：依 Stage × Test_Type 分組，每組應剛好 4 迴路
  const byStage = {};
  for (const m of optical) {
    const k = `${m.Stage_Code}|${m.Test_Type_Code}`;
    (byStage[k] = byStage[k] || []).push(m);
  }
  const stages = STAGE_ORDER.filter((s) => byStage[s.key]).map((s) => {
    const rows = LOOPS.map((lp) => byStage[s.key].find((m) => m.Loop_ID === lp) || null);
    const il = rows.map((m) => (m ? m.IL_dB : null));
    const worstIdx = il.reduce((k, v, i) => (v != null && (k < 0 || v > il[k]) ? i : k), -1);
    return { ...s, rows, il, mean: mean(il), worst: worstIdx >= 0 ? { loop: LOOPS[worstIdx], il: il[worstIdx] } : null,
      limit: rows.find(Boolean) ? rows.find(Boolean).Limit_dB : null, time: rows.find(Boolean) ? rows.find(Boolean).Meas_Time : null };
  });
  const stage = (k) => stages.find((s) => s.key === k) || null;

  // ---- 迴路層：首次對準／重新對準／最後一次對準／固化後／ΔIL_cure／最終首測／確認重測（配對依 fact_loop 的量測編號）
  const loopView = LOOPS.map((lp) => {
    const L = loops.find((x) => x.Loop_ID === lp) || null;
    const pick = (k) => { const s = stage(k); return s ? s.rows[LOOPS.indexOf(lp)] : null; };
    const af = L ? T.measById.get(L.Align_First_Meas_ID) : pick("ALIGN|FIRST");
    const al = L ? T.measById.get(L.Align_Final_Meas_ID) : null;
    const pc = L ? T.measById.get(L.PostCure_Meas_ID) : null;
    const ff = L ? T.measById.get(L.Final_Meas_ID) : null;
    const ra = pick("ALIGN|REALIGN"), rt = pick("FINAL|RETEST");
    return {
      Loop_ID: lp, loopRow: L,
      alignFirst: af || null, realign: ra || null, alignLast: al || null, postCure: pc || null, finalFirst: ff || null, retest: rt || null,
      dIL: L ? L.Delta_IL_Cure_dB : null, dFinalPost: L ? L.Delta_IL_Final_Post_dB : null,
      realignChange: ra && af ? ra.IL_dB - af.IL_dB : null,
      retestChange: rt && ff ? rt.IL_dB - ff.IL_dB : null,
    };
  });

  // ---- 固化與材料
  const batch = u.Cure_Batch_ID ? T.batches.get(u.Cure_Batch_ID) || null : null;
  const cureOp = route.find((r) => r.Operation_Code === "THERMAL_CURE") || null;
  const uvOp = route.find((r) => r.Operation_Code === "DISPENSE_UV") || null;
  const materials = [["PIC", u.PIC_Lot_ID], ["FAU", u.FAU_Lot_ID], ["ADHESIVE", u.ADH_Lot_ID]]
    .map(([t, lot]) => ({ type: t, lot, row: lot ? T.materials.get(lot) || null : null }));

  // ---- SPC：每張管制圖最多 1 點（匯出驗收 D09）；量測對應為推導
  const spc = (T.spcBy.get(id) || []).map((p) => {
    const L = T.limits.get(p.Chart_ID);
    const derived = p.Source_Stage_Code === "ALIGN"
      ? { kind: "ALIGN_LAST", meas: optical.filter((m) => m.Stage_Code === "ALIGN" && m.Last_Test_In_Stage_Flag === 1) }
      : { kind: "DIL_CURE", meas: loops.flatMap((l) => [T.measById.get(l.Align_Final_Meas_ID), T.measById.get(l.PostCure_Meas_ID)]).filter(Boolean) };
    const recomputed = p.Source_Stage_Code === "ALIGN" ? mean(derived.meas.map((m) => m.IL_dB)) : mean(loops.map((l) => l.Delta_IL_Cure_dB));
    const timeOk = p.Source_Stage_Code === "ALIGN"
      ? derived.meas.map((m) => m.Meas_Time).sort().slice(-1)[0] === p.Point_Time
      : loops.map((l) => l.PostCure_Meas_Time).sort().slice(-1)[0] === p.Point_Time;
    return { point: p, limits: L, derived, recomputed, matches: recomputed != null && Math.abs(recomputed - p.Value_dB) <= 1e-4 && timeOk };
  });

  // ---- 工程事件：直接關聯（追溯範圍旗標／材料批號）與「同設備、事件期間內作業」（僅供參考，不代表因果）
  const lots = new Set(materials.map((m) => m.lot).filter(Boolean));
  const events = [];
  for (const e of T.events) {
    if (e.Event_Group === "E01" && u.E01_Scope_Flag === 1) { events.push({ e, kind: "scope", why: "本產品屬 E01 追溯範圍（E01_Scope_Flag = 1）" }); continue; }
    if (e.Affected_Material_ID && lots.has(e.Affected_Material_ID)) { events.push({ e, kind: "material", why: `本產品使用材料批號 ${e.Affected_Material_ID}` }); continue; }
    if (e.Affected_Equipment_ID) {
      const t0 = e.Occurred_Time, t1 = e.Event_Close_Time || e.Occurred_Time;
      const op = route.find((r) => r.Equipment_ID === e.Affected_Equipment_ID && r.Start_Time <= t1 && r.End_Time >= t0);
      if (op) events.push({ e, kind: "overlap", why: `事件期間本產品正在 ${op.Equipment_ID} 作業（${op.Operation_Code}）；時間重疊不代表因果` });
    }
  }

  const entered7 = u.Entered_S07_Flag === 1;
  const cycleMin = minutesBetween(u.First_Op_Start_Time, u.Disposition_Time);
  return {
    id, unit: u, route, optical, loops, stations, skipped, rejectOp, stages, loopView, batch, cureOp, uvOp, materials, spc, events,
    hold: { review: T.holdReview.get(id) || null },
    flags: {
      frontReject: u.Entered_S04_Flag === 0, realign: u.Realign_Flag === 1, retest: u.Retest_Flag === 1, entered7,
      e01Scope: u.E01_Scope_Flag === 1, hold: u.Hold_Flag === 1, trial: u.Adhesive_Type === "ADH-B",
      firstPass: u.First_Pass_Flag === 1, stored: u.Store_Flag === 1, yShift: u.Align_Y_Shift_Obs_Flag === 1,
    },
    // 重測次數：未進入 S07 的產品 Excel 記為 0，但工程上是「不適用」（匯出驗收 D08）
    retestCount: entered7 ? u.Retest_Count : null,
    time: {
      cycleMin, unitOpMin: route.filter((r) => r.Time_Basis_Code === "UNIT_OP").reduce((s, r) => s + (r.Duration_min || 0), 0),
      batchMin: route.filter((r) => r.Time_Basis_Code === "BATCH_SHARED").reduce((s, r) => s + (r.Duration_min || 0), 0),
      waitMin: route.reduce((s, r) => s + (r.Wait_Before_min || 0), 0),
    },
    summary: {
      ops: route.length, meas: optical.length, loops: loops.length,
      ilFirstMean: stage("ALIGN|FIRST") ? stage("ALIGN|FIRST").mean : null,
      ilFinalMean: stage("FINAL|FIRST") ? stage("FINAL|FIRST").mean : null,
      worstFinal: stage("FINAL|FIRST") ? stage("FINAL|FIRST").worst : null,
      dILMean: mean(loopView.map((l) => l.dIL)),
    },
  };
}

/** 代表性工程情境：規則寫在程式中，產品一律由實際資料篩出（不寫死產品編號） */
export function scenarios(units, spcPoints = null) {
  const byId = [...units].sort((a, b) => (a.Unit_ID < b.Unit_ID ? -1 : 1));
  const first = (f) => byId.find(f) || null;
  const out = [
    { key: "normal", label: "正常合格", desc: "首測合格、無重工、非試驗材料、非 E01 範圍",
      u: first((x) => x.Store_Flag === 1 && x.First_Pass_Flag === 1 && x.Realign_Flag === 0 && x.Retest_Flag === 0 && x.E01_Scope_Flag === 0 && x.Adhesive_Type === "ADH-A") },
    { key: "realign", label: "重新對準", desc: "S04 任一迴路超出對準內控，點膠前重新對準", u: first((x) => x.Realign_Flag === 1) },
    { key: "retest", label: "確認重測", desc: "S07 首測有迴路超過規格，清潔接頭後確認重測", u: first((x) => x.Retest_Flag === 1 && x.Retest_Result_Code === "PASS_ARTIFACT") || first((x) => x.Retest_Flag === 1) },
    { key: "reject", label: "前段判退", desc: "S01–S03 判退，未進入 S04–S07", u: first((x) => x.Entered_S04_Flag === 0) },
    { key: "e01hold", label: "E01 實際隔離", desc: "E01 追溯範圍內、實際隔離後複判", u: first((x) => x.E01_Scope_Flag === 1 && x.Hold_Flag === 1 && x.Hold_Type_Code === "WIP_HOLD") || first((x) => x.E01_Scope_Flag === 1 && x.Hold_Flag === 1) },
    { key: "e01scrap", label: "E01 範圍・隔離前已報廢", desc: "E01 追溯範圍內，但隔離前已判不合格", u: first((x) => x.Hold_Type_Code === "SCOPE_SCRAPPED") },
    { key: "e02", label: "E02 試驗材料", desc: "使用 ADH-B 試驗黏著劑", u: first((x) => x.Adhesive_Type === "ADH-B") },
    { key: "scrap", label: "最終不合格報廢", desc: "進入 S07 但最終不合格", u: first((x) => x.Entered_S07_Flag === 1 && x.Final_Disposition_Code === "SCRAP" && x.E01_Scope_Flag === 0 && x.Realign_Flag === 0) || first((x) => x.Entered_S07_Flag === 1 && x.Final_Disposition_Code === "SCRAP") },
  ];
  if (spcPoints) {
    const sig = spcPoints.filter((p) => p.Chart_ID === "SPC-AL03-ALIGN" && p.SPC_Phase_Code === "MONITOR" && p.Rule1_Flag === 1)
      .sort((a, b) => (a.Point_Time < b.Point_Time ? -1 : 1))[0];
    if (sig) out.push({ key: "spc", label: "AL-03 首個規則 1 訊號", desc: `AL-03 監控期第一個超出 UCL 的管制點（${sig.Point_Time.slice(5, 16).replace("T", " ")}）`, u: units.find((x) => x.Unit_ID === sig.Unit_ID) || null });
  }
  return out.filter((s) => s.u).map((s) => ({ key: s.key, label: s.label, desc: s.desc, id: s.u.Unit_ID }));
}

/** 模糊搜尋：精確 → 前綴 → 包含（不分大小寫；可只輸入日期碼或流水號，例如 0715-03） */
export function searchUnits(units, q, n = 8) {
  const s = String(q || "").trim().toUpperCase().replace(/\s+/g, "");
  if (!s) return [];
  const ids = units.map((u) => u.Unit_ID);
  const exact = ids.filter((x) => x === s);
  const pre = ids.filter((x) => x !== s && (x.startsWith(s) || x.startsWith("U26" + s) || x.startsWith("U" + s)));
  const inc = ids.filter((x) => !exact.includes(x) && !pre.includes(x) && x.replace(/^U26/, "").includes(s.replace(/^U26/, "").replace(/^U/, "")));
  return [...exact, ...pre, ...inc].slice(0, n);
}
