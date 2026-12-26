import { boot, loadTable, loadJSON, kpiCard, kpiDefs, fmtInt, fmtPct, fmtDb, fmtNum, fmtTime, esc, codeLabel, onResize } from "../core.js?v=b8fd4f3565";
import { by, byDays, vals, mean, sd, fpy } from "../kpi.js?v=b8fd4f3565";
import { draw, extent } from "../charts.js?v=b8fd4f3565";
import { mountTimeline } from "../timeline.js?v=b8fd4f3565";
import { unitHref, saveState, readState } from "../context.js?v=b8fd4f3565";
import { e01Story, e01Containment } from "../story.js?v=b8fd4f3565";

const PH = [["基準期", 1, 5], ["異常期", 6, 10], ["調查期", 11, 13], ["改善後", 14, 20]];

boot(async () => {
  const [units, pts, lims, evDoc, codeMap, defs, meta] = await Promise.all([
    loadTable("fact_unit"), loadTable("spc_points"), loadTable("spc_limits"), loadJSON("events"), loadTable("code_map"), kpiDefs(), loadJSON("meta")]);
  const U = new Map(units.map((u) => [u.Unit_ID, u]));
  const $ = (id) => document.getElementById(id);
  const al3 = by(units, "Align_Equipment_ID", "AL-03");
  const st = (a, b) => { const v = vals(byDays(al3, a, b), "U_IL_Align_First"); return { n: v.length, m: mean(v), s: sd(v) }; };
  const base = st(1, 5), abn = st(6, 10), imp = st(14, 20);
  const e01 = evDoc.events.filter((e) => e.Event_Group === "E01");
  // 四個關鍵事件：與面試展示模式 C1 共用 story.js（同一套計算與文字來源）
  const S = e01Story({ units, pts, lims, events: e01, fmt: { num: (v) => fmtNum(v), int: fmtInt, pct: (v) => fmtPct(v), time: fmtTime } });
  const rootStep = S.steps.find((s) => s.key === "root");
  $("conclusion").innerHTML = `<strong>結論：</strong>${esc(rootStep.facts[0][1])}
    AL-03 在異常期（投入工作日 6–10）首次對準產品平均損耗 <span class="num">${fmtDb(abn.m)}</span>（SD <span class="num">${fmtNum(abn.s)}</span>），
    明顯高於基準期 <span class="num">${fmtDb(base.m)}</span>（SD <span class="num">${fmtNum(base.s)}</span>）；修復後改善期回到 <span class="num">${fmtDb(imp.m)}</span>（SD <span class="num">${fmtNum(imp.s)}</span>）。
    「異常期」「改善後」的分期是確認根因後才劃定的。`;
  $("story").innerHTML = S.steps.map((s, i) => `<li class="${s.cls}" data-step="${s.key}"><div class="st-head"><span class="st-n">${i + 1}</span><time>${esc(s.timeText)}</time></div>
    <h3>${esc(s.title)}</h3><dl>${s.facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>${s.note ? `<p class="st-note">${esc(s.note)}</p>` : ""}</li>`).join("");
  const scope = units.filter((u) => u.E01_Scope_Flag === 1);
  const ht = (k) => scope.filter((u) => u.Hold_Type_Code === k).length;
  $("kpis").innerHTML = [
    kpiCard({ label: "AL-03 基準期（工作日 1–5）", value: fmtDb(base.m), frac: `SD ${fmtNum(base.s)}；n = ${base.n} 件`, basis: "產品投入日", at: ["AT-E02"], def: defs.K05 }),
    kpiCard({ label: "AL-03 異常期（工作日 6–10）", value: fmtDb(abn.m), frac: `SD ${fmtNum(abn.s)}；n = ${abn.n} 件`, basis: "產品投入日", at: ["AT-E02"], def: defs.K05 }),
    kpiCard({ label: "AL-03 改善後（工作日 14–20）", value: fmtDb(imp.m), frac: `SD ${fmtNum(imp.s)}；n = ${imp.n} 件`, basis: "產品投入日", at: ["AT-E02"], def: defs.K05 }),
    kpiCard({ label: "E01 追溯範圍", value: `${fmtInt(scope.length)} 件`, frac: `庫存隔離 ${ht("STOCK_HOLD")}＋在製品隔離 ${ht("WIP_HOLD")}＋隔離前已報廢 ${ht("SCOPE_SCRAPPED")}`, basis: "監控期首個訊號日起", at: ["AT-A17"], def: defs.K19 }),
  ].join("");

  // ---------- SPC ----------
  // W2-2：設備、時點、已選管制點寫回網址（?eq=&t=&pt=），從產品履歷返回時可恢復
  const S0 = readState(["eq", "t", "pt"]);
  let eq = ["AL-01", "AL-02", "AL-03"].includes(S0.eq) ? S0.eq : "AL-03", cutoff = "9999";
  let curAll = [], selected = null;
  document.querySelectorAll("#eq-tabs button").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.eq === eq)));
  const limit = (cid) => lims.find((l) => l.Chart_ID === cid);
  function showPoint(p) {
    const u = U.get(p.Unit_ID);
    selected = p.Unit_ID;
    saveState({ pt: p.Unit_ID });
    $("readout").innerHTML = `<strong class="mono">${esc(p.Unit_ID)}</strong>｜點時間 ${esc(fmtTime(p.Point_Time))}｜個別值 <span class="num">${fmtDb(p.Value_dB, 3)}</span>
      ｜${p.SPC_Phase_Code === "BASELINE" ? "基準期" : "監控期"}${p.Signal_Flag ? `｜<span class="fail">SPC 訊號（${p.Rule1_Flag ? "規則1" : "規則2"}）</span>` : ""}<br>
      首次對準平均 ${fmtDb(u.U_IL_Align_First)}；對準 Y 偏差估計平均 ${fmtNum(u.Align_Y_Est_Mean_um, 3)} μm${u.Align_Y_Shift_Obs_Flag ? "（≤ −0.50 μm，可觀察偏移）" : ""}；
      首測結果 ${esc(codeLabel(codeMap, "RESULT", u.First_Test_Result_Code))}${u.First_Fail_Reason_Code && u.First_Fail_Reason_Code !== "NONE" ? `（${esc(codeLabel(codeMap, "FAIL_REASON", u.First_Fail_Reason_Code))}）` : ""}。
      <a class="link-btn" id="to-unit" href="${unitHref(p.Unit_ID, { label: `E01 ${eq} 管制圖` })}">開啟產品履歷 →</a>`;
  }
  function drawSPC() {
    const cid = `SPC-${eq.replace("-", "")}-ALIGN`;
    const L = limit(cid);
    const all = pts.filter((p) => p.Chart_ID === cid).sort((a, b) => a.Point_Seq - b.Point_Seq);
    curAll = all;
    const vis = all.filter((p) => p.Point_Time <= cutoff);
    const xt = [];
    vis.forEach((p) => { const i = all.indexOf(p), d = p.Point_Time.slice(5, 10); if (!xt.length || xt[xt.length - 1].d !== d) xt.push({ x: i, d, label: d.replace("-", "/") }); });
    // Y 軸：只用管制界限（CL／UCL／LCL 原值，不重算）與截至回放時點已取得的點；向外取整到 0.1 dB，
    // 時點往後移時範圍只會擴大，閱讀比例穩定，也不會用未來量測值決定過去時點的範圍
    const [ya, yb] = extent([...vis.map((p) => p.Value_dB), L.CL_dB, L.UCL_dB, L.LCL_dB], 0.06);
    const yDomain = [Math.floor(ya * 10 + 1e-9) / 10, Math.ceil(yb * 10 - 1e-9) / 10];
    $("spc").dataset.y0 = yDomain[0]; $("spc").dataset.y1 = yDomain[1]; $("spc").dataset.cutoff = cutoff;
    const lastBase = all.reduce((k, p, i) => (p.SPC_Phase_Code === "BASELINE" ? i : k), 0);
    const cls = { "AL-01": "s-al01", "AL-02": "s-al02", "AL-03": "s-al03" }[eq];
    draw($("spc"), {
      title: `${eq} 對準後損耗管制圖`, height: undefined, xDomain: [-1, all.length], yDomain,
      yFormat: (v) => fmtNum(v, 2), yLabel: "插入損耗（dB）", xTicks: xt,
      hlines: [{ y: L.CL_dB, label: `CL ${fmtNum(L.CL_dB)}`, left: true }, { y: L.UCL_dB, dash: true, label: `UCL ${fmtNum(L.UCL_dB)}（初步）` }, { y: L.LCL_dB, dash: true, label: `LCL ${fmtNum(L.LCL_dB)}` }],
      vlines: [{ x: lastBase + 0.5, label: "◀ 基準期｜監控期 ▶" }],
      lines: [{ pts: vis.map((p) => [all.indexOf(p), p.Value_dB]), cls, width: 1 }],
      points: vis.map((p) => {
        const i = all.indexOf(p);
        const r1 = p.Rule1_Flag === 1, r2 = p.Rule2_Flag === 1;
        const sel = p.Unit_ID === selected; // 已選產品（例如從產品履歷返回）以較大點標示
        return { x: i, y: p.Value_dB, i, cls: sel ? "s-accent" : r1 ? "s-bad" : r2 ? "s-al03" : cls, shape: r1 ? "diamond" : r2 ? "triangle" : "circle", r: sel ? 6.5 : r1 || r2 ? 4 : 2.2, hollow: (r1 || r2) && !sel,
          title: `${p.Unit_ID}｜${fmtTime(p.Point_Time)}｜${fmtNum(p.Value_dB)} dB${r1 ? "｜規則1" : ""}${r2 ? "｜規則2" : ""}` };
      }),
      onPoint: (i) => { showPoint(all[i]); drawSPC(); },
    });
    const mon = vis.filter((p) => p.SPC_Phase_Code === "MONITOR");
    $("spc-note").textContent = `${eq}：基準樣本 ${L.Baseline_N} 點；截至 ${cutoff.startsWith("9999") ? "期末" : fmtTime(cutoff)} 監控期 ${mon.length} 點、訊號 ${mon.filter((p) => p.Signal_Flag === 1).length} 個（規則1 ${mon.filter((p) => p.Rule1_Flag === 1).length}、規則2 ${mon.filter((p) => p.Rule2_Flag === 1).length}）。`;
  }
  document.querySelectorAll("#eq-tabs button").forEach((b) => b.addEventListener("click", () => {
    eq = b.dataset.eq;
    document.querySelectorAll("#eq-tabs button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    selected = null;
    saveState({ eq, pt: null });
    $("readout").textContent = "點選圖上的點可查看該產品。";
    drawSPC();
  }));

  // ---------- 時間軸（選用回放：預設期末＝全部紀錄；回放只影響時間軸與管制圖，不收合任何結論） ----------
  const tConfirm = e01.map((e) => e.root_cause && e.root_cause.confirmed_at).filter(Boolean).sort()[0];
  $("t-confirm").textContent = `（${fmtTime(tConfirm)}）`;
  // 模型假設：meta 中與 E01 相關的教學用模型設定（不是現場資訊），一律直接顯示
  const ma = (meta.limitations || []).filter((l) => l.spoiler_for === "E01");
  $("model-assumption-body").innerHTML = ma.map((l) => `<p><b>${esc(l.title)}</b>：${esc(l.text)}</p>`).join("") || `<p class="muted">（無）</p>`;
  let restoring = true;
  const tl = mountTimeline($("timeline"), { events: e01, codeMap, title: "E01 時間軸", onChange: (t) => {
    cutoff = t; drawSPC();
    if (!restoring) saveState({ t: t.startsWith("9999") ? null : t });
  } });
  // 恢復網址中的時點與已選管制點
  if (S0.t) { const i = tl.stops.indexOf(S0.t); if (i >= 0) tl.setIndex(i); }
  restoring = false;
  if (S0.pt) { const p = curAll.find((x) => x.Unit_ID === S0.pt && x.Point_Time <= cutoff); if (p) { showPoint(p); drawSPC(); } }

  // ---------- 改善前後 ----------
  $("cmp").innerHTML = ["AL-01", "AL-02", "AL-03"].flatMap((e) => PH.map(([zh, a, b]) => {
    const x = byDays(by(units, "Align_Equipment_ID", e), a, b);
    const v = vals(x, "U_IL_Align_First");
    const fa = fpy(x), fA = fpy(by(x, "Adhesive_Type", "ADH-A"));
    const hl = e === "AL-03" && zh === "異常期" ? ' style="background:var(--accent-soft)"' : "";
    return `<tr${hl}><td class="mono">${e}</td><td class="nowrap">${zh}（${a}–${b}）</td><td class="n">${v.length}</td><td class="n">${fmtNum(mean(v))}</td><td class="n">${fmtNum(sd(v))}</td>
      <td class="n">${fmtPct(fa.value)}<br><small>${fa.numerator}/${fa.denominator}</small></td><td class="n">${fmtPct(fA.value)}<br><small>${fA.numerator}/${fA.denominator}</small></td></tr>`;
  })).join("");

  // ---------- 症狀 vs 根因 ----------
  const ab = byDays(al3, 6, 10);
  const row = (flag) => {
    const x = ab.filter((u) => (u.Align_Y_Shift_Obs_Flag || 0) === flag);
    const f = x.filter((u) => u.First_Test_Result_Code === "FAIL");
    const c = (k) => f.filter((u) => u.First_Fail_Reason_Code === k).length;
    return `<tr><td>${flag ? "有（≤ −0.50 μm）" : "無"}</td><td class="n">${x.length}</td><td class="n">${f.length}</td><td class="n">${c("CURE_SHIFT")}</td><td class="n">${c("ALIGN_LOSS")}</td><td class="n">${f.length - c("CURE_SHIFT") - c("ALIGN_LOSS")}</td></tr>`;
  };
  $("symptom").innerHTML = `<p>AL-03 異常期（投入工作日 6–10）的首測不良，依<strong>可觀察 Y 偏移旗標</strong>分組：</p>
    <div class="table-wrap"><table><thead><tr><th>對準 Y 偏移</th><th class="n">件數</th><th class="n">首測不良</th><th class="n">固化漂移</th><th class="n">對準後偏高</th><th class="n">其他</th></tr></thead>
    <tbody>${row(1)}${row(0)}</tbody></table></div>
    <p style="margin-top:10px">只看不良 Pareto，會以為主要是「固化漂移」問題。但損耗與偏移量的平方相關：對準時已偏移的產品，在相同固化漂移下會增加更多損耗。因此必須交叉<strong>對準設備 × 日期 × Y 偏移估計</strong>，才看得出問題源頭在 AL-03。</p>`;

  // ---------- 圍堵（與面試展示 C4 共用 story.js 的 e01Containment） ----------
  const K = e01Containment({ units, pts, events: e01 });
  const rel = K.held, firstSig = K.firstSig, baseOver = K.baseOver, scopeStart = K.scopeStart;
  $("contain").innerHTML = `<p>停機時（${esc(fmtTime(K.stopAt))}）依「<strong>監控期首個規則 1 訊號日 ${esc(scopeStart)} 起</strong>在 AL-03 對準的產品」劃定追溯範圍（該訊號：${esc(fmtTime(firstSig.Point_Time))}，${esc(firstSig.Unit_ID)}）。${baseOver.length ? `基準期內另有 ${baseOver.length} 點（${esc(baseOver.map((p) => p.Unit_ID).join("、"))}）略高於事後算出的 UCL；基準期用來建立界限，不計為監控訊號。` : ""}</p>
    <div class="table-wrap"><table><tbody>
      <tr><td>已入庫 → 庫存隔離</td><td class="n">${ht("STOCK_HOLD")}</td></tr>
      <tr><td>在製品 → 暫停處置</td><td class="n">${ht("WIP_HOLD")}</td></tr>
      <tr><td>隔離前已報廢（不是庫存品，無需隔離）</td><td class="n">${ht("SCOPE_SCRAPPED")}</td></tr>
      <tr><th>追溯範圍合計</th><th class="n">${scope.length}</th></tr></tbody></table></div>
    <p style="margin-top:10px">實際隔離 ${rel.length} 件，依最終測試資料複判：合格入庫 ${rel.filter((u) => u.Final_Disposition_Code === "STORE").length} 件、報廢 ${rel.filter((u) => u.Final_Disposition_Code === "SCRAP").length} 件。
    範圍起點取「監控期內可觀察的首個訊號」，而不是事後才知道的真實起點，這是圍堵決策的關鍵。</p>`;

  // ---------- 口徑對帳 ----------
  const tClose = K.tClose;
  const recon = K.recon.map(({ eq: e, byInput: a, byEvent: b }) =>
    `<tr><td class="mono">${e}</td><td class="n">${a.numerator}/${a.denominator} = ${fmtPct(a.value)}</td><td class="n">${b.numerator}/${b.denominator} = ${fmtPct(b.value)}</td></tr>`).join("");
  $("recon").innerHTML = `<p>結案事件 EV-E01-07 記錄的是「結案當下（${esc(fmtTime(tClose))}）已取得的資料」，所以排除之後才首測的產品；儀表板則依產品投入日。兩者都正確，但不能在同一張圖混用。</p>
    <div class="table-wrap"><table><thead><tr><th>對準設備</th><th class="n">投入日口徑（工作日 14–20，只 ADH-A）</th><th class="n">事件時點口徑（EV-E01-07）</th></tr></thead><tbody>${recon}</tbody></table></div>`;

  onResize(drawSPC);
});
