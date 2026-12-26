// 網站端驗收：以公開 JSON 在瀏覽器重算共同驗收案例（KPI_ACCEPTANCE_TESTS），與 kpi_expected.json 比對。
// 案例與容許誤差逐條對應 tools/export_public_json.py 的 acceptance()；兩邊結果必須一致。
import { bundle, vals, mean, sd, median, quantile, sum, fpy, ratio, by, byDays } from "./kpi.js?v=b8fd4f3565";

export function runAcceptance({ units, points, limits, equipDaily, calendar, expected }) {
  const E = expected.results;
  const res = [];
  const chk = (id, label, got, exp, tol) => {
    const ok = (got == null && exp == null) || (got != null && exp != null && Math.abs(+got - +exp) <= tol);
    res.push({ id, label, got, exp, tol, ok });
  };
  const cmpBundle = (id, tag, b, e, ids = {}) => {
    const I = (k) => ids[k] || id;
    chk(I("units"), `${tag} 產品數`, b.units, e.units, 0);
    chk(I("fpy"), `${tag} FPY 分子`, b.fpy.numerator, e.fpy.numerator, 0);
    chk(I("fpy"), `${tag} FPY 分母`, b.fpy.denominator, e.fpy.denominator, 0);
    chk(I("fpy"), `${tag} FPY`, b.fpy.value, e.fpy.value, 1e-4);
    chk(I("fy"), `${tag} 最終入庫良率`, b.finalYield.value, e.final_yield.value, 1e-4);
    chk(I("il1"), `${tag} 首次對準損耗`, b.ilFirst, e.il_align_first.value, 5e-4);
    chk(I("ilL"), `${tag} 最後一次對準損耗`, b.ilLast, e.il_align_last.value, 5e-4);
    chk(I("ilF"), `${tag} 最終首測損耗`, b.ilFinal, e.il_final_first.value, 5e-4);
    chk(I("re"), `${tag} 重新對準率`, b.realign.value, e.realign_rate.value, 1e-4);
    chk(I("dil"), `${tag} ΔIL_cure`, b.dil, e.dil_cure.value, 5e-4);
  };

  cmpBundle("AT-A01", "全部資料", bundle(units), E.A01_all,
    { units: "AT-A01", fpy: "AT-A02", fy: "AT-A03", il1: "AT-A04", ilL: "AT-A05", re: "AT-A06", dil: "AT-A07", ilF: "AT-A08" });
  chk("AT-A13", "確認重測產品", sum(units, (u) => u.Retest_Flag || 0), E.A02_rowcount_trap.retest_units, 0);
  for (const [k, n] of Object.entries(E.A06_status.hold_type)) chk("AT-A17", `隔離類型 ${k}`, units.filter((u) => u.Hold_Type_Code === k).length, n, 0);
  chk("AT-A17", "實際隔離", sum(units, (u) => u.Hold_Flag || 0), E.A06_status.hold_flag_sum, 0);
  chk("AT-A17", "E01 追溯範圍", sum(units, (u) => u.E01_Scope_Flag || 0), E.A06_status.e01_scope, 0);
  chk("AT-A18", "可觀察 Y 偏移旗標", sum(units, (u) => u.Align_Y_Shift_Obs_Flag || 0), E.A06_status.y_shift_obs_units, 0);
  const c7 = E.A07_cycle_time, ct = vals(units, "Cycle_Time_hr");
  chk("AT-A20", "Cycle Time 平均", mean(ct), c7.all.mean, 0.1);
  chk("AT-A20", "Cycle Time 中位數", median(ct), c7.all.median, 0.1);
  chk("AT-A20", "Cycle Time P90", quantile(ct, 0.9), c7.p90_all, 0.1);
  chk("AT-A21", "入庫件 Cycle Time 中位數", median(vals(units.filter((u) => u.Status_Code === "STORED"), "Cycle_Time_hr")), c7.stored.median, 0.1);
  chk("AT-A22", "UV 等待中位數", median(vals(units, "UV_To_Cure_Wait_min")), c7.uv_wait.median, 0.1);
  chk("AT-A22", "UV 等待 > 120 分鐘", sum(units, (u) => u.Long_UV_Wait_Flag || 0), c7.uv_wait_long_units, 0);
  for (const [e, v] of Object.entries(E.A08_equipment.by_equipment)) {
    const x = equipDaily.filter((r) => r.Equipment_ID === e);
    const busy = sum(x, (r) => r.Busy_min), av = sum(x, (r) => r.Available_min);
    chk("AT-A23", `${e} 占用分鐘`, busy, v.Busy_min, 0.1);
    chk("AT-A23", `${e} 稼動率`, av ? busy / av : null, v.Utilization, 1e-4);
  }
  const ov = equipDaily.filter((r) => r.Equipment_ID.startsWith("OV"));
  chk("AT-A24", "烘烤爐占用（批次）", sum(ov, (r) => r.Busy_min), E.A08_equipment.oven_busy_from_batches, 0.1);
  chk("AT-A24", "陷阱值：產品在爐時間加總", sum(ov, (r) => r.Unit_Process_min_Sum), E.A08_equipment.oven_naive_route_sum, 0.1);
  for (const [cid, v] of Object.entries(E.A09_spc.charts)) {
    const L = limits.find((l) => l.Chart_ID === cid);
    const p = points.filter((x) => x.Chart_ID === cid && x.SPC_Phase_Code === "MONITOR");
    chk("AT-A27", `${cid} UCL`, L.UCL_dB, v.UCL, 5e-4);
    chk("AT-A27", `${cid} 監控期訊號`, sum(p, (x) => x.Signal_Flag || 0), v.monitor_signals, 0);
    chk("AT-A27", `${cid} CL`, L.CL_dB, v.CL, 5e-4);
    chk("AT-A27", `${cid} LCL`, L.LCL_dB, v.LCL, 5e-4);
    chk("AT-A27", `${cid} 基準樣本`, L.Baseline_N, v.baseline_n, 0);
    chk("AT-A27", `${cid} 監控期規則1`, sum(p, (x) => x.Rule1_Flag || 0), v.monitor_rule1, 0);
    chk("AT-A27", `${cid} 監控期規則2`, sum(p, (x) => x.Rule2_Flag || 0), v.monitor_rule2, 0);
  }
  // AT-A28：AL-03 管制圖依點日期所屬工作日分期的訊號數
  const wd = Object.fromEntries(calendar.map((d) => [d.Date, d.Workday_Seq]));
  const a3 = points.filter((x) => x.Chart_ID === "SPC-AL03-ALIGN");
  for (const [key, n] of Object.entries(E.A09_spc.al03_signals_by_point_phase)) {
    const [, lo, hi] = key.match(/\((\d+)-(\d+)\)/).map(Number);
    chk("AT-A28", `AL-03 ${key} 訊號`, sum(a3.filter((x) => { const w = wd[x.Point_Time.slice(0, 10)]; return w >= lo && w <= hi; }), (x) => x.Signal_Flag || 0), n, 0);
  }
  // AT-A14：ΔIL_cure 產品層標準差
  chk("AT-A14", "ΔIL_cure 產品層 SD", sd(vals(units, "U_DIL_Cure")), E.A05_unit_vs_loop_mean.dil_unit_sd, 5e-4);
  cmpBundle("AT-D01", "投入日 07/08", bundle(units.filter((u) => u.Input_Date === "2026-07-08")), E.D01_input_0708);
  cmpBundle("AT-D02", "投入工作日 6–10", bundle(byDays(units, 6, 10)), E.D02_input_wd6_10);
  const t = units.filter((u) => u.First_Test_Date && u.First_Test_Date >= "2026-07-08" && u.First_Test_Date <= "2026-07-14");
  const ft = fpy(t);
  chk("AT-D03", "測試日口徑 FPY 分母", ft.denominator, E.D03_testdate_0708_0714.fpy.denominator, 0);
  chk("AT-D03", "測試日口徑 FPY", ft.value, E.D03_testdate_0708_0714.fpy.value, 1e-4);
  for (const [e, v] of Object.entries(E.E01_by_aligner)) cmpBundle("AT-E01", e, bundle(by(units, "Align_Equipment_ID", e)), v);
  for (const [key, v] of Object.entries(E.E02_aligner_by_phase)) {
    const [e, ph] = key.split("|");
    const [, a, b] = ph.match(/\((\d+)-(\d+)\)/).map(Number);
    const x = byDays(by(units, "Align_Equipment_ID", e), a, b);
    const s = vals(x, "U_IL_Align_First");
    chk("AT-E02", `${e} ${ph} 件數`, s.length, v.unit_first_align.n, 0);
    chk("AT-E02", `${e} ${ph} 平均`, mean(s), v.unit_first_align.mean, 5e-4);
    chk("AT-E02", `${e} ${ph} SD`, sd(s), v.unit_first_align.sd, 5e-4);
    chk("AT-E02", `${e} ${ph} FPY(ADH-A)`, fpy(by(x, "Adhesive_Type", "ADH-A")).value, v.fpy_adh_a_only.value, 1e-4);
  }
  for (const a of ["ADH-A", "ADH-B"]) {
    const x = by(byDays(units, 15, 17), "Adhesive_Type", a);
    const s = vals(x, "U_DIL_Cure"), v = E.M02_trial_wd15_17[a];
    chk("AT-M02", `${a} n`, s.length, v.unit_dil.n, 0);
    chk("AT-M02", `${a} ΔIL_cure 產品平均`, mean(s), v.unit_dil.mean, 5e-4);
    chk("AT-M02", `${a} ΔIL_cure 產品 SD`, sd(s), v.unit_dil.sd, 5e-4);
    chk("AT-M02", `${a} 最後一次對準`, mean(vals(x, "U_IL_Align_Last")), v.unit_last_align.mean, 5e-4);
    chk("AT-M02", `${a} FPY`, fpy(x).value, v.fpy.value, 1e-4);
    for (const [e, sv] of Object.entries(v.by_aligner_unit_dil)) {
      const s2 = vals(by(x, "Align_Equipment_ID", e), "U_DIL_Cure");
      chk("AT-M02", `${a} × ${e} n`, s2.length, sv.n, 0);
      chk("AT-M02", `${a} × ${e} ΔIL_cure 產品平均`, mean(s2), sv.mean, 5e-4);
    }
  }
  const c1 = byDays(by(units, "Align_Equipment_ID", "AL-03"), 6, 10);
  cmpBundle("AT-C01", "AL-03 × 工作日 6–10", bundle(c1), E.C01_al03_wd6_10);
  chk("AT-C01", "AL-03 異常期 Y 偏移旗標", sum(c1, (u) => u.Align_Y_Shift_Obs_Flag || 0), E.C01_al03_wd6_10.y_shift_obs_units, 0);
  chk("AT-C01", "AL-03 異常期 CURE_SHIFT", c1.filter((u) => u.First_Fail_Reason_Code === "CURE_SHIFT").length, E.C01_al03_wd6_10.cure_shift_fail_units, 0);
  cmpBundle("AT-C02", "AL-03 × 工作日 14–20 × 只 ADH-A", bundle(by(byDays(by(units, "Align_Equipment_ID", "AL-03"), 14, 20), "Adhesive_Type", "ADH-A")), E.C02_al03_wd14_20_adhA);
  for (const [e, v] of Object.entries(E.C04_event_basis_adhA)) {
    const x = units.filter((u) => u.Align_Equipment_ID === e && u.First_Align_Start_Time >= "2026-07-20T08:00:00" &&
      u.First_Test_Time && u.First_Test_Time <= "2026-07-28T17:00:00" && u.Adhesive_Type === "ADH-A");
    chk("AT-C04", `${e} 事件時點口徑分母`, sum(x, (u) => u.Entered_S07_Flag || 0), v.denominator, 0);
  }
  return res;
}
