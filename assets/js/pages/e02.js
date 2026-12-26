import { boot, loadTable, loadJSON, kpiCard, kpiDefs, fmtInt, fmtPct, fmtDb, fmtNum, esc, onResize } from "../core.js?v=b8fd4f3565";
import { by, byDays, vals, mean, sd, fpy } from "../kpi.js?v=b8fd4f3565";
import { draw, boxStrip, extent } from "../charts.js?v=b8fd4f3565";
import { mountTimeline } from "../timeline.js?v=b8fd4f3565";
import { unitHref } from "../context.js?v=b8fd4f3565";

boot(async () => {
  const [units, evDoc, codeMap, defs] = await Promise.all([loadTable("fact_unit"), loadJSON("events"), loadTable("code_map"), kpiDefs()]);
  const $ = (id) => document.getElementById(id);
  const trial = byDays(units, 15, 17);
  const A = by(trial, "Adhesive_Type", "ADH-A"), B = by(trial, "Adhesive_Type", "ADH-B");
  const s = (x, c) => { const v = vals(x, c); return { n: v.length, m: mean(v), s: sd(v), v }; };
  const dA = s(A, "U_DIL_Cure"), dB = s(B, "U_DIL_Cure"), lA = s(A, "U_IL_Align_Last"), lB = s(B, "U_IL_Align_Last");
  const fA = fpy(A), fB = fpy(B);
  $("conclusion").innerHTML = `試驗日同期、以產品為樣本：ADH-B 的平均 ΔIL_cure <span class="num">${fmtDb(dB.m)}</span>，ADH-A 為 <span class="num">${fmtDb(dA.m)}</span>；
    但固化前（S04 最後一次對準）兩組幾乎相同（<span class="num">${fmtNum(lA.m)}</span> vs <span class="num">${fmtNum(lB.m)}</span> dB）。差異發生在點膠與固化之後，且在每台對準設備、每台烘烤爐都一致。`;
  // W2-2：代表產品（各組 ΔIL_cure 中位數的那一件，由資料篩出）→ 產品履歷
  const medUnit = (x) => { const s2 = x.filter((u) => u.U_DIL_Cure != null).sort((a, b) => a.U_DIL_Cure - b.U_DIL_Cure); return s2[Math.floor((s2.length - 1) / 2)]; };
  const mA = medUnit(A), mB = medUnit(B);
  $("conclusion").insertAdjacentHTML("beforeend", `<br><span style="font-size:.9rem">追溯到產品（各組 ΔIL_cure 中位數那一件）：
    <a class="link-btn" href="${unitHref(mA.Unit_ID, { label: "E02 材料固化" })}">ADH-A ${esc(mA.Unit_ID)} →</a>
    <a class="link-btn" href="${unitHref(mB.Unit_ID, { label: "E02 材料固化" })}">ADH-B ${esc(mB.Unit_ID)} →</a></span>`);
  $("kpis").innerHTML = [
    kpiCard({ label: "ADH-A 平均 ΔIL_cure", value: fmtDb(dA.m), frac: `產品 SD ${fmtNum(dA.s)}；n = ${dA.n} 件`, basis: "投入工作日 15–17", at: ["AT-M02"], def: defs.K10 }),
    kpiCard({ label: "ADH-B 平均 ΔIL_cure", value: fmtDb(dB.m), frac: `產品 SD ${fmtNum(dB.s)}；n = ${dB.n} 件`, basis: "投入工作日 15–17", at: ["AT-M02"], def: defs.K10 }),
    kpiCard({ label: "固化前損耗（A vs B）", value: `${fmtNum(lA.m)} / ${fmtNum(lB.m)}`, frac: "dB；尚未點膠，應無差異", basis: "投入工作日 15–17", at: ["AT-M02"], def: defs.K06 }),
    kpiCard({ label: "首次測試良率（A vs B）", value: `${fmtPct(fA.value, 1)} / ${fmtPct(fB.value, 1)}`, frac: `${fA.numerator}/${fA.denominator} vs ${fB.numerator}/${fB.denominator} 件`, basis: "投入工作日 15–17", at: ["AT-M02"], def: defs.K02 }),
  ].join("");

  function drawAll() {
    boxStrip($("box"), [{ label: `ADH-A（n=${dA.n}）`, values: dA.v, cls: "s-adha" }, { label: `ADH-B（n=${dB.n}）`, values: dB.v, cls: "s-adhb" }],
      { yLabel: "ΔIL_cure（dB）", yFormat: (v) => fmtNum(v, 2), hlines: [{ y: 0 }], title: "ΔIL_cure 分布" });
    const cols = ["U_IL_Align_Last", "U_IL_PostCure", "U_IL_Final_First"];
    const mA = cols.map((c) => mean(vals(A, c))), mB = cols.map((c) => mean(vals(B, c)));
    draw($("stages"), {
      title: "三階段平均損耗", xDomain: [-0.4, 2.4], yDomain: extent([...mA, ...mB], 0.25), yFormat: (v) => fmtNum(v, 2), yLabel: "產品平均插入損耗（dB）",
      xTicks: [{ x: 0, label: "S04 對準（點膠前）" }, { x: 1, label: "S06 固化後" }, { x: 2, label: "S07 最終首測" }],
      lines: [{ pts: mA.map((v, i) => [i, v]), cls: "s-adha" }, { pts: mB.map((v, i) => [i, v]), cls: "s-adhb" }],
      points: [...mA.map((v, i) => ({ x: i, y: v, cls: "s-adha", r: 4, title: `ADH-A ${fmtNum(v)} dB` })), ...mB.map((v, i) => ({ x: i, y: v, cls: "s-adhb", r: 4, title: `ADH-B ${fmtNum(v)} dB` }))],
    });
  }

  let strat = "Align_Equipment_ID";
  function drawMatrix() {
    const keys = [...new Set(trial.map((u) => u[strat]).filter(Boolean))].sort();
    $("matrix").innerHTML = keys.map((k) => {
      const a = s(by(A, strat, k), "U_DIL_Cure"), b = s(by(B, strat, k), "U_DIL_Cure");
      return `<tr><td class="mono">${esc(k)}</td><td class="n">${fmtNum(a.m)}（${a.n}）</td><td class="n">${fmtNum(b.m)}（${b.n}）</td><td class="n">${fmtNum(b.m - a.m)}</td></tr>`;
    }).join("");
    document.querySelectorAll("#strat button").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.v === strat)));
  }
  document.querySelectorAll("#strat button").forEach((b) => b.addEventListener("click", () => { strat = b.dataset.v; drawMatrix(); }));

  mountTimeline($("timeline"), { events: evDoc.events.filter((e) => e.Event_Group === "E02"), codeMap, title: "E02 時間軸" });
  drawAll(); drawMatrix();
  onResize(drawAll);
});
