import { boot, loadTable, loadJSON, kpiCard, kpiDefs, fmtInt, fmtPct, fmtDb, close, url, esc } from "../core.js?v=b8fd4f3565";
import { bundle, byDays, by, mean, vals } from "../kpi.js?v=b8fd4f3565";

boot(async () => {
  const [units, exp, defs, val, meta, evDoc] = await Promise.all([loadTable("fact_unit"), loadJSON("kpi_expected"), kpiDefs(), loadTable("validation_summary"), loadJSON("meta"), loadJSON("events")]);
  // 確認後的根因與結論直接取自事件紀錄（不寫死文字）
  const rcOf = (id) => { const e = evDoc.events.find((x) => x.Event_ID === id); return e && e.root_cause ? e.root_cause.text.replace(/^確認：/, "") : ""; };
  const E = exp.results;
  const b = bundle(units);
  document.getElementById("n-units").textContent = fmtInt(units.length);
  document.getElementById("n-period").textContent = `${meta.period.start} 至 ${meta.period.end}`;
  const A = E.A01_all;
  document.getElementById("kpis").innerHTML = [
    kpiCard({ label: "投入產品數", value: fmtInt(b.units) + " 件", basis: "產品投入日", at: ["AT-A01"], def: defs.K01, check: b.units === A.units }),
    kpiCard({ label: "首次測試良率 FPY", value: fmtPct(b.fpy.value), frac: `${fmtInt(b.fpy.numerator)} / ${fmtInt(b.fpy.denominator)} 件`, basis: "產品投入日", at: ["AT-A02"], def: defs.K02,
      check: b.fpy.numerator === A.fpy.numerator && b.fpy.denominator === A.fpy.denominator }),
    kpiCard({ label: "最終入庫良率", value: fmtPct(b.finalYield.value), frac: `${fmtInt(b.finalYield.numerator)} / ${fmtInt(b.finalYield.denominator)} 件`, basis: "產品投入日", at: ["AT-A03"], def: defs.K03,
      check: b.finalYield.numerator === A.final_yield.numerator && b.finalYield.denominator === A.final_yield.denominator }),
    kpiCard({ label: "重新對準率（唯一產品）", value: fmtPct(b.realign.value), frac: `${fmtInt(b.realign.numerator)} / ${fmtInt(b.realign.denominator)} 件`, basis: "產品投入日", at: ["AT-A06"], def: defs.K08,
      check: b.realign.numerator === A.realign_rate.numerator && b.realign.denominator === A.realign_rate.denominator }),
  ].join("");

  // E01 摘要：AL-03 首次對準損耗（產品平均）各期間
  const al3 = by(units, "Align_Equipment_ID", "AL-03");
  const m = (a, z) => mean(vals(byDays(al3, a, z), "U_IL_Align_First"));
  const scope = units.filter((x) => x.E01_Scope_Flag === 1).length;
  // E02 摘要：試驗日同期 ΔIL_cure（產品平均）
  const trial = byDays(units, 15, 17);
  const dA = mean(vals(by(trial, "Adhesive_Type", "ADH-A"), "U_DIL_Cure"));
  const dB = mean(vals(by(trial, "Adhesive_Type", "ADH-B"), "U_DIL_Cure"));
  document.getElementById("event-cards").innerHTML = `
    <a href="${url("e01/")}" style="text-decoration:none;color:inherit"><div class="card"><div class="mono" style="color:var(--accent)">E01｜設備事件</div>
      <h3>AL-03 主動對準異常</h3>
      <p>AL-03 首次對準產品平均損耗：基準期 <span class="num">${fmtDb(m(1, 5))}</span> → 異常期 <span class="num">${fmtDb(m(6, 10))}</span> → 改善後 <span class="num">${fmtDb(m(14, 20))}</span>。
      追溯範圍 <span class="num">${fmtInt(scope)}</span> 件（起點＝監控期首個規則 1 訊號日）。</p>
      <p><strong>根因：</strong>${esc(rcOf("EV-E01-06"))}</p>
      <p class="muted">重點：SPC 訊號 ≠ 根因，症狀分類（固化漂移）也 ≠ 根因。→ 進入分析</p></div></a>
    <a href="${url("e02/")}" style="text-decoration:none;color:inherit"><div class="card"><div class="mono" style="color:var(--accent)">E02｜材料事件</div>
      <h3>黏著劑 ADH-A vs ADH-B 固化損耗</h3>
      <p>試驗日同期、以產品為樣本的平均 ΔIL_cure：ADH-A <span class="num">${fmtDb(dA)}</span>、ADH-B <span class="num">${fmtDb(dB)}</span>；固化前兩組幾乎相同。</p>
      <p><strong>結論：</strong>${esc(rcOf("EV-E02-04"))}</p>
      <p class="muted">限制：固定交錯分配（非隨機）、單一批次、3 天；只代表本合成資料。→ 進入分析</p></div></a>`;

  const pass = val.filter((v) => v.Result_Code_V === "PASS").length;
  document.getElementById("validation").innerHTML = `<p><strong class="num">${pass} / ${val.length}</strong> 項資料一致性檢查通過：
    只代表資料內部一致、可驗算，不代表符合任何真實工廠規格。其中 ${val.filter((v) => v.Truth_Based === 1).length} 項以模擬器內部真值比對，網站只公開結果。</p>
    <p>本頁每個 KPI 都可在 <a href="${url("data/")}">資料與驗算</a> 頁以公開資料即時重算。</p>`;
});
