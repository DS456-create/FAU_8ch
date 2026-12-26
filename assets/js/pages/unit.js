// 產品履歷頁（W2-2）：資料與計算全部來自共用模組 trace.js；本檔只負責畫面。
import { boot, esc, fmtTime, fmtNum, fmtInt, codeLabel, url, onResize, loadTable } from "../core.js?v=b8fd4f3565";
import { draw, gantt, extent } from "../charts.js?v=b8fd4f3565";
import { mean, vals } from "../kpi.js?v=b8fd4f3565";
import { loadCore, loadDetail, unitHistory, scenarios, searchUnits, LOOPS } from "../trace.js?v=b8fd4f3565";
import { safeFrom } from "../context.js?v=b8fd4f3565";
import { LP_CLS, LP_VAR, LP_MARK, drawLoopChart as drawLoops } from "../trace_charts.js?v=b8fd4f3565";
const $ = (id) => document.getElementById(id);
const dB = (v, d = 3) => (v == null || !isFinite(v) ? "—" : `${fmtNum(v, d)}`);
const na = (txt, why) => `<span class="v-na" title="${esc(why || "")}">${esc(txt)}</span>`;

boot(async () => {
  const C = await loadCore();
  const L = (t, c) => (c == null ? "—" : codeLabel(C.codeMap, t, c));
  $("n-units").textContent = fmtInt(C.units.length);
  $("ids").innerHTML = C.units.map((u) => `<option value="${esc(u.Unit_ID)}">`).join("");

  // ---- 返回原分析情境（只接受站內相對路徑）
  const q0 = new URLSearchParams(location.search);
  const from = safeFrom(q0.get("from"));
  const fromLabel = q0.get("fromLabel") || "上一頁";
  if (from) { const b = $("back"); b.href = url(from); b.textContent = `← 返回：${fromLabel}`; b.hidden = false; }
  const hrefFor = (id) => { const q = new URLSearchParams({ id }); if (from) { q.set("from", from); q.set("fromLabel", fromLabel); } return `?${q}`; };

  $("load").textContent = "載入明細資料中（過站、光學量測、迴路配對、固化批次、材料、SPC）…";
  const T = await loadDetail((d, n, name) => { $("load").textContent = `載入明細資料中… ${d}/${n}（${name}）`; });
  const params = Object.fromEntries((await loadTable("params_public")).map((p) => [p.Param_Code, p.Value_Num]));
  const SPEC = C.meta.spec_limit_dB, ALIM = C.meta.realign_limit_dB;
  const scen = scenarios(C.units, T.spcPoints);
  $("scen").innerHTML = `<span class="lbl">代表性情境：</span>` + scen.map((s) => `<a href="${hrefFor(s.id)}" data-id="${esc(s.id)}" title="${esc(s.desc)}｜${esc(s.id)}">${esc(s.label)}</a>`).join("");
  $("scen").addEventListener("click", (e) => { const a = e.target.closest("a[data-id]"); if (!a) return; e.preventDefault(); go(a.dataset.id); });
  // 全體產品參考值（同一份 fact_unit，與品質頁使用相同的 KPI 函式）
  const fleetDil = (adh) => mean(vals(C.units.filter((u) => !adh || u.Adhesive_Type === adh), "U_DIL_Cure"));

  let H = null;
  function go(id, push = true) {
    if (push) history.pushState({ id }, "", hrefFor(id));
    show(id);
  }
  window.addEventListener("popstate", () => show(new URLSearchParams(location.search).get("id") || scen[0].id));

  $("search").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = $("q").value.trim().toUpperCase();
    const hits = searchUnits(C.units, v, 12);
    const sg = $("suggest");
    if (hits.length === 1 || hits[0] === v) { sg.hidden = true; go(hits[0]); return; }
    sg.hidden = false;
    sg.innerHTML = hits.length ? `<span class="mini-note">找到 ${hits.length} 件候選：</span>` + hits.map((h) => `<button type="button" data-id="${h}">${h}</button>`).join("")
      : `<span class="v-bad">找不到「${esc(v)}」。</span><span class="mini-note">產品編號格式：U26MMDD-NNN（例如 U260715-003）。</span>`;
  });
  $("suggest").addEventListener("click", (e) => { const b = e.target.closest("button[data-id]"); if (b) { $("suggest").hidden = true; go(b.dataset.id); } });

  function show(id) {
    H = unitHistory(T, id);
    $("load").hidden = !!H;
    $("view").hidden = !H;
    document.querySelectorAll("#scen a").forEach((a) => a.setAttribute("aria-current", String(a.dataset.id === id)));
    if (!H) { $("load").hidden = false; $("load").innerHTML = `<span class="v-bad">找不到產品「${esc(id)}」。</span>請用上方搜尋或代表性情境選擇產品。`; return; }
    $("q").value = id;
    document.title = `${id}｜產品履歷｜FAU 工程作品集`;
    renderHead(); renderFlow(); renderLoops(); renderDil(); renderLoopTable(); renderSpc(); renderEvents(); renderRaw();
    drawAll();
    window.__unitView = viewModel(H);
    document.documentElement.dataset.unit = id;
  }
  function drawAll() { if (!H) return; drawGantt(); drawLoopChart(); drawDilChart(); drawSpcMini(); }

  // ---------------------------------------------------------------- 摘要
  function renderHead() {
    const u = H.unit, f = H.flags;
    const disp = { STORE: ["ok", "合格入庫"], SCRAP: ["bad", "報廢"], RTV: ["bad", "退回供應商"] }[u.Final_Disposition_Code] || ["na", u.Final_Disposition_Code];
    const ft = !f.entered7 ? ["na", "未進入 S07 首測"] : f.firstPass ? ["ok", "首測合格"] : ["bad", "首測不合格"];
    const tags = [
      f.frontReject && `<span class="badge bad">✕ 前段判退</span>`,
      f.realign && `<span class="badge warn">↻ 重新對準</span>`,
      f.retest && `<span class="badge warn">↺ 確認重測：${esc(L("RETEST_RESULT", u.Retest_Result_Code))}</span>`,
      f.e01Scope && `<span class="badge warn">E01 追溯範圍</span>`,
      f.hold && `<span class="badge warn">實際隔離：${esc(L("HOLD_TYPE", u.Hold_Type_Code))}</span>`,
      f.trial && `<span class="badge info">E02 試驗材料 ADH-B</span>`,
      f.yShift && `<span class="badge warn">可觀察 Y 偏移</span>`,
      u.Long_UV_Wait_Flag === 1 && `<span class="badge warn">UV→熱固化長等待</span>`,
    ].filter(Boolean).join("");
    const sf = H.summary.worstFinal;
    const facts = [
      ["投入日（工作日）", `${esc(u.Input_Date)}（${u.Input_Day_Seq}）`], ["生產批", esc(u.Lot_ID)],
      ["PIC 晶片批號", esc(u.PIC_Lot_ID)], ["FAU 光纖陣列批號", esc(u.FAU_Lot_ID)],
      ["黏著劑", u.ADH_Lot_ID ? `${esc(u.Adhesive_Type)}｜${esc(u.ADH_Lot_ID)}` : na("—（未點膠）", "前段判退，未進入 S05")],
      ["對準設備", u.Align_Equipment_ID ? esc(u.Align_Equipment_ID) : na("未對準", "前段判退，未進入 S04")],
      ["烘烤爐｜固化批次", u.Cure_Batch_ID ? `${esc(u.Cure_Oven_ID)}｜${esc(u.Cure_Batch_ID)}` : na("—（未固化）", "未進入 S05")],
      ["S07 首測時間", u.First_Test_Time ? esc(fmtTime(u.First_Test_Time)) : na("不適用", "未進入 S07")],
      ["首測最差迴路", sf ? `${esc(sf.loop)}｜<span class="${sf.il > SPEC ? "v-bad" : ""}">${dB(sf.il)} dB</span>` : na("不適用", "未進入 S07")],
      ["確認重測次數", H.retestCount == null ? na("不適用（未進入 S07）", "Excel 記為 0，但此產品沒有進入最終測試") : `${H.retestCount} 次`],
      ["週期時間 Cycle Time", `${fmtNum(u.Cycle_Time_hr, 2)} 小時`], ["最終處置時間", esc(fmtTime(u.Disposition_Time))],
    ];
    $("head").innerHTML = `<div>
        <div class="uid">${esc(u.Unit_ID)}</div>
        <div class="tags" style="margin:8px 0"><span class="badge ${disp[0]}">${disp[0] === "ok" ? "✓" : "✕"} ${esc(disp[1])}</span><span class="badge ${ft[0]}">${esc(ft[1])}</span></div>
        <div class="tags">${tags}</div>
        <ul class="findings">${findings().map((x) => `<li>${x}</li>`).join("")}</ul>
      </div>
      <dl class="facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join("")}</dl>`;
  }

  function findings() {
    const u = H.unit, f = H.flags, out = [];
    const st = (k) => H.stages.find((s) => s.key === k);
    if (f.frontReject && H.rejectOp) {
      out.push(`<b>前段判退：</b>${esc(H.rejectOp.Station_ID)} ${esc(L("OPERATION", H.rejectOp.Operation_Code))}判退${H.rejectOp.Remark_ZH ? `（${esc(H.rejectOp.Remark_ZH)}）` : ""}；未進入 S04–S07，直接至 S08 處置為「${esc(L("DISPOSITION", u.Final_Disposition_Code))}」。沒有光學量測、沒有 SPC 管制點。`);
    }
    const a1 = st("ALIGN|FIRST"), ra = st("ALIGN|REALIGN");
    if (a1 && f.realign) {
      const over = LOOPS.filter((lp, i) => a1.il[i] != null && a1.il[i] > ALIM);
      out.push(`<b>S04 首次對準：</b>${over.map((lp) => `${lp} ${dB(a1.il[LOOPS.indexOf(lp)])} dB`).join("、")} 超出對準內控 ${ALIM} dB → 點膠前重新對準；重新對準後最差迴路 ${ra && ra.worst ? `${ra.worst.loop} ${dB(ra.worst.il)} dB${ra.worst.il > ALIM ? `（仍超出內控，依規則照常點膠）` : ""}` : "—"}。`);
    }
    const ff = st("FINAL|FIRST");
    if (ff) {
      const m = ff.mean, w = ff.worst;
      out.push(`<b>S07 最終首測：</b>四迴路平均 ${dB(m)} dB、最差 ${w.loop} <span class="${w.il > SPEC ? "v-bad" : ""}">${dB(w.il)} dB</span>（規格上限 ${SPEC} dB，四條全部合格才算合格）→ ${f.firstPass ? `<span class="v-ok">合格</span>` : `<span class="v-bad">不合格（${esc(L("FAIL_REASON", u.First_Fail_Reason_Code))}）</span>`}${!f.firstPass && m <= SPEC ? "；<b>平均值合格但最差迴路不合格</b>，只看平均會漏判" : ""}。`);
    }
    if (f.retest) {
      const rt = st("FINAL|RETEST");
      out.push(`<b>確認重測：</b>${esc(L("RETEST_RESULT", u.Retest_Result_Code))}；重測最差迴路 ${rt && rt.worst ? `${rt.worst.loop} ${dB(rt.worst.il)} dB` : "—"}（採信量測假性不良需原不合格迴路改善 ≥ ${params.RETEST_MIN_IMPROVE_DB} dB）。`);
    }
    if (H.loops.length) {
      const d = H.loopView.map((l) => l.dIL), mx = Math.max(...d), lp = H.loopView[d.indexOf(mx)].Loop_ID;
      out.push(`<b>固化損耗差 ΔIL_cure：</b>四迴路平均 ${dB(H.summary.dILMean)} dB，最大 ${lp} ${dB(mx)} dB（${esc(u.Adhesive_Type)} 全體產品平均 ${dB(fleetDil(u.Adhesive_Type))} dB）。`);
    }
    if (f.yShift) out.push(`<b>可觀察 Y 偏移：</b>最後一次對準 Y 偏差估計平均 ${fmtNum(u.Align_Y_Est_Mean_um, 3)} μm（≤ ${params.OBS_Y_SHIFT_FLAG_UM} μm 旗標門檻；為線掃描估計值，不是精密位置實測）。`);
    if (f.e01Scope) out.push(`<b>E01：</b>屬追溯範圍（AL-03、監控期首個規則 1 訊號日起）；隔離類型「${esc(L("HOLD_TYPE", u.Hold_Type_Code))}」${H.hold.review ? `；複判紀錄：${esc(H.hold.review)}` : ""}。`);
    if (u.Long_UV_Wait_Flag === 1) out.push(`<b>UV→熱固化等待：</b>${fmtNum(u.UV_To_Cure_Wait_min, 1)} 分鐘（> ${params.UV_WAIT_LONG_MIN} 分）；模型未建立等待對光學品質的影響。`);
    return out;
  }

  // ---------------------------------------------------------------- 八站
  function stationState(s) {
    const R = s.results, u = H.unit;
    if (!s.entered) return ["skipped", "— 未經過", H.flags.frontReject ? "前段判退後直接至 S08" : ""];
    if (R.includes("REJECT")) return ["bad", "✕ 判退", ""];
    if (s.Station_ID === "S08") return u.Final_Disposition_Code === "STORE" ? ["ok", "✓ 合格入庫", ""] : ["bad", `✕ ${L("DISPOSITION", u.Final_Disposition_Code)}`, ""];
    if (R.includes("OVER_LIMIT_PROCEED")) return ["warn", "↻ 重對準後仍超內控", ""];
    if (R.includes("REALIGN")) return ["warn", "↻ 重新對準", ""];
    if (R.includes("FAIL")) return s.Station_ID === "S07" && u.Final_Quality_Code === "PASS" ? ["warn", "↺ 首測不合格→重測合格", ""] : ["bad", "✕ 不合格", ""];
    if (R.includes("WARN")) return ["warn", "! 超過監控門檻（警示）", ""];
    return ["ok", R.includes("DONE") ? "✓ 完成" : "✓ 通過", ""];
  }
  function renderFlow() {
    $("flow").innerHTML = H.stations.map((s) => {
      const [cls, st, note] = stationState(s);
      const min = s.batchMin ? `在爐 ${fmtNum(s.batchMin, 0)} 分（批次）` : s.entered ? `${fmtNum(s.unitOpMin, 1)} 分` : note;
      return `<li class="${cls}" title="${esc(s.name)}"><span class="sid">${s.Station_ID}</span> ${esc(s.name)}<span class="st">${esc(st)}</span>
        <span class="mono" style="font-size:.78rem">${esc(min)}${s.equipment.length ? `｜${esc(s.equipment.join("、"))}` : ""}</span>${s.ops.length > 1 ? `<span class="mini-note">${s.ops.length} 次操作</span>` : ""}</li>`;
    }).join("");
    const u = H.unit, first = H.route[0];
    const queue = first ? first.Wait_Before_min || 0 : 0;
    const inWait = H.time.waitMin - queue;
    const resid = u.Cycle_Time_hr * 60 - H.time.unitOpMin - H.time.batchMin - inWait;
    $("time-sum").innerHTML = `<span>週期時間 <b>${fmtNum(u.Cycle_Time_hr, 2)} h</b>（S01 開始 → S08 處置）</span>
      <span>單件作業 <b>${fmtNum(H.time.unitOpMin, 1)} 分</b></span>
      <span>批次共用在爐 <b>${fmtNum(H.time.batchMin, 0)} 分</b>${H.batch ? `（${esc(H.batch.Cure_Batch_ID)} 共 ${H.batch.Batch_Units} 件同爐，不是本件獨占設備的時間）` : ""}</span>
      <span>製程中站前等待 <b>${fmtNum(inWait, 1)} 分</b>${u.Hold_Flag === 1 ? "（含 E01 隔離期間）" : ""}</span>
      <span>S01 前排隊 <b>${fmtNum(queue, 1)} 分</b>（在週期時間起點之前，不計入）</span>
      ${Math.abs(resid) > 1 ? `<span class="v-warn">未分類時間 ${fmtNum(resid, 1)} 分</span>` : ""}`;
  }
  function drawGantt() {
    const opShort = { IQC: "IQC", DIE_ATTACH: "貼裝", PREALIGN_VI: "外觀", ACTIVE_ALIGN: "對準", REALIGN: "重對準", DISPENSE_UV: "點膠UV", THERMAL_CURE: "熱固化", POSTCURE_MEAS: "量測", FINAL_TEST: "首測", FINAL_RETEST: "重測", DISPOSITION: "處置" };
    const badR = ["REJECT", "FAIL", "SCRAP", "RTV"], warnR = ["REALIGN", "WARN", "OVER_LIMIT_PROCEED"];
    const u = H.unit;
    gantt($("gantt"), {
      title: `${H.id} 過站時間`,
      rows: H.stations.map((s) => ({ key: s.Station_ID, label: `${s.Station_ID} ${s.name.slice(0, 5)}` })),
      items: H.route.map((r, i) => ({
        row: r.Station_ID, t0: r.Start_Time, t1: r.End_Time, batch: r.Time_Basis_Code === "BATCH_SHARED", i,
        cls: badR.includes(r.Result_Code) ? "s-bad" : warnR.includes(r.Result_Code) ? "s-warn" : r.Station_ID === "S08" && r.Result_Code === "STORE" ? "s-ok" : "s-accent",
        label: opShort[r.Operation_Code] || r.Operation_Code,
        title: `${r.Process_Record_ID}｜${L("OPERATION", r.Operation_Code)}（第 ${r.Attempt_No} 次）\n${fmtTime(r.Start_Time)} → ${fmtTime(r.End_Time)}｜${fmtNum(r.Duration_min, 2)} 分｜${r.Equipment_ID || "—"}\n${L("TIME_BASIS", r.Time_Basis_Code)}｜結果：${L("RESULT", r.Result_Code)}${r.Remark_ZH ? `\n${r.Remark_ZH}` : ""}`,
      })),
      waits: H.route.slice(1).filter((r) => r.Wait_Before_min > 0.5).map((r) => ({ row: r.Station_ID, t0: localIso(Date.parse(r.Start_Time) - r.Wait_Before_min * 60000), t1: r.Start_Time, title: `站前等待 ${fmtNum(r.Wait_Before_min, 1)} 分` })),
      bands: u.Hold_Flag === 1 && u.Hold_Start_Time ? [{ t0: u.Hold_Start_Time, t1: u.Hold_Release_Time || u.Disposition_Time, label: `E01 隔離 ${fmtTime(u.Hold_Start_Time).slice(5)} → ${fmtTime(u.Hold_Release_Time).slice(5)}`, cls: "s-warn" }] : [],
    });
  }
  // 以本地欄位組回無時區 ISO 字串（與資料相同的「工廠當地時間」表示法）
  function localIso(ms) { const d = new Date(ms), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; }

  // ---------------------------------------------------------------- 四迴路
  function renderLoops() {
    $("loop-legend").innerHTML = LOOPS.map((lp) => {
      const r = T.opticalRef.loops.find((x) => x.Loop_ID === lp);
      return `<span class="${LP_CLS[lp]}" style="color:${LP_VAR[lp]}">${LP_MARK[lp]} ${lp}（光纖 ${r.Input_Fiber_Ch}↔${r.Output_Fiber_Ch}）</span>`;
    }).join("") + `<span class="s-warn l-dash">S04 對準內控 ${ALIM} dB</span><span class="s-spec l-dash">S06／S07 規格上限 ${SPEC} dB</span>`;
    $("meas-readout").innerHTML = H.stages.length ? "點選圖上的點，查看該筆量測的原始紀錄（參考功率、輸出功率、XY 偏差估計、判定）。" : na("此產品沒有光學量測紀錄（前段判退，未進入 S04）。");
  }
  function drawLoopChart() {
    // 共用繪圖函式（trace_charts.js）：與面試展示模式相同的畫法與門檻標示
    drawLoops($("loopchart"), H, { spec: SPEC, align: ALIM, onMeas: showMeas });
  }
  function showMeas({ m, s }) {
    const calc = m.P_Ref_dBm - m.P_Out_dBm;
    const xy = m.X_In_Est_um == null ? na("此階段沒有位置估計（只有 S04 對準量測有 XY 估計；空值不是 0）")
      : `輸入端 X ${fmtNum(m.X_In_Est_um, 3)}／Y ${fmtNum(m.Y_In_Est_um, 3)} μm；輸出端 X ${fmtNum(m.X_Out_Est_um, 3)}／Y ${fmtNum(m.Y_Out_Est_um, 3)} μm（線掃描估計值，非實測）`;
    $("meas-readout").innerHTML = `<strong class="mono">${esc(m.Meas_ID)}</strong>｜${esc(s.zh)}｜<span style="color:${LP_VAR[m.Loop_ID]}">${LP_MARK[m.Loop_ID]} ${esc(m.Loop_ID)}</span>｜${esc(fmtTime(m.Meas_Time))}｜測試設備 ${esc(m.Test_Equipment_ID)}<br>
      IL = P<sub>ref</sub> − P<sub>out</sub> = ${fmtNum(m.P_Ref_dBm)} dBm − (${fmtNum(m.P_Out_dBm)} dBm) = <b>${fmtNum(m.IL_dB)} dB</b>
      <small>（驗算 ${fmtNum(calc)}${Math.abs(calc - m.IL_dB) <= 0.0015 ? " ✓" : " ✕"}）</small>｜判定 <span class="${m.Judge_Code === "FAIL" ? "v-bad" : m.Judge_Code === "WARN" ? "v-warn" : "v-ok"}">${esc(L("JUDGE", m.Judge_Code))}</span>（門檻 ${fmtNum(m.Limit_dB, 1)} dB）<br>${xy}`;
  }

  // ---------------------------------------------------------------- ΔIL_cure
  function renderDil() {
    const b = H.batch, u = H.unit;
    if (!b) { $("cure").innerHTML = `<p class="muted">未進入 S05 點膠與固化，沒有固化批次與 ΔIL_cure。</p>`; return; }
    const adh = H.materials.find((m) => m.type === "ADHESIVE");
    const uvEnd = H.uvOp ? H.uvOp.End_Time : null;
    $("cure").innerHTML = `<p class="mini-note" style="margin:0 0 8px">灰色虛線＝${esc(u.Adhesive_Type)} 全體產品平均 ΔIL_cure ${fmtNum(fleetDil(u.Adhesive_Type))} dB（同一份 fact_unit 計算）。</p>
      <div class="table-wrap"><table class="wrapcell"><tbody>
      <tr><th>黏著劑批號</th><td class="mono">${esc(adh.lot)}${adh.row && adh.row.Trial_Flag ? ` <span class="badge info">試驗配方</span>` : ""}<br><small>${esc(adh.row ? adh.row.Key_Param_ZH : "")}</small></td></tr>
      <tr><th>UV 預固定結束 → 熱固化開始</th><td class="mono">${esc(fmtTime(uvEnd))} → ${esc(fmtTime(b.Batch_Start_Time))}（${fmtNum(u.UV_To_Cure_Wait_min, 1)} 分）</td></tr>
      <tr><th>固化批次</th><td class="mono">${esc(b.Cure_Batch_ID)}｜${esc(b.Cure_Oven_ID)}｜${esc(fmtTime(b.Batch_Start_Time))} → ${esc(fmtTime(b.Batch_End_Time).slice(11))}</td></tr>
      <tr><th>批次裝載</th><td class="mono">${b.Batch_Units} / ${b.Batch_Capacity_Units} 件（${Math.round(b.Batch_Fill_Rate * 100)}%）｜ADH-A ${b.ADH_A_Units}、ADH-B ${b.ADH_B_Units}${b.Mixed_Adhesive_Flag ? "（混批）" : ""}</td></tr>
      <tr><th>設備占用 vs 產品在爐</th><td><span class="mono">爐子占用 ${fmtNum(b.Oven_Occupied_min, 0)} 分</span>（一批只算一次）；<span class="mono">全批產品在爐合計 ${fmtNum(b.Unit_Process_min_Sum, 0)} 分</span>（不可當設備工時）</td></tr>
      <tr><th>固化條件</th><td><small>${esc(b.Cure_Condition_ZH)}</small></td></tr></tbody></table></div>
      <p class="mini-note" style="margin-top:6px">${esc(T.pairingRuleZh)}</p>`;
  }
  function drawDilChart() {
    const el = $("dilchart");
    if (!H.loops.length) { el.innerHTML = `<p class="pending-box">無 ΔIL_cure（未點膠固化）</p>`; return; }
    const v = H.loopView.map((l) => l.dIL);
    const ref = fleetDil(H.unit.Adhesive_Type), m = H.summary.dILMean;
    const cause = params.DIL_CURE_CAUSE_DB;
    const [lo, hi] = extent([0, ...v, ref, m], 0.25);
    draw(el, {
      title: "四迴路 ΔIL_cure", xDomain: [-0.6, 3.6], yDomain: [Math.min(0, lo), Math.max(hi, Math.max(...v) * 1.15)], yFormat: (x) => fmtNum(x, 2), yLabel: "ΔIL_cure（dB）", height: 250,
      xTicks: LOOPS.map((lp, i) => ({ x: i, label: lp })),
      bars: v.map((d, i) => ({ x0: i - 0.3, x1: i + 0.3, y: d, cls: LP_CLS[LOOPS[i]], title: `${LOOPS[i]}：IL_PostCure ${fmtNum(H.loopView[i].postCure.IL_dB)} − IL_Align_Final ${fmtNum(H.loopView[i].alignLast.IL_dB)} = ${fmtNum(d)} dB` })),
      hlines: [{ y: 0 }, { y: ref, cls: "s-muted", dash: true },
        ...(Math.max(...v) > cause * 0.6 ? [{ y: cause, cls: "s-spec", dash: true, label: `固化漂移判因門檻 ${cause} dB` }] : [])],
      labels: v.map((d, i) => ({ x: i, y: d, text: fmtNum(d, 3), anchor: "middle", dy: d >= 0 ? -6 : 14, size: 12, bold: true })),
    });
  }

  // ---------------------------------------------------------------- 迴路對照表
  function renderLoopTable() {
    if (!H.loops.length && !H.stages.length) { $("looptable").innerHTML = `<p class="muted" style="padding:10px">無迴路資料（前段判退）。</p>`; $("loop-note").textContent = ""; return; }
    const lv = H.loopView;
    const cell = (m, lim, why) => (m ? `<td class="n${lim != null && m.IL_dB > lim ? " v-bad" : ""}">${fmtNum(m.IL_dB)}${lim != null && m.IL_dB > lim ? " ✕" : ""}</td>` : `<td class="n">${na("—", why)}</td>`);
    const ffWorst = H.summary.worstFinal ? H.summary.worstFinal.loop : null;
    const row = (l) => `<tr><td class="mono" style="color:${LP_VAR[l.Loop_ID]}">${LP_MARK[l.Loop_ID]} ${l.Loop_ID}</td>
      ${cell(l.alignFirst, ALIM, "無首次對準")}${cell(l.realign, ALIM, "本產品沒有重新對準")}${cell(l.alignLast, null, "無")}${cell(l.postCure, SPEC, "未固化")}
      <td class="n">${l.dIL == null ? na("—") : fmtNum(l.dIL)}</td>${l.finalFirst ? `<td class="n${l.finalFirst.IL_dB > SPEC ? " v-bad" : ""}${l.Loop_ID === ffWorst ? " worst" : ""}">${fmtNum(l.finalFirst.IL_dB)}${l.finalFirst.IL_dB > SPEC ? " ✕" : ""}</td>` : `<td class="n">${na("—", "未進入 S07")}</td>`}
      ${cell(l.retest, SPEC, "本產品沒有確認重測")}<td>${l.loopRow ? esc(L("JUDGE", l.loopRow.Final_First_Judge_Code)) : "—"}</td></tr>`;
    const avg = (f) => { const x = lv.map(f).filter((v) => v != null); return x.length ? fmtNum(mean(x)) : "—"; };
    $("looptable").innerHTML = `<table><thead><tr><th>迴路</th><th class="n">首次對準</th><th class="n">重新對準</th><th class="n">最後一次對準<br><small>（ΔIL 基準）</small></th><th class="n">固化後</th><th class="n">ΔIL_cure</th><th class="n">最終首測</th><th class="n">確認重測</th><th>首測判定</th></tr></thead>
      <tbody>${lv.map(row).join("")}<tr><th>四迴路平均</th><th class="n">${avg((l) => l.alignFirst && l.alignFirst.IL_dB)}</th><th class="n">${avg((l) => l.realign && l.realign.IL_dB)}</th><th class="n">${avg((l) => l.alignLast && l.alignLast.IL_dB)}</th>
      <th class="n">${avg((l) => l.postCure && l.postCure.IL_dB)}</th><th class="n">${avg((l) => l.dIL)}</th><th class="n">${avg((l) => l.finalFirst && l.finalFirst.IL_dB)}</th><th class="n">${avg((l) => l.retest && l.retest.IL_dB)}</th><th></th></tr></tbody></table>`;
    // 單一迴路 vs 共同變化（只做描述，不判定物理根因；門檻取自公開參數 SINGLE_LOOP_EXCESS_DB）
    const a = H.stages.find((s) => s.key === "ALIGN|FIRST");
    const notes = [];
    if (a) {
      const sorted = [...a.il].sort((x, y) => x - y), med = (sorted[1] + sorted[2]) / 2, w = a.worst;
      const others = a.il.filter((_, i) => LOOPS[i] !== w.loop).sort((x, y) => x - y)[1];
      notes.push(`S04 首次對準：最差 ${w.loop} 比其他三條的中位數高 ${fmtNum(w.il - others)} dB（單一迴路異常參考門檻 ${params.SINGLE_LOOP_EXCESS_DB} dB）→ ${w.il - others >= params.SINGLE_LOOP_EXCESS_DB ? "<b>只有單一迴路明顯偏高</b>" : "四條迴路大致同步"}；四迴路中位數 ${fmtNum(med)} dB。`);
    }
    if (H.loops.length) {
      const d = lv.map((l) => l.dIL);
      notes.push(`ΔIL_cure：${d.every((x) => x > 0) ? "四條迴路固化後損耗都增加（共同變化）" : d.every((x) => x <= 0) ? "四條迴路固化後損耗都沒有增加" : "各迴路方向不一致"}，範圍 ${fmtNum(Math.min(...d))}～${fmtNum(Math.max(...d))} dB。`);
    }
    notes.push("說明：紅字 ✕＝超過該階段門檻；空白「—」＝沒有這項操作（不是 0）。這些是資料描述，不等於已確認的物理根因。");
    $("loop-note").innerHTML = notes.join("<br>");
  }

  // ---------------------------------------------------------------- SPC
  function renderSpc() {
    if (!H.spc.length) { $("spc").innerHTML = `<p class="muted">此產品沒有 SPC 管制點（${H.flags.frontReject ? "前段判退，未進入 S04" : "無對應管制圖"}）。</p>`; return; }
    $("spc").innerHTML = H.spc.map((s, k) => {
      const p = s.point, l = s.limits;
      const sig = p.Signal_Flag ? `<span class="badge bad">SPC 訊號：${[p.Rule1_Flag && "規則 1 超出界限", p.Rule2_Flag && "規則 2 連續 8 點同側"].filter(Boolean).join("＋")}</span>` : `<span class="badge ok">無訊號</span>`;
      const eqLink = p.Source_Stage_Code === "ALIGN" ? `<a class="link-btn" href="${url(`e01/?eq=${encodeURIComponent(p.Equipment_ID)}&pt=${encodeURIComponent(H.id)}`)}">在 E01 頁查看此管制圖 →</a>` : `<span class="mini-note">ΔIL_cure 管制圖沒有對應的設備頁面；本點的數值、管制界限與訊號判定如上</span>`;
      const derived = s.derived.kind === "ALIGN_LAST"
        ? `推導對應：該件 S04「最後一次對準」4 筆量測（${s.derived.meas.map((m) => m.Meas_ID).join("、")}）的平均`
        : `推導對應：4 條迴路 ΔIL_cure 平均（每條＝固化後量測 − 最後一次對準量測）`;
      return `<div style="margin-bottom:14px"><h3 style="margin:0 0 4px">${esc(L("SPC_CHART", p.Chart_ID))} <span class="src">${esc(p.Chart_ID)}</span></h3>
        <div class="tags">${sig}<span class="badge na">${p.SPC_Phase_Code === "BASELINE" ? "基準期點" : "監控期點"}</span></div>
        <p style="margin:6px 0;font-size:.92rem">第 ${p.Point_Seq} 點｜點時間 ${esc(fmtTime(p.Point_Time))}｜個別值 <b class="num">${fmtNum(p.Value_dB)} dB</b>｜MR ${p.MR_dB == null ? "—" : fmtNum(p.MR_dB)}<br>
        CL ${fmtNum(l.CL_dB)}｜UCL ${fmtNum(l.UCL_dB)}（初步／教學用）｜LCL ${fmtNum(l.LCL_dB)}｜規格上限 ${SPEC} dB 是另一回事（管制界限 ≠ 規格界限）</p>
        <div class="chart" id="spcmini-${k}" style="min-height:150px"></div>
        <p class="mini-note">${derived}；Excel 管制點本身沒有 Meas_ID，這是<b>推導關係</b>，${s.matches ? `<span class="v-ok">本點重算吻合 ✓</span>` : `<span class="v-bad">本點重算不吻合 ✕</span>`}（匯出驗收 D09：2,372 點全部吻合）。 ${eqLink}</p></div>`;
    }).join("");
  }
  function drawSpcMini() {
    H.spc.forEach((s, k) => {
      const el = document.getElementById(`spcmini-${k}`);
      if (!el) return;
      const pts = T.spcPoints.filter((p) => p.Chart_ID === s.point.Chart_ID).sort((a, b) => a.Point_Seq - b.Point_Seq);
      const l = s.limits;
      const [y0, y1] = extent([...pts.map((p) => p.Value_dB), l.UCL_dB, l.LCL_dB], 0.04);
      draw(el, {
        title: `${s.point.Chart_ID} 全部管制點（本件以大點標示）`, height: 170, xDomain: [0, pts.length + 1], yDomain: [y0, y1], yFormat: (v) => fmtNum(v, 2), yLabel: "dB",
        hlines: [{ y: l.CL_dB, label: "CL", left: true }, { y: l.UCL_dB, dash: true, label: "UCL" }, { y: l.LCL_dB, dash: true, label: "LCL" }],
        points: [...pts.map((p) => ({ x: p.Point_Seq, y: p.Value_dB, r: 1.4, cls: p.Signal_Flag ? "s-bad" : "s-faint", title: `${p.Unit_ID} ${fmtNum(p.Value_dB)} dB` })),
          { x: s.point.Point_Seq, y: s.point.Value_dB, r: 6, shape: "diamond", cls: "s-accent", title: `${H.id}（本件）${fmtNum(s.point.Value_dB)} dB` }],
      });
      el.querySelectorAll(".pt").forEach((n) => (n.style.cursor = "default"));
    });
  }

  // ---------------------------------------------------------------- 事件與處置
  function renderEvents() {
    const u = H.unit;
    const kindZh = { scope: "直接關聯：追溯範圍", material: "直接關聯：材料批號", overlap: "參考：同設備、事件期間作業" };
    const page = (g) => (g === "E01" ? "e01/" : g === "E02" ? "e02/" : null);
    const ev = H.events.length ? `<ul class="ev-list">${H.events.map(({ e, kind, why }) => `<li class="${kind}"><span class="mono">${esc(fmtTime(e.known_at))}</span>｜<b class="mono">${esc(e.Event_ID)}</b> ${esc(e.Event_Type_ZH || e.Event_Type_Code)}
      <span class="chip">${esc(kindZh[kind])}</span>${page(e.Event_Group) ? ` <a href="${url(page(e.Event_Group))}">查看 ${esc(e.Event_Group)} 分析</a>` : ""}<br><small class="muted">${esc(why)}</small></li>`).join("")}</ul>`
      : `<p class="muted">沒有與此產品直接關聯或時間重疊的工程事件。</p>`;
    $("events").innerHTML = `${ev}
      <h3 style="margin-top:14px">隔離與處置</h3>
      <div class="table-wrap"><table><tbody>
        <tr><th>E01 追溯範圍</th><td>${u.E01_Scope_Flag ? "是（監控期首個規則 1 訊號日起在 AL-03 對準）" : "否"}</td></tr>
        <tr><th>隔離類型</th><td>${esc(L("HOLD_TYPE", u.Hold_Type_Code))}${u.Hold_Flag ? `｜${esc(fmtTime(u.Hold_Start_Time))} → ${esc(fmtTime(u.Hold_Release_Time))}` : ""}</td></tr>
        ${H.hold.review ? `<tr><th>隔離複判紀錄</th><td>${esc(H.hold.review)}</td></tr>` : ""}
        <tr><th>最終品質</th><td>${esc(L("FINAL_QUALITY", u.Final_Quality_Code))}｜不良類別（症狀）：${esc(L("DEFECT", u.Defect_Category_Code))}</td></tr>
        <tr><th>最終處置</th><td>${esc(L("DISPOSITION", u.Final_Disposition_Code))}（${esc(fmtTime(u.Disposition_Time))}）</td></tr></tbody></table></div>
      <p class="mini-note" style="margin-top:6px">「不良類別」是症狀分類，不等於根因；事件的確認根因請看各事件頁的時間軸。</p>`;
  }

  // ---------------------------------------------------------------- 原始明細
  function renderRaw() {
    $("n-ops").textContent = H.route.length; $("n-meas").textContent = H.optical.length;
    $("route-table").innerHTML = `<table><thead><tr><th>過站紀錄</th><th>站</th><th>操作</th><th class="n">次</th><th>設備</th><th>固化批次</th><th>開始</th><th>結束</th><th class="n">工時（分）</th><th class="n">站前等待（分）</th><th>時間口徑</th><th class="n">計入設備工時</th><th>結果</th><th>備註</th></tr></thead><tbody>
      ${H.route.map((r) => `<tr><td class="mono">${esc(r.Process_Record_ID)}</td><td class="mono">${esc(r.Station_ID)}</td><td>${esc(L("OPERATION", r.Operation_Code))}</td><td class="n">${r.Attempt_No}</td><td class="mono">${esc(r.Equipment_ID || "—")}</td><td class="mono">${esc(r.Cure_Batch_ID || "—")}</td>
        <td class="mono">${esc(fmtTime(r.Start_Time))}</td><td class="mono">${esc(fmtTime(r.End_Time))}</td><td class="n">${fmtNum(r.Duration_min, 2)}</td><td class="n">${fmtNum(r.Wait_Before_min, 2)}</td><td>${esc(L("TIME_BASIS", r.Time_Basis_Code))}</td><td class="n">${r.Equip_Busy_Count_Flag ? "是" : "否（批次）"}</td>
        <td class="${["REJECT", "FAIL", "SCRAP", "RTV"].includes(r.Result_Code) ? "fail" : ""}">${esc(L("RESULT", r.Result_Code))}</td><td><small>${esc(r.Remark_ZH || "")}</small></td></tr>`).join("")}</tbody></table>`;
    const xy = (v) => (v == null ? `<td class="n">${na("—", "此階段沒有位置估計")}</td>` : `<td class="n">${fmtNum(v, 3)}</td>`);
    $("opt-table").innerHTML = H.optical.length ? `<table><thead><tr><th>量測編號</th><th>時間</th><th>階段</th><th>類型</th><th class="n">次</th><th>迴路</th><th>設備</th><th class="n">P_ref（dBm）</th><th class="n">P_out（dBm）</th><th class="n">IL（dB）</th>
      <th class="n">X_in（μm）</th><th class="n">Y_in</th><th class="n">X_out</th><th class="n">Y_out</th><th class="n">門檻（dB）</th><th>判定</th><th>過站紀錄</th></tr></thead><tbody>
      ${H.optical.map((m) => `<tr><td class="mono">${esc(m.Meas_ID)}</td><td class="mono">${esc(fmtTime(m.Meas_Time))}</td><td>${esc(L("STAGE", m.Stage_Code))}</td><td>${esc(L("TEST_TYPE", m.Test_Type_Code))}</td><td class="n">${m.Attempt_No}</td>
        <td class="mono" style="color:${LP_VAR[m.Loop_ID]}">${esc(m.Loop_ID)}</td><td class="mono">${esc(m.Test_Equipment_ID)}</td><td class="n">${fmtNum(m.P_Ref_dBm)}</td><td class="n">${fmtNum(m.P_Out_dBm)}</td>
        <td class="n${m.IL_dB > m.Limit_dB ? " v-bad" : ""}">${fmtNum(m.IL_dB)}</td>${xy(m.X_In_Est_um)}${xy(m.Y_In_Est_um)}${xy(m.X_Out_Est_um)}${xy(m.Y_Out_Est_um)}<td class="n">${fmtNum(m.Limit_dB, 1)}</td>
        <td class="${m.Judge_Code === "FAIL" ? "fail" : ""}">${esc(L("JUDGE", m.Judge_Code))}</td><td class="mono">${esc(m.Process_Record_ID)}</td></tr>`).join("")}</tbody></table>`
      : `<p class="muted" style="padding:10px">無光學量測紀錄。</p>`;
    const ref = T.opticalRef;
    $("formulas").innerHTML = `<p><b>插入損耗</b> IL（dB）＝ P<sub>ref</sub>（dBm）− P<sub>out</sub>（dBm）。dBm 是絕對功率（相對 1 mW），dB 是兩個功率的比值；兩個 dBm 相減得到 dB。</p>
      <p><b>固化損耗差</b> ΔIL_cure ＝ IL（S06 固化後）− IL（S04 最後一次對準）；同件同迴路配對，基準是最後一次對準，不是首次對準。</p>
      <p><b>S07 判定</b>：四條迴路 IL 全部 ≤ ${SPEC} dB 才合格；所以要看最差迴路，不能只看四迴路平均。</p>
      <p><b>S04 對準內控</b>：任一迴路 > ${ALIM} dB 即在點膠前重新對準一次（最多 1 次）。</p>
      <p><b>週期時間</b> ＝ 最終處置時間 − S01 開始時間；S01 前排隊不計入。批次共用的在爐時間是整批共同的 ${fmtNum(H.batch ? H.batch.Oven_Occupied_min : 60, 0)} 分鐘，不是本件獨占設備的時間。</p>
      <p><b>波長</b> ${ref.wavelength_nm} nm｜規格版本 ${esc(ref.spec_version)}｜${esc(ref.xy_note_zh)}</p>
      <p class="muted">${esc(ref.not_in_source_zh)}</p>`;
  }

  function viewModel(H) {
    return {
      id: H.id, ops: H.route.length, meas: H.optical.length, loops: H.loops.length, skipped: H.skipped,
      stationsEntered: H.stations.filter((s) => s.entered).map((s) => s.Station_ID),
      retestCount: H.retestCount, batch: H.batch ? H.batch.Cure_Batch_ID : null, batchUnits: H.batch ? H.batch.Batch_Units : null,
      loopView: H.loopView.map((l) => ({ loop: l.Loop_ID, alignFirst: l.alignFirst ? l.alignFirst.IL_dB : null, realign: l.realign ? l.realign.IL_dB : null,
        alignLast: l.alignLast ? l.alignLast.IL_dB : null, postCure: l.postCure ? l.postCure.IL_dB : null, dIL: l.dIL,
        finalFirst: l.finalFirst ? l.finalFirst.IL_dB : null, retest: l.retest ? l.retest.IL_dB : null })),
      spc: H.spc.map((s) => ({ chart: s.point.Chart_ID, value: s.point.Value_dB, signal: s.point.Signal_Flag, matches: s.matches })),
      events: H.events.map((x) => `${x.e.Event_ID}:${x.kind}`),
      time: H.time, cycleHr: H.unit.Cycle_Time_hr, holdReview: H.hold.review,
      timing: T.timing,
    };
  }

  // 初始產品：網址 ?id=…，否則第一個代表性情境
  const id0 = (q0.get("id") || "").trim().toUpperCase() || scen[0].id;
  if (!q0.get("id")) history.replaceState({ id: id0 }, "", hrefFor(id0));
  show(id0);
  onResize(drawAll);
});
