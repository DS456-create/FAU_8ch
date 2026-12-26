import { boot, loadTable, loadJSON, kpiCard, kpiDefs, fmtInt, fmtPct, fmtDb, fmtNum, codeLabel, esc, onResize } from "../core.js?v=b8fd4f3565";
import { bundle, selectUnits, vals, median, quantile, mean, sum, fpy } from "../kpi.js?v=b8fd4f3565";
import { draw, hbars, ticks } from "../charts.js?v=b8fd4f3565";
import { unitHref, saveState } from "../context.js?v=b8fd4f3565";

boot(async () => {
  const [units, cal, ed, codeMap, defs, meta] = await Promise.all([
    loadTable("fact_unit"), loadTable("calendar"), loadTable("equip_daily"), loadTable("code_map"), kpiDefs(), loadJSON("meta")]);
  const days = cal.filter((d) => d.Workday_Flag === 1).map((d) => d.Date).sort();
  const D0 = days[0], D1 = days[days.length - 1];
  const $ = (id) => document.getElementById(id);
  const state = { basis: "INPUT_DATE", from: D0, to: D1, aligner: "ALL", adhesive: "ALL", phase: "ALL", ct: "all" };

  $("from").min = $("to").min = D0; $("from").max = $("to").max = D1;
  $("phase").innerHTML = `<option value="ALL">全部</option>` + meta.phases.map((p) => `<option value="${p.code}">${esc(p.zh)}（工作日 ${p.workday_from}–${p.workday_to}）</option>`).join("");
  const noAlign = units.filter((u) => u.Align_Equipment_ID == null).length;
  $("aligner").innerHTML = `<option value="ALL">全部</option><option>AL-01</option><option>AL-02</option><option>AL-03</option><option value="NONE">未對準（前段判退 ${noAlign} 件）</option>`;

  function sync() {
    $("from").value = state.from; $("to").value = state.to; $("aligner").value = state.aligner; $("adhesive").value = state.adhesive; $("phase").value = state.phase;
    $("phase").disabled = state.basis !== "INPUT_DATE";
    document.querySelectorAll("#basis button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === state.basis)));
    document.querySelectorAll("#ct-scope button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === state.ct)));
  }
  const isFull = () => state.from === D0 && state.to === D1;
  function current() {
    const ph = meta.phases.find((p) => p.code === state.phase);
    return selectUnits(units, {
      basis: state.basis, from: isFull() ? null : state.from, to: isFull() ? null : state.to,
      aligner: state.aligner, adhesive: state.adhesive,
      days: state.basis === "INPUT_DATE" && ph ? [ph.workday_from, ph.workday_to] : null,
    }).filter((x) => state.basis === "INPUT_DATE" || x.First_Test_Date != null);
  }
  const basisZh = () => (state.basis === "INPUT_DATE" ? "產品投入日" : "S07 首次測試日");

  function render() {
    sync();
    const u = current();
    const b = bundle(u);
    const ct = vals(state.ct === "stored" ? u.filter((x) => x.Status_Code === "STORED") : u, "Cycle_Time_hr");
    $("count").textContent = `已選 ${fmtInt(u.length)} 件`;
    const test = state.basis === "FIRST_TEST_DATE";
    // KPI_CONTRACT：只有 FPY（K02）定義了「S07 首次測試日」口徑；其他 KPI 只用產品投入日口徑
    const NA = "不適用";
    const naFrac = "測試日口徑只定義於 FPY（首次測試良率）；請切回「產品投入日」";
    const card = (o, valueFn, fracFn) => kpiCard({ ...o, value: test ? NA : valueFn(), frac: test ? naFrac : fracFn(), basis: test ? "口徑不適用" : basisZh() });
    $("kpis").innerHTML = [
      kpiCard({ label: "首次測試良率 FPY", value: fmtPct(b.fpy.value), frac: `${fmtInt(b.fpy.numerator)} / ${fmtInt(b.fpy.denominator)} 件`, basis: basisZh(), at: ["AT-A02", "AT-D02", "AT-D03"], def: defs.K02 }),
      kpiCard({ label: "最終入庫良率", value: test ? NA : fmtPct(b.finalYield.value), frac: test ? "測試日口徑不計入庫良率（前段判退品沒有測試日）" : `${fmtInt(b.finalYield.numerator)} / ${fmtInt(b.finalYield.denominator)} 件`, basis: test ? "口徑不適用" : basisZh(), at: ["AT-A03"], def: defs.K03 }),
      card({ label: "確認重測率", at: ["AT-A13"], def: defs.K04 }, () => fmtPct(b.retest.value), () => `${fmtInt(b.retest.numerator)} / ${fmtInt(b.retest.denominator)} 件`),
      card({ label: "重新對準率", at: ["AT-A06"], def: defs.K08 }, () => fmtPct(b.realign.value), () => `${fmtInt(b.realign.numerator)} / ${fmtInt(b.realign.denominator)} 件`),
      card({ label: "首次對準平均損耗", at: ["AT-A04"], def: defs.K05 }, () => fmtDb(b.ilFirst, 4), () => `${fmtInt(vals(u, "U_IL_Align_First").length)} 件 × 4 迴路`),
      card({ label: "平均固化損耗差 ΔIL_cure", at: ["AT-A07"], def: defs.K09 }, () => fmtDb(b.dil, 4), () => "同件同迴路配對"),
      card({ label: "Cycle Time 中位數", at: ["AT-A20"], def: defs.K16 }, () => (ct.length ? `${fmtNum(median(ct), 2)} 小時` : "—"), () => (ct.length ? `P90 ${fmtNum(quantile(ct, 0.9), 2)} 小時；平均 ${fmtNum(mean(ct), 2)}` : "")),
      card({ label: "可觀察 Y 偏移件數", at: ["AT-A18"], def: defs.K20 }, () => `${fmtInt(sum(u, (x) => x.Align_Y_Shift_Obs_Flag || 0))} 件`, () => "Y 偏差估計平均 ≤ −0.50 μm"),
    ].join("");
    drawTrend(u); drawUtil();
    if (test) {
      const msg = `<p class="notice">${naFrac}。</p>`;
      $("pareto").innerHTML = msg; $("cycle").innerHTML = msg;
      $("traps").innerHTML = `<tr><td colspan="4">${naFrac}；FPY 的「平均每日百分比」陷阱請看上方每日趨勢的分子與分母。</td></tr>`;
    } else { drawPareto(u); drawCycle(ct); drawTraps(u); }
    // W2-2：篩選條件寫回網址（先寫入，產品連結才會帶到目前條件），從產品履歷返回時可恢復
    saveState({ basis: state.basis === "INPUT_DATE" ? null : state.basis, from: state.from === D0 ? null : state.from, to: state.to === D1 ? null : state.to,
      aligner: state.aligner === "ALL" ? null : state.aligner, adhesive: state.adhesive === "ALL" ? null : state.adhesive, phase: state.phase === "ALL" ? null : state.phase });
    drawDefectUnits(u);
  }
  // 不良品 → 產品履歷（依產品編號排序，最多 12 件；件數用唯一產品）
  function drawDefectUnits(u) {
    const bad = u.filter((x) => x.Defect_Category_Code && x.Defect_Category_Code !== "NONE").sort((a, b) => (a.Unit_ID < b.Unit_ID ? -1 : 1));
    $("defect-units").innerHTML = bad.length
      ? bad.slice(0, 12).map((x) => `<a href="${unitHref(x.Unit_ID, { label: "品質儀表板" })}" title="${esc(codeLabel(codeMap, "DEFECT", x.Defect_Category_Code))}">${esc(x.Unit_ID)}</a>`).join("")
        + `<span class="mini-note">${bad.length > 12 ? `共 ${bad.length} 件，顯示前 12 件；` : `共 ${bad.length} 件；`}點選開啟產品履歷，返回時保留篩選條件。</span>`
      : `<span class="mini-note">目前條件下沒有不良品。</span>`;
  }

  function drawTrend(u) {
    const df = state.basis === "INPUT_DATE" ? "Input_Date" : "First_Test_Date";
    const ds = days.filter((d) => d >= state.from && d <= state.to);
    const g = ds.map((d) => { const x = u.filter((r) => r[df] === d); return { d, f: fpy(x) }; });
    const maxN = Math.max(1, ...g.map((x) => x.f.denominator));
    const lo = Math.min(0.8, ...g.filter((x) => x.f.value != null).map((x) => x.f.value));
    draw($("trend"), {
      title: "每日 FPY", xDomain: [-0.5, ds.length - 0.5], yDomain: [0, maxN * 1.1], yFormat: (v) => fmtInt(v), yLabel: "件數",
      xTicks: ds.map((d, i) => ({ x: i, label: d.slice(5).replace("-", "/") })),
      bars: g.map((x, i) => ({ x0: i - 0.35, x1: i + 0.35, y: x.f.denominator, cls: "soft", title: `${x.d}：進入 S07 ${x.f.denominator} 件，首次合格 ${x.f.numerator} 件，FPY ${fmtPct(x.f.value)}` })),
      y2: { domain: [Math.floor(lo * 20) / 20, 1], format: (v) => `${Math.round(v * 100)}%`, label: "FPY",
        lines: [{ pts: g.map((x, i) => [i, x.f.value]), cls: "s-accent" }],
        points: g.filter((x) => x.f.value != null).map((x) => ({ x: g.indexOf(x), y: x.f.value, title: `${x.d} FPY ${fmtPct(x.f.value)}（${x.f.numerator}/${x.f.denominator}）` })) },
    });
  }
  function drawPareto(u) {
    const m = new Map();
    u.forEach((x) => { if (x.Defect_Category_Code && x.Defect_Category_Code !== "NONE") m.set(x.Defect_Category_Code, (m.get(x.Defect_Category_Code) || 0) + 1); });
    const items = [...m.entries()].sort((a, b) => b[1] - a[1]);
    const tot = items.reduce((s, x) => s + x[1], 0);
    let cum = 0;
    if (!items.length) { $("pareto").innerHTML = `<p class="muted">目前篩選條件下沒有不良品。</p>`; return; }
    hbars($("pareto"), items.map(([k, n]) => { cum += n; return { label: codeLabel(codeMap, "DEFECT", k) === k ? codeLabel(codeMap, "FAIL_REASON", k) : codeLabel(codeMap, "DEFECT", k), value: n, text: `${n} 件｜累積 ${Math.round((100 * cum) / tot)}%`, cls: "s-bad" }; }),
      { note: `不良共 ${tot} 件（含前段判退）。` });
  }
  function drawCycle(ct) {
    if (!ct.length) { $("cycle").innerHTML = `<p class="muted">無資料。</p>`; return; }
    const w = 2, mx = Math.ceil(Math.max(...ct) / w) * w;
    const bins = Array.from({ length: mx / w }, (_, i) => ({ a: i * w, n: 0 }));
    ct.forEach((v) => { bins[Math.min(bins.length - 1, Math.floor(v / w))].n++; });
    const md = median(ct), p90 = quantile(ct, 0.9);
    draw($("cycle"), {
      title: "Cycle Time 分布", xDomain: [0, mx], yDomain: [0, Math.max(...bins.map((b) => b.n)) * 1.1], yFormat: (v) => fmtInt(v), yLabel: "件數", xLabel: "小時",
      xTicks: ticks(0, mx, 8).map((t) => ({ x: t, label: String(t) })),
      bars: bins.map((b) => ({ x0: b.a + 0.1, x1: b.a + w - 0.1, y: b.n, title: `${b.a}–${b.a + w} 小時：${b.n} 件` })),
      vlines: [{ x: md, cls: "s-al02", label: `中位數 ${fmtNum(md, 2)}` }, { x: p90, cls: "s-al03", dash: true, label: `P90 ${fmtNum(p90, 2)}`, offset: 16 }],
    });
  }
  function drawUtil() {
    const x = ed.filter((r) => r.Date >= state.from && r.Date <= state.to);
    const eqs = [...new Set(ed.map((r) => r.Equipment_ID))].sort();
    hbars($("util"), eqs.map((e) => {
      const r = x.filter((y) => y.Equipment_ID === e);
      const busy = sum(r, (y) => y.Busy_min), av = sum(r, (y) => y.Available_min), dn = sum(r, (y) => y.Downtime_min);
      return { label: e, segments: [{ v: busy, cls: "s-accent", label: "占用" }, { v: Math.max(0, av - busy), cls: "s-muted", label: "閒置" }, { v: dn, cls: "s-bad", label: "停機" }],
        text: `稼動率 ${fmtPct(av ? busy / av : null, 1)}` };
    }), { note: "稼動率＝占用分鐘總和 ÷ 可用分鐘總和（可用＝班別 480 分鐘 − 停機）；不平均每日百分比。" });
  }
  function drawTraps(u) {
    const df = state.basis === "INPUT_DATE" ? "Input_Date" : "First_Test_Date";
    const groups = new Map();
    u.forEach((x) => { if (!x.Align_Equipment_ID) return; const k = `${x[df]}|${x.Align_Equipment_ID}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); });
    const daily = [...groups.values()].map((g) => fpy(g).value).filter((v) => v != null);
    const b = bundle(u);
    const ov = ed.filter((r) => r.Equipment_ID.startsWith("OV") && r.Date >= state.from && r.Date <= state.to);
    const alignAll = vals(u, "U_IL_Align_First");
    $("traps").innerHTML = `
      <tr><td>FPY</td><td class="n">${fmtPct(b.fpy.value)}<br><small>分子和 ÷ 分母和</small></td><td class="n">${fmtPct(mean(daily))}<br><small>平均「每日×設備」百分比</small></td><td>小樣本日的百分比被放大權重。</td></tr>
      <tr><td>良率分母</td><td class="n">${state.basis === "INPUT_DATE" ? fmtPct(b.finalYield.value) : "不適用"}<br><small>入庫 ÷ 全部投入</small></td><td class="n">${fmtPct(b.fpy.denominator ? b.finalYield.numerator / b.fpy.denominator : null)}<br><small>入庫 ÷ 進入 S07</small></td><td>把 FPY 分母拿來算入庫良率，會忽略前段判退。</td></tr>
      <tr><td>烘烤爐工時</td><td class="n">${fmtInt(sum(ov, (r) => r.Busy_min))} 分<br><small>固化批次占用（一批算一次）</small></td><td class="n">${fmtInt(sum(ov, (r) => r.Unit_Process_min_Sum))} 分<br><small>加總每件產品在爐時間</small></td><td>同爐多件被重複計算。只受日期範圍影響。</td></tr>
      <tr><td>件數</td><td class="n">${fmtInt(u.length)} 件<br><small>唯一產品</small></td><td class="n">≥ ${fmtInt(alignAll.length * 12)} 列<br><small>光學量測列（每件至少 12 列）</small></td><td>四條迴路 × 三個量測階段，再加重工列。</td></tr>`;
  }

  // 事件
  document.querySelectorAll("#basis button").forEach((b) => b.addEventListener("click", () => { state.basis = b.dataset.v; if (state.basis !== "INPUT_DATE") state.phase = "ALL"; render(); }));
  document.querySelectorAll("#ct-scope button").forEach((b) => b.addEventListener("click", () => { state.ct = b.dataset.v; render(); }));
  $("from").addEventListener("change", (e) => { state.from = e.target.value || D0; if (state.from > state.to) state.to = state.from; render(); });
  $("to").addEventListener("change", (e) => { state.to = e.target.value || D1; if (state.to < state.from) state.from = state.to; render(); });
  $("aligner").addEventListener("change", (e) => { state.aligner = e.target.value; render(); });
  $("adhesive").addEventListener("change", (e) => { state.adhesive = e.target.value; render(); });
  $("phase").addEventListener("change", (e) => { state.phase = e.target.value; render(); });
  $("reset").addEventListener("click", () => { Object.assign(state, { basis: "INPUT_DATE", from: D0, to: D1, aligner: "ALL", adhesive: "ALL", phase: "ALL" }); render(); });
  // 支援網址參數（例：?basis=FIRST_TEST_DATE&from=2026-07-08&to=2026-07-14），方便重現驗收案例
  const q = new URLSearchParams(location.search);
  for (const k of ["basis", "from", "to", "aligner", "adhesive", "phase"]) if (q.get(k)) state[k] = q.get(k);
  render();
  onResize(render);
});
