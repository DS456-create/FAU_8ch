// 面試展示模式：Reveal.js 6.0.2（本機 vendor，MIT）＋ 與工程分析模式共用的資料／KPI／追溯模組。
// 本檔只負責簡報版面；所有數字都由共用模組即時計算（不寫死數值、不使用截圖）。
// 不使用 fragment（逐步顯示）：每張投影片的結論一進頁就完整顯示；互動只用於「點選查看細節」。
import { loadJSON, loadTable, fmtPct, fmtInt, fmtNum, fmtTime, esc, codeLabel, showLoadError, dataNoteHtml, wireDataNote } from "../core.js?v=b8fd4f3565";
import { bundle, fpy, selectUnits, by, byDays, vals, mean, sd } from "../kpi.js?v=b8fd4f3565";
import { draw } from "../charts.js?v=b8fd4f3565";
import { routeFlow } from "../route_flow.js?v=b8fd4f3565";
import { e01Story, e01Containment } from "../story.js?v=b8fd4f3565";
import { runAcceptance } from "../acceptance.js?v=b8fd4f3565";
import { loadCore, loadDetail, unitHistory, scenarios } from "../trace.js?v=b8fd4f3565";
import { drawLoopChart } from "../trace_charts.js?v=b8fd4f3565";
import { unitHref, pageHref } from "../context.js?v=b8fd4f3565";
import Reveal from "../../vendor/reveal/reveal.mjs?v=b8fd4f3565";
import Notes from "../../vendor/reveal/plugin/notes.mjs?v=b8fd4f3565";

document.documentElement.dataset.theme = "dark"; // 面試投影固定深色主題（不改寫使用者在工程分析模式的主題設定）
const $ = (id) => document.getElementById(id);
const M = { l: 92, b: 44, t: 22, r: 70 }; // 投影字級較大，座標軸邊界加寬
// 簡報版面固定 1600 × 900：圖表寬度由版面計算（未顯示的投影片沒有 clientWidth，不能依賴量測）
const SL_W = 1600 - 2 * 52;                      // .sl 左右內距 52 px
const C3_W = Math.floor(((SL_W - 24) * 7) / 12); // .p-two 7fr／5fr、間距 24 px
const E2_W = Math.floor((C3_W - 20) / 2);        // E02 左側兩張並排小圖、間距 20 px

async function main() {
  const [C, manifest, flow, stations, pts, lims, evDoc, paramRows, equipDaily, calendar, expected, valRows] = await Promise.all([
    loadCore(), loadJSON("manifest"), loadJSON("station_flow"), loadTable("stations"), loadTable("spc_points"), loadTable("spc_limits"), loadJSON("events"), loadTable("params_public"),
    loadTable("equip_daily"), loadTable("calendar"), loadJSON("kpi_expected"), loadTable("validation_summary")]);
  const { units, meta, codeMap } = C;
  const rowsOf = (n) => (manifest.files.find((f) => f.name === `${n}.json`) || {}).rows;
  const PARAM = Object.fromEntries(paramRows.map((p) => [p.Param_Code, p.Value_Num]));
  const SPEC = meta.spec_limit_dB, ALIM = meta.realign_limit_dB;
  // 資料說明：與工程分析模式頁首同一段文字（低干擾入口，不占投影版面）
  const tb = document.querySelector(".p-toolbar");
  tb.insertAdjacentHTML("beforeend", dataNoteHtml("p-btn"));
  wireDataNote(tb);

  // ---------------- A1 開場數字
  $("a1-stats").innerHTML = [
    [fmtInt(units.length), "件產品（1 件 × 4 條光學迴路）"], [String(stations.length), `個製程站｜${new Set(units.map((u) => u.Input_Date)).size} 個投入工作日`],
    [fmtInt(rowsOf("fact_route")), "筆過站紀錄"], [fmtInt(rowsOf("fact_optical")), "筆光學量測"],
  ].map(([b, s]) => `<div><b>${esc(b)}</b><span>${esc(s)}</span></div>`).join("");

  // ---------------- A2 八站與產品流向（與製程頁共用 route_flow.js；投影版面以 viewBox 等比縮放，不依賴量測寬度）
  routeFlow($("a2-route"), { stations, flowDoc: flow });
  const rej = units.filter((u) => u.Entered_S04_Flag === 0);
  const dsp = flow.dispositions;
  $("a2-disp").innerHTML = `<b>S08 最終處置（${fmtInt(dsp.STORE + dsp.SCRAP + dsp.RTV)} 件）：</b><span class="v-ok">合格入庫 ${fmtInt(dsp.STORE)}</span>｜<span class="v-bad">報廢 ${fmtInt(dsp.SCRAP)}</span>｜退回供應商 ${fmtInt(dsp.RTV)}`;

  // ---------------- B1 KPI（與工程分析模式同一個 bundle()）
  const b = bundle(units);
  const k = (lbl, val, frac, cls = "") => `<div><div class="lbl">${esc(lbl)}</div><div class="val ${cls}">${val}</div><div class="frac">${frac}</div></div>`;
  $("b1-kpis").innerHTML = [
    k("首次測試良率 FPY", fmtPct(b.fpy.value), `${fmtInt(b.fpy.numerator)} / ${fmtInt(b.fpy.denominator)} 件`),
    k("最終入庫良率", fmtPct(b.finalYield.value), `${fmtInt(b.finalYield.numerator)} / ${fmtInt(b.finalYield.denominator)} 件`),
    k("重新對準（唯一產品）", `${fmtInt(b.realign.numerator)} 件`, `${fmtPct(b.realign.value)}｜分母 ${fmtInt(b.realign.denominator)}（經過 S04）`, "warn"),
    k("確認重測（唯一產品）", `${fmtInt(b.retest.numerator)} 件`, `${fmtPct(b.retest.value)}｜分母 ${fmtInt(b.retest.denominator)}（進入 S07）`, "warn"),
  ].join("");
  $("b1-callout").innerHTML = `兩個良率的<strong>分母不同</strong>：FPY ÷ ${fmtInt(b.fpy.denominator)}（進入 S07 首測），入庫良率 ÷ ${fmtInt(b.finalYield.denominator)}（全部投入，含前段判退 ${rej.length} 件）。
    重新對準的 ${fmtInt(b.realign.numerator * 4)} 筆、確認重測的 ${fmtInt(b.retest.numerator * 4)} 筆是「件數 × 4 迴路」的量測列，不能當件數。`;
  // 分母結構：三列比例條（寬度＝件數比例，小區段保留最小可見寬度並以文字標示實際件數）
  const ffail = b.fpy.denominator - b.fpy.numerator;
  const bar = (title, note, segs) => {
    const tot = segs.reduce((s, x) => s + x[1], 0);
    return `<div class="dn-row"><div class="dn-h"><b>${esc(title)}</b><span>${esc(note)}</span></div>
      <div class="dn-bar">${segs.map(([l, n, c]) => `<span class="${c}" style="flex:${Math.max(n / tot, 0.012)}" title="${esc(l)} ${fmtInt(n)} 件"></span>`).join("")}</div>
      <div class="dn-lg">${segs.map(([l, n, c]) => `<span><i class="${c}"></i>${esc(l)} <b>${fmtInt(n)}</b></span>`).join("")}</div></div>`;
  };
  $("b1-denom").innerHTML = [
    bar(`全部投入 ${fmtInt(units.length)} 件`, "入庫良率的分母", [["進入 S07 首測", b.fpy.denominator, "dn-a"], ["前段判退（未進 S07）", rej.length, "dn-bad"]]),
    bar(`進入 S07 首測 ${fmtInt(b.fpy.denominator)} 件`, "FPY 的分母", [["首次合格", b.fpy.numerator, "dn-ok"], ["首測不合格 → 確認重測", ffail, "dn-warn"]]),
    bar(`S08 最終處置 ${fmtInt(dsp.STORE + dsp.SCRAP + dsp.RTV)} 件`, "入庫良率的分子＝合格入庫", [["合格入庫", dsp.STORE, "dn-ok"], ["報廢", dsp.SCRAP, "dn-bad"], ["退回供應商", dsp.RTV, "dn-muted"]]),
  ].join("");

  // ---------------- B2 每日 FPY（互動：設備切換、點選日期）
  const days = [...new Set(units.map((u) => u.Input_Date))].sort();
  const wd = new Map(units.map((u) => [u.Input_Date, u.Input_Day_Seq]));
  let eqB2 = "ALL";
  const TRIAL = [15, 17]; // E02 材料試驗的投入工作日
  const frac = (f) => `${f.numerator}/${f.denominator}`;
  const inTrial = (d) => wd.get(d) >= TRIAL[0] && wd.get(d) <= TRIAL[1];
  /** 低點由誰造成：試驗日看 ADH-B，其餘日子看當日首測不合格最多的對準設備 */
  const lowBy = (rows, d) => {
    const x = rows.filter((u) => u.Input_Date === d);
    if (inTrial(d)) return { who: "ADH-B", f: fpy(by(x, "Adhesive_Type", "ADH-B")), ref: `ADH-A ${frac(fpy(by(x, "Adhesive_Type", "ADH-A")))}` };
    const w = ["AL-01", "AL-02", "AL-03"].map((q) => ({ who: q, f: fpy(by(x, "Align_Equipment_ID", q)) })).sort((p, q) => (q.f.denominator - q.f.numerator) - (p.f.denominator - p.f.numerator))[0];
    return { ...w, ref: null };
  };
  const LOW = 0.95;
  const R = {};
  R.b2 = (el) => {
    const u = selectUnits(units, { basis: "INPUT_DATE", aligner: eqB2, adhesive: "ALL" });
    const g = days.map((d) => ({ d, f: fpy(u.filter((x) => x.Input_Date === d)) }));
    const lo = Math.min(0.8, ...g.filter((x) => x.f.value != null).map((x) => x.f.value - 0.02));
    const y0 = Math.floor(lo * 20) / 20;
    const at = (n) => days.findIndex((d) => wd.get(d) === n);
    const a6 = at(6), a10 = at(10), t0 = at(TRIAL[0]), t1 = at(TRIAL[1]);
    const YT = 1.02; // 上緣留白：區間標籤不壓到 100% 的點
    draw(el, {
      title: "每日 FPY", height: 470, width: SL_W, margin: M, xTickGap: 62, xDomain: [-0.6, days.length - 0.4], yDomain: [y0, YT], yFormat: (v) => `${Math.round(v * 100)}%`, yLabel: "FPY（依產品投入日）", yLabelX: 18,
      xTicks: days.map((d, i) => ({ x: i, label: d.slice(5).replace("-", "/") })),
      bars: [{ x0: a6 - 0.5, x1: a10 + 0.5, y: YT, cls: "soft", title: "工作日 6–10（E01 異常期，事後劃定）" },
        { x0: t0 - 0.5, x1: t1 + 0.5, y: YT, cls: "soft", title: "工作日 15–17（E02 材料試驗：ADH-A／ADH-B 同期各半）" }],
      vlines: [{ x: a6 - 0.5, label: "工作日 6–10（E01 異常期，事後劃定）", cls: "s-muted" }, { x: t0 - 0.5, label: "工作日 15–17（E02 材料試驗）", cls: "s-muted" }],
      hlines: [{ y: b.fpy.value, dash: true, label: `全期間 FPY ${fmtPct(b.fpy.value)}`, cls: "s-muted" }],
      lines: [{ pts: g.map((x, i) => [i, x.f.value]), cls: "s-accent", width: 3 }],
      points: g.map((x, i) => ({ x: i, y: x.f.value, i, r: 8, cls: x.f.value != null && x.f.value < LOW ? "s-bad" : "s-accent", shape: x.f.value != null && x.f.value < LOW ? "diamond" : "circle",
        title: `${x.d}（工作日 ${wd.get(x.d)}）：${x.f.numerator}/${x.f.denominator} = ${fmtPct(x.f.value)}` })),
      labels: eqB2 !== "ALL" ? [] : g.map((x, i) => ({ x, i })).filter(({ x }) => x.f.value != null && x.f.value < LOW).map(({ x, i }) => {
        const w = lowBy(u, x.d);
        return { x: i, y: x.f.value, dx: 14, dy: 24, text: `${w.who} ${frac(w.f)}`, fill: "var(--text)", bold: true, size: 18 };
      }),
      onPoint: (i) => {
        const x = g[i];
        $("b2-readout").innerHTML = `<b class="mono">${x.d}</b>（工作日 ${wd.get(x.d)}）｜${eqB2 === "ALL" ? "全部設備" : eqB2}：首次合格 <b>${x.f.numerator}</b> ÷ 進入 S07 <b>${x.f.denominator}</b> 件 ＝ <b>${fmtPct(x.f.value)}</b>
          ${x.f.denominator < 20 ? "｜<span class=\"v-warn\">樣本小，單日百分比波動大</span>" : ""}${inTrial(x.d) ? (() => { const w = lowBy(u, x.d); return `<br>E02 試驗日分材料：${w.ref}、ADH-B ${frac(w.f)}`; })() : ""}`;
      },
    });
    el.dataset.eq = eqB2;
  };
  const b2Hint = () => {
    if (eqB2 !== "ALL") return "點選某一天的點，查看分子與分母。";
    const lows = days.filter((d) => { const f = fpy(units.filter((x) => x.Input_Date === d)); return f.value != null && f.value < LOW; });
    const say = (d) => { const w = lowBy(units, d); return `${+d.slice(5, 7)}/${+d.slice(8)} ${w.who} ${frac(w.f)}${w.ref ? `（同日 ${w.ref}）` : ""}`; };
    const e1 = lows.filter((d) => !inTrial(d)), e2 = lows.filter(inTrial);
    return `低於 95% 的日子有兩種主要來源（件數＝首次合格／進入 S07）：<b>設備（E01）</b>${e1.map(say).join("、")}；<b>試驗材料（E02）</b>${e2.map(say).join("、")}。`;
  };
  $("b2-readout").innerHTML = b2Hint();
  document.querySelectorAll("#b2-eq button").forEach((bt) => bt.addEventListener("click", () => {
    eqB2 = bt.dataset.v;
    document.querySelectorAll("#b2-eq button").forEach((x) => x.setAttribute("aria-pressed", String(x === bt)));
    $("b2-readout").innerHTML = b2Hint();
    R.b2($("b2-chart"));
  }));

  // ---------------- C1 E01 摘要（與工程分析模式 E01 頁共用 story.js：同一套計算、同一份事件文字；四張卡片同時完整顯示）
  const e01 = evDoc.events.filter((e) => e.Event_Group === "E01");
  const S = e01Story({ units, pts, lims, events: e01, fmt: { num: (v) => fmtNum(v), int: fmtInt, pct: (v) => fmtPct(v), time: fmtTime } });
  const { base, abn, imp } = S.periods;
  $("c1-kpis").innerHTML = [
    k("AL-03 基準期（工作日 1–5）", `${fmtNum(base.m)}`, `dB｜產品 SD ${fmtNum(base.s)}｜n = ${base.n}`),
    k("AL-03 異常期（工作日 6–10）", `${fmtNum(abn.m)}`, `dB｜產品 SD ${fmtNum(abn.s)}｜n = ${abn.n}`, "bad"),
    k("AL-03 改善後（工作日 14–20）", `${fmtNum(imp.m)}`, `dB｜產品 SD ${fmtNum(imp.s)}｜n = ${imp.n}`, "ok"),
    k("E01 追溯範圍／實際隔離", `${S.scope.length}／${S.held.length}`, "件｜起點＝監控期首個訊號日"),
  ].join("");
  $("c1-steps").innerHTML = S.steps.map((s, i) => `<li class="${s.cls}" data-step="${s.key}"><time><span class="n">${i + 1}</span>${esc(s.timeText)}</time><b>${esc(s.title)}</b>
    <dl>${s.facts.map(([kk, v]) => `<dt>${esc(kk)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>${s.note ? `<p class="note">${esc(s.note)}</p>` : ""}</li>`).join("");

  // ---------------- C2 AL-03 管制圖（互動：點選 → 產品 → 完整履歷）
  const U = C.U;
  const cid = "SPC-AL03-ALIGN", L = lims.find((l) => l.Chart_ID === cid);
  const all = pts.filter((p) => p.Chart_ID === cid).sort((a, z) => a.Point_Seq - z.Point_Seq);
  const mon = all.filter((p) => p.SPC_Phase_Code === "MONITOR");
  R.c2 = (el) => {
    const xt = [];
    all.forEach((p, i) => { const d = p.Point_Time.slice(5, 10); if (!xt.length || xt[xt.length - 1].d !== d) xt.push({ x: i, d, label: d.replace("-", "/") }); });
    const lastBase = all.reduce((kk, p, i) => (p.SPC_Phase_Code === "BASELINE" ? i : kk), 0);
    const vs = all.map((p) => p.Value_dB);
    draw(el, {
      title: "AL-03 對準後損耗管制圖", height: 436, width: SL_W, margin: { ...M, r: 118 }, xTickGap: 74, xDomain: [-1, all.length], yDomain: [Math.floor(Math.min(...vs, L.LCL_dB) * 10) / 10 - 0.1, Math.ceil(Math.max(...vs) * 10) / 10 + 0.1],
      yFormat: (v) => fmtNum(v, 1), yLabel: "插入損耗（dB）", yLabelX: 18, xTicks: xt,
      hlines: [{ y: L.CL_dB }, { y: L.UCL_dB, dash: true }, { y: L.LCL_dB, dash: true }],
      // 界限數值標在繪圖區右側留白，不壓到管制點
      labels: [["UCL", L.UCL_dB], ["CL", L.CL_dB], ["LCL", L.LCL_dB]].map(([t, v]) => ({ x: all.length, y: v, dx: 8, dy: 6, text: `${t} ${fmtNum(v)}`, fill: "var(--text)", size: 17 })),
      vlines: [{ x: lastBase + 0.5, label: "監控期 ▶" }],
      lines: [{ pts: all.map((p, i) => [i, p.Value_dB]), cls: "s-al03", width: 1 }],
      points: all.map((p, i) => {
        const r1 = p.Rule1_Flag === 1, r2 = p.Rule2_Flag === 1;
        return { x: i, y: p.Value_dB, i, cls: r1 ? "s-bad" : "s-al03", shape: r1 ? "diamond" : r2 ? "triangle" : "circle", r: r1 || r2 ? 7 : 3.6, hollow: r1 || r2,
          title: `${p.Unit_ID}｜${fmtTime(p.Point_Time)}｜${fmtNum(p.Value_dB)} dB${r1 ? "｜規則1" : ""}${r2 ? "｜規則2" : ""}` };
      }),
      onPoint: (i) => {
        const p = all[i], u = U.get(p.Unit_ID);
        $("c2-readout").innerHTML = `<b class="mono">${esc(p.Unit_ID)}</b>｜${esc(fmtTime(p.Point_Time))}｜個別值 <b>${fmtNum(p.Value_dB)} dB</b>${p.Signal_Flag ? `｜<span class="v-bad">${p.Rule1_Flag ? "規則 1 超出界限" : "規則 2 連續同側"}</span>` : "｜無訊號"}
          ｜首測 ${esc(codeLabel(codeMap, "FIRST_RESULT", u.First_Test_Result_Code))}｜處置 ${esc(codeLabel(codeMap, "DISPOSITION", u.Final_Disposition_Code))}
          <a class="link-btn" id="c2-link" href="${unitHref(p.Unit_ID, { label: "面試展示：AL-03 管制圖", from: "presentation/#/c2" })}">開啟完整產品履歷 →</a>`;
      },
    });
  };

  $("c2-count").textContent = `基準期 ${L.Baseline_N} 點｜監控期 ${mon.length} 點：規則 1 ${mon.filter((p) => p.Rule1_Flag).length}、規則 2 ${mon.filter((p) => p.Rule2_Flag).length}`;

  // C2 下半：Y 偏移的群體證據（母體＝該期投入並由該設備對準的產品；旗標取自最後一次對準的 Y 估計平均）
  const yShift = (eq, a, z) => {
    const v = byDays(by(units, "Align_Equipment_ID", eq), a, z).filter((u) => u.Align_Y_Shift_Obs_Flag != null);
    const hit = v.filter((u) => u.Align_Y_Shift_Obs_Flag === 1), miss = v.filter((u) => u.Align_Y_Shift_Obs_Flag !== 1);
    const ng = (x) => x.filter((u) => u.First_Pass_Flag === 0).length;
    return { k: hit.length, n: v.length, r: hit.length / v.length, ngHit: ng(hit), ngMiss: ng(miss), miss: miss.length };
  };
  const Y = { base: yShift("AL-03", 1, 5), abn: yShift("AL-03", 6, 10), imp: yShift("AL-03", 14, 20), a1: yShift("AL-01", 6, 10), a2: yShift("AL-02", 6, 10) };
  const YMAX = 0.4; // 長條共同刻度：滿格 = 40%
  const evRow = (lbl, y, cls) => `<div class="ev-row" data-k="${y.k}" data-n="${y.n}"><span>${esc(lbl)}</span><span class="ev-bar"><i class="${cls}" style="width:${Math.max(y.k ? 0.8 : 0, (100 * y.r) / YMAX)}%"></i></span><b>${y.k}/${y.n}<small>${fmtPct(y.r, 1)}</small></b></div>`;
  $("c2-evi").innerHTML = `<p class="ev-h"><b>對準 Y 偏移的產品比例</b>（最後一次對準 Y 估計平均 ≤ ${fmtNum(PARAM.OBS_Y_SHIFT_FLAG_UM, 2)} μm 的件數 ÷ 該期由該設備對準的件數）</p>
    <div><h3>AL-03 跨期</h3>${evRow("基準期", Y.base, "dn-muted")}${evRow("異常期", Y.abn, "dn-bad")}${evRow("改善後", Y.imp, "dn-ok")}</div>
    <div><h3>同一異常期（工作日 6–10）</h3>${evRow("AL-01", Y.a1, "dn-muted")}${evRow("AL-02", Y.a2, "dn-muted")}${evRow("AL-03", Y.abn, "dn-bad")}</div>
    <dl><dt>統計關聯</dt><dd>異常期 ${Y.abn.ngHit + Y.abn.ngMiss} 件首測不合格，${Y.abn.ngMiss ? `${Y.abn.ngHit} 件` : "全部"}落在這 ${Y.abn.k} 件內（其餘 ${Y.abn.miss} 件：${Y.abn.ngMiss} 件）</dd>
      <dt>根因假設</dt><dd>Y 軸回程誤差 → 搜尋提前終止 → 殘留 Y 偏移</dd>
      <dt>情境設定</dt><dd>回程誤差檢查是模擬事件紀錄，沒有原始資料表</dd>
      <dt>改善驗證</dt><dd>比例回到 ${Y.imp.k}/${Y.imp.n}；只有 7 個工作日，非長期證明</dd></dl>`;

  // ---------------- C3 代表性產品（按需載入明細；與產品履歷頁同一個 unitHistory／drawLoopChart）
  const sc = scenarios(units, pts).find((s) => s.key === "e01scrap"); // 群體異常與單件證據一致的產品（可觀察 Y 偏移＋首測不合格）；監控期首個訊號那一件仍在產品履歷頁的情境清單
  R.c3 = async (el) => {
    $("c3-facts").innerHTML = `<p class="loading">載入明細資料中…</p>`;
    const T = await loadDetail();
    const H = unitHistory(T, sc.id);
    const u = H.unit, sp = H.spc.find((s) => s.point.Chart_ID === cid);
    $("c3-title").textContent = `代表性產品追溯：${H.id}（對準時合格，固化後超限）`;
    drawLoopChart(el, H, { spec: SPEC, align: ALIM, height: 590, width: C3_W, margin: { l: 92, b: 44, t: 18, r: 80 }, pointR: 7, labelSize: 18, xTickGap: 80,
      onMeas: ({ m, s }) => { $("c3-readout").innerHTML = `<b class="mono">${esc(m.Meas_ID)}</b>｜${esc(s.zh)}｜${esc(m.Loop_ID)}｜P<sub>ref</sub> ${fmtNum(m.P_Ref_dBm)} dBm − P<sub>out</sub> ${fmtNum(m.P_Out_dBm)} dBm ＝ <b>${fmtNum(m.IL_dB)} dB</b>（門檻 ${fmtNum(m.Limit_dB, 1)}）`; } });
    // 迴路名稱標籤：靠右對齊並保持最小間距，數值接近的迴路不互相重疊
    const lb = [...el.querySelectorAll("svg > text")].filter((t) => /^LP-0\d$/.test(t.textContent)).sort((p, q) => p.getAttribute("y") - q.getAttribute("y"));
    const lx = Math.max(...lb.map((t) => +t.getAttribute("x"))) + 12;
    lb.reduce((prev, t) => { const y = Math.max(+t.getAttribute("y"), prev + 21); t.setAttribute("x", lx); t.setAttribute("y", y); return y; }, -1e9);
    const ff = H.stages.find((s) => s.key === "FINAL|FIRST"), pc = H.stages.find((s) => s.key === "POST_CURE|FIRST") || H.stages.find((s) => s.key.startsWith("POST_CURE"));
    const al = H.stages.filter((s) => s.key.startsWith("ALIGN")).pop(); // 最後一次對準（ΔIL_cure 的基準）
    const xMean = mean(al.rows.filter(Boolean).flatMap((m) => [m.X_In_Est_um, m.X_Out_Est_um]));
    const okNg = (s) => (s.worst.il <= s.limit ? `<span class="v-ok">≤ ${fmtNum(s.limit, 1)}</span>` : `<span class="v-bad">> ${fmtNum(s.limit, 1)}</span>`);
    const line = (s) => `平均 ${fmtNum(s.mean)}｜最差 ${s.worst.loop} ${fmtNum(s.worst.il)} dB ${okNg(s)}`;
    const adhMean = mean(vals(by(units, "Adhesive_Type", u.Adhesive_Type), "U_DIL_Cure"));
    $("c3-facts").innerHTML = `<div class="tags">${H.flags.e01Scope ? `<span class="badge warn">E01 追溯範圍</span>` : ""}${sp && sp.point.Rule1_Flag ? `<span class="badge warn">SPC 規則 1 超界</span>` : ""}
        <span class="badge ${u.Store_Flag ? "ok" : "bad"}">${esc(codeLabel(codeMap, "DISPOSITION", u.Final_Disposition_Code))}</span></div>
      <dl><dt>投入日</dt><dd>${esc(u.Input_Date)}（工作日 ${u.Input_Day_Seq}，${esc(u.Align_Equipment_ID)}）</dd>
        <dt>對準位置估計</dt><dd>X ${fmtNum(xMean)}｜Y <b class="${u.Align_Y_Shift_Obs_Flag ? "v-bad" : ""}">${fmtNum(u.Align_Y_Est_Mean_um, 3)} μm</b></dd>
        <dt>對準後</dt><dd>${line(al)}</dd>
        <dt>固化後</dt><dd>${line(pc)}</dd>
        <dt>ΔIL_cure</dt><dd>+${fmtNum(H.summary.dILMean)} dB（${esc(u.Adhesive_Type)} 全體平均 ${fmtNum(adhMean)}）</dd>
        <dt>S07 首測</dt><dd>最差 ${ff.worst.loop} ${fmtNum(ff.worst.il)} dB → ${u.First_Pass_Flag ? "合格" : "不合格"}</dd></dl>
      <div class="p-why" id="c3-why"><b>症狀不等於根因</b>
        <p><i>症狀</i>規則分類「${esc(codeLabel(codeMap, "FAIL_REASON", u.First_Fail_Reason_Code))}」：固化後才超限。</p>
        <p><i>線索</i>對準時已帶 Y 偏移（≤ ${fmtNum(PARAM.OBS_Y_SHIFT_FLAG_UM, 2)} μm），AL-03 異常期有 ${Y.abn.k}/${Y.abn.n} 件如此。</p>
        <p><i>限制</i>單看這一件，不能判定設備異常是唯一根因；根因靠跨設備、跨期比較與設備調查。</p></div>
      <p><a class="link-btn" id="c3-link" href="${unitHref(H.id, { label: "面試展示：E01 代表性產品", from: "presentation/#/c3" })}">開啟完整產品履歷 →</a></p>`;
    // 返回位置寫死為本張投影片：C3 在 slidechanged 時繪製，此時 Reveal 可能尚未更新網址 hash，用 herePath() 會記成上一張（#/c2）
    el.dataset.unit = H.id;
  };

  // ---------------- C4 圍堵範圍與口徑對帳（與 E01 頁 ④⑤ 共用 story.js 的 e01Containment；同一套計算）
  {
    const K = e01Containment({ units, pts, events: e01 });
    const md = (t) => `${+t.slice(5, 7)}/${+t.slice(8, 10)} ${t.slice(11, 16)}`;
    const fs = K.firstSig;
    $("c4-contain").innerHTML = `<h3>④ 圍堵範圍：起點用停機當下看得到的時間</h3>
      <ol class="p-flow">
        <li><time>${md(fs.Point_Time)}</time><b>監控期首個規則 1 訊號</b><span class="mono">${esc(fs.Unit_ID)}</span></li>
        <li><time>${md(K.stopAt)}</time><b>AL-03 停機</b><span>往回劃定追溯範圍</span></li>
        <li><time>${md(K.scopeStart)} 起</time><b>起點＝訊號當日開工</b><span>期間在 AL-03 對準的產品</span></li>
      </ol>
      ${bar(`追溯範圍 ${fmtInt(K.scope.length)} 件`, "依產品當時所在位置處置", [["庫存隔離（已入庫）", K.hold.stock, "dn-warn"], ["在製品暫停", K.hold.wip, "dn-a"], ["隔離前已報廢", K.hold.scrapped, "dn-muted"]])}
      ${bar(`實際隔離 ${fmtInt(K.held.length)} 件`, "依最終測試資料複判", [["合格入庫", K.heldStore, "dn-ok"], ["報廢", K.heldScrap, "dn-bad"]])}
      ${K.baseOver.length ? `<p class="p-note">基準期另有 ${K.baseOver.length} 點（${esc(K.baseOver.map((p) => p.Unit_ID).join("、"))}）略高於事後算出的 UCL：基準期用來建立界限，不計為監控訊號。</p>` : ""}`;
    const ds = [...new Set(K.recon.map((r) => r.byInput.denominator - r.byEvent.denominator))];
    const cell = (f) => `${f.numerator}/${f.denominator} <small>${fmtPct(f.value)}</small>`;
    $("c4-recon").innerHTML = `<h3>⑤ 口徑對帳：同一個「改善後 FPY」，${ds.length === 1 ? `分母差 ${ds[0]} 件` : "分母不同"}</h3>
      <table class="p-table"><thead><tr><th>對準設備</th><th class="n">投入日口徑<small>工作日 14–20，只 ADH-A</small></th><th class="n">結案時點口徑<small>${md(K.tClose)} 已首測者，只 ADH-A</small></th><th class="n">分母差<small>結案−投入日</small></th></tr></thead>
        <tbody>${K.recon.map((r) => `<tr><td class="mono">${r.eq}</td><td class="n">${cell(r.byInput)}</td><td class="n">${cell(r.byEvent)}</td><td class="n">${r.byEvent.denominator - r.byInput.denominator}</td></tr>`).join("")}</tbody></table>
      <div class="p-why"><b>兩個數字都正確，但不能放在同一張圖比較</b>
        <p><i>投入日</i>儀表板依產品投入日分組：期間投入、進入 S07 的產品全部算進來。</p>
        <p><i>事件時點</i>結案紀錄只能用結案當下已有首測結果的產品，之後才首測的不算。</p>
        <p><i>做法</i>報告數字時寫明分子、分母與口徑。</p></div>
      <p><a class="link-btn" id="c4-link" href="${pageHref("e01/", { label: "面試展示：E01 圍堵與對帳", from: "presentation/#/c4" })}">開啟 E01 深入分析 →</a></p>`;
  }

  // ---------------- E02 材料固化比較（與 E02 頁同一批產品、同一組欄位：試驗日投入、以產品為樣本）
  {
    const trial = byDays(units, ...TRIAL);
    const grp = (m) => { const x = by(trial, "Adhesive_Type", m); const c = (k2) => { const v = vals(x, k2); return { n: v.length, m: mean(v), s: sd(v) }; }; return { x, pre: c("U_IL_Align_Last"), dil: c("U_DIL_Cure"), f: fpy(x) }; };
    const A = grp("ADH-A"), B = grp("ADH-B");

    // E02 實驗設計（結果之前）：設計文字與 E02 頁「實驗設計」一致；時間取自試驗計畫事件；分配件數由同一批試驗產品計數
    const plan = evDoc.events.find((e) => e.Event_ID === "EV-E02-01") || {};
    const tDays = [...new Set(trial.map((u) => u.Input_Date))].sort();
    const dmd = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
    $("e02p-design").innerHTML = `<p class="p-meta">試驗計畫紀錄：<b class="mono">${esc(fmtTime(plan.known_at))}</b>（試驗第一天開工，結果出來之前）</p>
      <dl class="p-dl">
        <dt>目的</dt><dd>評估試驗黏著劑 ADH-B 能否替代原材料 ADH-A</dd>
        <dt>同期對照</dt><dd>${dmd(tDays[0])}–${dmd(tDays[tDays.length - 1])} 同一產線；依序號<b>固定交錯</b>：偶數 ADH-B、奇數 ADH-A（不是隨機分配）</dd>
        <dt>主要指標</dt><dd>ΔIL_cure＝同一產品、同一迴路的 S06 固化後 − S04 最後一次對準（配對差）</dd>
        <dt>樣本單位</dt><dd>產品：四條迴路先平均；四條迴路共享同一次對準與固化，不是四個獨立樣本</dd>
        <dt>分層</dt><dd>記錄每件的對準設備與烘烤爐，結果逐層檢查方向是否一致</dd>
      </dl>
      <div class="p-why warn"><b>試驗前就知道的限制</b><p>每種材料只有一個批次、只有三天；結果只代表本合成資料，不是真實材料特性。</p></div>`;
    const keysOf = (col) => [...new Set(trial.map((u) => u[col]).filter(Boolean))].sort();
    const tbl = (cap, col, keys, lab = (x) => x) => `<table class="p-table sm"><caption>${esc(cap)}</caption><thead><tr><th></th><th class="n ad-a">ADH-A</th><th class="n ad-b">ADH-B</th></tr></thead>
      <tbody>${keys.map((key) => `<tr><td class="mono">${esc(lab(key))}</td>${[A.x, B.x].map((g) => `<td class="n">${g.filter((u) => u[col] === key).length}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    const noEq = [A.x, B.x].map((g) => g.filter((u) => !u.Align_Equipment_ID).length);
    $("e02p-alloc").innerHTML = `<h3>實際分配（件數）</h3>
      <div class="p-alloc">${tbl("投入日", "Input_Date", tDays, dmd)}${tbl("對準設備", "Align_Equipment_ID", keysOf("Align_Equipment_ID"))}${tbl("烘烤爐", "Cure_Oven_ID", keysOf("Cure_Oven_ID"))}</div>
      <p class="p-note">投入 ADH-A ${A.x.length} 件、ADH-B ${B.x.length} 件。對準設備與烘烤爐依排程自然分派，計畫沒有刻意平衡；未進入 S04 的 ${noEq[0]}＋${noEq[1]} 件（前段判退）沒有設備紀錄，不列入後兩表。</p>
      <div class="p-why"><b>為什麼要先看分配</b><p>每一層兩種材料都有足夠件數，下一頁才能逐層比較；如果某台烘烤爐只燒一種材料，材料與烘烤爐的影響就分不開。</p></div>`;

    const diff = B.dil.m - A.dil.m;
    $("e02-title").textContent = `E02 材料比較：固化前幾乎相同，固化後 ADH-B 多增加 ${fmtNum(diff)} dB`;
    const pair = (a2, b2) => `<span class="ad-a">${a2}</span><small> vs </small><span class="ad-b">${b2}</span>`;
    $("e02-kpis").innerHTML = [
      k("固化前損耗（A vs B）", pair(fmtNum(A.pre.m), fmtNum(B.pre.m)), `dB｜產品平均｜n = ${A.pre.n}、${B.pre.n}`),
      k("固化增加量 ΔIL_cure（A vs B）", pair(fmtNum(A.dil.m), fmtNum(B.dil.m)), `dB｜同件配對平均｜n = ${A.dil.n}、${B.dil.n}`),
      k("首次測試良率 FPY（A vs B）", pair(fmtPct(A.f.value, 1), fmtPct(B.f.value, 1)), `A ${frac(A.f)}、B ${frac(B.f)} 件`),
    ].join("");
    // 分層一致性：每一台對準設備、每一台烘烤爐都是 B > A 才寫「都一致」
    const strata = (col) => [...new Set(trial.map((u) => u[col]).filter(Boolean))].map((q) => mean(vals(by(B.x, col, q), "U_DIL_Cure")) - mean(vals(by(A.x, col, q), "U_DIL_Cure")));
    const sA = strata("Align_Equipment_ID"), sO = strata("Cure_Oven_ID"), same = [...sA, ...sO].every((d) => d > 0);
    $("e02-facts").innerHTML = `<dl>
        <dt>設計</dt><dd>同三天、同產線的同期對照；依序號固定交錯，各投入 ${A.x.length} 件（共 ${trial.length}）</dd>
        <dt>判斷</dt><dd>固化前看不出差異，固化後才分開；${same ? `${sA.length} 台對準設備、${sO.length} 台烘烤爐方向都一致` : "分層方向不一致"} → 差異與材料相關</dd>
        <dt>決定</dt><dd>ADH-B 不導入量產；向供應商索取固化收縮率資料</dd></dl>
      <div class="p-why warn"><b>結論的限制</b>
        <p><i>機制</i>「收縮較大」只是假設，尚未驗證。</p>
        <p><i>設計</i>非隨機分配、每種材料一個批次、只有三天。</p>
        <p><i>資料</i>合成模擬資料，不是真實工廠實驗。</p></div>
      <p><a class="link-btn" id="e02-link" href="${pageHref("e02/", { label: "面試展示：E02 材料比較", from: "presentation/#/e02" })}">開啟 E02 深入分析 →</a></p>`;
    R.e02 = () => {
      const cols = [["e02-pre", "U_IL_Align_Last", "pre", "固化前插入損耗（dB）"], ["e02-dil", "U_DIL_Cure", "dil", "固化增加量 ΔIL_cure（dB）"]];
      const rng = cols.map(([, c]) => { const v = vals(trial, c); return [Math.min(...v), Math.max(...v)]; });
      const EH = 490;
      const span = Math.max(...rng.map(([a, z]) => z - a)) * 1.2; // 兩圖縱軸跨距相同，差異大小可以直接目視比較
      cols.forEach(([id, c, key, yLabel], ci) => {
        const lo = rng[ci][0] - span * 0.04;
        const pt = (g, x) => g.x.filter((u) => u[c] != null).map((u, i) => ({ x: x + (((i * 9301 + 49297) % 233280) / 233280 - 0.5) * 0.5, y: u[c], r: 4, cls: x ? "s-adhb" : "s-adha", title: `${u.Unit_ID}：${fmtNum(u[c])} dB` }));
        draw($(id), {
          title: yLabel, height: EH, width: E2_W, margin: { l: 78, b: 40, t: 16, r: 14 }, xDomain: [-0.5, 1.5], yDomain: [lo, lo + span], yFormat: (v) => fmtNum(v, 1), yLabel, yLabelX: 18, xTickGap: 60,
          xTicks: [{ x: 0, label: "ADH-A" }, { x: 1, label: "ADH-B" }],
          points: [...pt(A, 0), ...pt(B, 1)],
          hlines: [], lines: [],
          labels: [A, B].map((g, x) => ({ x, y: lo + span, dy: 24, anchor: "middle", text: `平均 ${fmtNum(g[key].m)}`, fill: "var(--text)", bold: true, size: 21 })),
        });
        // 平均線畫在點的上層，才不會被點遮住
        const svg = $(id).querySelector("svg");
        [A, B].forEach((g, x) => {
          const iw = E2_W - 92, X = (v) => 78 + ((v + 0.5) / 2) * iw, yy = 16 + (EH - 56) * (1 - (g[key].m - lo) / span);
          svg.insertAdjacentHTML("beforeend", `<line class="mean" x1="${X(x - 0.36)}" x2="${X(x + 0.36)}" y1="${yy}" y2="${yy}"/>`);
        });
      });
    };
  }

  // ---------------- 物理：對準偏差與耦合損耗（與物理頁計算器 B 同一教學公式、同一組公開名義參數 params_public）
  const W0 = PARAM.W_EFF_UM, B0 = PARAM.IL_BASE_FACET_DB, YF = Math.abs(PARAM.OBS_Y_SHIFT_FLAG_UM);
  const etaR = (r) => Math.exp(-(r * r) / (W0 * W0));
  const facetIL = (r) => B0 - 10 * Math.log10(etaR(r));
  const R1 = W0 * Math.sqrt(0.1 * Math.log(10)); // 比完美對準多 1 dB 的徑向偏移（1 dB 對準容差）
  const PH = [[0, "完美對準"], [YF, `偏移 ${fmtNum(YF, 2)} μm（Y 偏移旗標門檻）`], [2 * YF, `偏移 ${fmtNum(2 * YF, 2)} μm`], [R1, `1 dB 容差 ±${fmtNum(R1, 2)} μm`]];
  R.phys = (el) => {
    const RM = 2;
    const xs = Array.from({ length: 101 }, (_, i) => (RM * i) / 100);
    draw(el, {
      title: "單一接口損耗 vs 徑向偏移", height: 552, width: C3_W, margin: { l: 92, b: 66, t: 22, r: 40 }, xDomain: [0, RM], yDomain: [B0 - 0.1, Math.ceil(facetIL(RM) * 2) / 2],
      yFormat: (v) => fmtNum(v, 1), yLabel: "單一接口損耗（dB）", yLabelX: 18, xLabel: "徑向偏移 r（μm）", xTickGap: 60,
      xTicks: [0, 0.5, 1, 1.5, 2].map((t) => ({ x: t, label: String(t) })),
      lines: [{ pts: xs.map((x) => [x, facetIL(x)]), cls: "s-accent", width: 3 }],
      hlines: [{ y: B0 + 1, dash: true, label: "比完美對準多 1 dB" }], vlines: [{ x: R1, dash: true, label: `±${fmtNum(R1, 2)} μm` }],
      points: PH.map(([r, t], i) => ({ x: r, y: facetIL(r), i, r: 9, cls: i === 0 ? "s-ok" : "s-al03", title: `${t}：${fmtNum(facetIL(r))} dB` })),
      labels: PH.slice(1, 3).map(([r]) => ({ x: r, y: facetIL(r), dx: -14, dy: -16, anchor: "end", text: `+${fmtNum(facetIL(r) - B0)} dB`, fill: "var(--text)", bold: true, size: 20 })),
      onPoint: (i) => {
        const [r, t] = PH[i];
        $("phys-readout").innerHTML = `<b>${esc(t)}</b>｜η = ${fmtNum(etaR(r), 4)}｜單一接口損耗 <b>${fmtNum(facetIL(r))} dB</b>（比完美對準多 ${fmtNum(facetIL(r) - B0)} dB）`;
      },
    });
  };
  {
    const d1 = facetIL(YF) - B0, d2 = facetIL(2 * YF) - facetIL(YF);
    $("phys-facts").innerHTML = `<dl>
        <dt>名義參數</dt><dd>w<sub>eff</sub> ${fmtNum(W0, 1)} μm｜IL<sub>base</sub> ${fmtNum(B0, 1)} dB</dd>
        <dt>1 dB 容差</dt><dd>±${fmtNum(R1, 2)} μm</dd>
        <dt>0 → ${fmtNum(YF, 1)} μm</dt><dd>+${fmtNum(d1)} dB</dd>
        <dt>${fmtNum(YF, 1)} → ${fmtNum(2 * YF, 1)} μm</dt><dd>+${fmtNum(d2)} dB（約 ${fmtNum(d2 / d1, 1)} 倍）</dd></dl>
      <div class="p-why"><b>連到 E01</b><p>同方向再漂移 ${fmtNum(YF, 1)} μm，對準時已偏移的產品損耗增加得更多。C3 那一件的方向符合，但它的固化增加量也高於同材料平均，不能只用這個公式解釋。</p></div>
      <div class="p-why warn"><b>模型限制</b><p>只含橫向偏移（無角度、軸向間隙、模場不匹配）；η 是相對值；名義參數為自行假設的教學值。</p></div>
      <p><a class="link-btn" id="phys-link" href="${pageHref("physics/", { label: "面試展示：對準偏差與損耗", from: "presentation/#/phys" })}">開啟互動計算器 →</a></p>`;
  }

  // ---------------- 資料驗算與研究限制（與資料頁同一個 runAcceptance；限制文字取自 meta.limitations，與物理頁同一份）
  {
    const res = runAcceptance({ units, points: pts, limits: lims, equipDaily, calendar, expected });
    const pass = res.filter((r) => r.ok).length;
    const acc = manifest.checks.acceptance, det = manifest.checks.detail_acceptance;
    const vPass = valRows.filter((v) => v.Result_Code_V === "PASS").length, vTruth = valRows.filter((v) => v.Truth_Based === 1).length;
    $("valid-kpis").innerHTML = [
      k("網站端驗收（開啟簡報時即時重算）", `${pass}/${res.length}`, "公開 JSON 在瀏覽器重算，與預期值逐項比對", pass === res.length ? "ok" : "bad"),
      k("匯出時驗收（Python）", `${acc.passed}/${acc.total}`, `明細 ${det.passed}/${det.total}｜禁止公開項目掃描 ${esc(manifest.checks.forbidden_scan)}`, acc.passed === acc.total ? "ok" : "bad"),
      k("Excel 資料品質檢查", `${vPass}/${valRows.length}`, `其中 ${vTruth} 項以模擬器內部真值比對，只公開結果`, vPass === valRows.length ? "ok" : "bad"),
    ].join("");
    $("valid-kpis").dataset.acceptance = `${pass}/${res.length}`;
    $("valid-limits").innerHTML = meta.limitations.map((l) => `<div><b>${esc(l.title)}</b><p>${esc(l.text)}</p></div>`).join("");
    $("valid-foot").innerHTML = `通過代表資料內部一致、可以驗算，不代表符合真實工廠規格。
      <a class="link-btn" id="valid-link" href="${pageHref("data/", { label: "面試展示：資料驗算", from: "presentation/#/valid" })}&amp;autorun=1">開啟資料與驗算（逐項結果）→</a>`;
  }

  // ---------------- D1 深入入口（帶返回位置：各頁頁首顯示「← 返回」回到本頁）
  $("d1-links").innerHTML = [
    ["unit/", "產品履歷", "任一產品：八站、四迴路、ΔIL、SPC、事件"], ["quality/", "品質儀表板", "FPY／入庫良率口徑、Pareto、稼動率、Cycle Time"],
    ["e01/", "E01 設備異常", "四個關鍵事件、管制圖、圍堵範圍、改善驗證、口徑對帳"], ["e02/", "E02 材料固化", "ADH-A vs ADH-B、分層、混雜因素"],
    ["physics/", "物理與限制", "dBm／dB、相對對準耦合效率、逐步驗算、研究限制"], ["data/", "資料與驗算", "每個數字在瀏覽器重算、檔案雜湊、公開範圍"],
  ].map(([h, t, d]) => `<a href="${pageHref(h, { label: "面試展示：深入分析", from: "presentation/#/d1" })}"><b>${esc(t)}</b>${esc(d)}</a>`).join("");

  // 全螢幕（F 鍵與工具列共用）；瀏覽器拒絕時（例如無頭模式、iframe 未授權）顯示提示而不是拋出未處理錯誤
  function toggleFull() {
    const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    return Promise.resolve(p).catch((e) => { $("btn-full").title = `瀏覽器未允許全螢幕：${e.message}`; });
  }

  // ---------------- Reveal 初始化
  const deck = new Reveal(document.querySelector(".reveal"), {
    hash: true, respondToHashChanges: true, fragmentInURL: false, width: 1600, height: 900, margin: 0.03, minScale: 0.2, maxScale: 2.0,
    center: false, controls: true, controlsTutorial: false, progress: true, slideNumber: "c/t", overview: true, help: true,
    transition: "slide", transitionSpeed: "fast", backgroundTransition: "none", touch: true, plugins: [Notes],
    scrollActivationWidth: null, // 不在手機自動切換為捲動檢視：本模式以 16:9 面試投影為準，手機請用工程分析模式
    // 13 張投影片同一層、連續播放：← → ↑ ↓ 與空白鍵都是逐張前後；本簡報沒有分步內容（skipFragments 只是保險：日後若誤加 fragment，方向鍵也不會卡在同一頁）
    keyboard: { 37: () => deck.left({ skipFragments: true }), 39: () => deck.right({ skipFragments: true }), 38: () => deck.left({ skipFragments: true }), 40: () => deck.right({ skipFragments: true }), 70: () => toggleFull() },
  });
  window.__deck = deck;
  // 圖表以固定版面寬度繪製：b2、c2、e02、phys 在初始化時就畫好（總覽模式也看得到）；c3 需要明細資料，到該頁或開啟總覽時才載入（按需載入）
  const drawn = new Set();
  const renderChart = async (id) => {
    if (drawn.has(id)) return;
    drawn.add(id);
    try { await R[id](document.querySelector(`[data-chart="${id}"]`)); } catch (e) { drawn.delete(id); showLoadError(e); }
  };
  deck.on("slidechanged", (e) => e.currentSlide.querySelectorAll("[data-chart]").forEach((el) => renderChart(el.dataset.chart)));
  deck.on("overviewshown", () => renderChart("c3"));
  await deck.initialize();
  await renderChart("b2"); await renderChart("c2"); await renderChart("e02"); await renderChart("phys");
  const cur = deck.getCurrentSlide();
  if (cur) for (const el of cur.querySelectorAll("[data-chart]")) await renderChart(el.dataset.chart);

  $("btn-overview").addEventListener("click", () => deck.toggleOverview());
  $("btn-full").addEventListener("click", toggleFull);
  $("btn-notes").addEventListener("click", () => { const n = deck.getPlugin("notes"); if (n) n.open(); });
  document.addEventListener("fullscreenchange", () => { $("btn-full").textContent = document.fullscreenElement ? "⛶ 離開全螢幕" : "⛶ 全螢幕"; });
  document.documentElement.dataset.ready = "1";
}

main().catch((e) => { showLoadError(e); document.documentElement.dataset.ready = "error"; });
