import { boot, loadTable, loadJSON, fmtNum, esc, onResize } from "../core.js?v=b8fd4f3565";
import { draw } from "../charts.js?v=b8fd4f3565";

const LN10 = Math.log(10);
const mw = (dbm) => Math.pow(10, dbm / 10);
const eta = (dx, dy, w) => Math.exp(-(dx * dx + dy * dy) / (w * w));
const facet = (base, e) => base - 10 * Math.log10(e);

boot(async () => {
  const [params, ex, lims, meta, sources, val] = await Promise.all([
    loadTable("params_public"), loadTable("calc_examples"), loadTable("spc_limits"), loadJSON("meta"), loadTable("sources"), loadTable("validation_summary")]);
  const $ = (id) => document.getElementById(id);
  const P = Object.fromEntries(params.map((p) => [p.Param_Code, p]));
  const W0 = P.W_EFF_UM.Value_Num, B0 = P.IL_BASE_FACET_DB.Value_Num;
  const WG = JSON.parse(P.IL_WG_NOM_DB.Value_Text), MAP = JSON.parse(P.LOOP_FIBER_MAP.Value_Text);
  const src = (c) => P[c].Source_ID;

  // ---------- 計算器 A ----------
  $("pref").value = ex[0].P_Ref_dBm; $("pout").value = ex[0].P_Out_dBm;
  function power() {
    const a = parseFloat($("pref").value), b = parseFloat($("pout").value);
    if (!isFinite(a) || !isFinite(b)) { $("power-out").innerHTML = `<div>請輸入數字</div>`; return; }
    const ma = mw(a), mb = mw(b);
    $("power-out").innerHTML = `<div>P<sub>ref</sub><b>${fmtNum(ma, 6)} mW</b></div><div>P<sub>out</sub><b>${fmtNum(mb, 6)} mW</b></div>
      <div>IL（由 dBm）<b>${fmtNum(a - b, 3)} dB</b></div><div>IL（由 mW）<b>${fmtNum(10 * Math.log10(ma / mb), 3)} dB</b></div>
      <div>輸出／參考<b>${fmtNum((100 * mb) / ma, 1)}%</b></div>`;
  }
  $("pref").addEventListener("input", power); $("pout").addEventListener("input", power);
  power();

  // ---------- 計算器 B ----------
  $("loop").innerHTML = Object.keys(WG).map((k) => `<option value="${k}">${k}（光纖 ${MAP[k].join("↔")}，波導名義 ${WG[k]} dB）</option>`).join("");
  $("loop").value = "LP-04";
  const ids = ["dx", "dy", "w", "b"];
  function resetC() { $("dx").value = 0; $("dy").value = 0; $("w").value = W0; $("b").value = B0; coupling(); }
  function coupling() {
    const dx = +$("dx").value, dy = +$("dy").value, w = +$("w").value, b = +$("b").value, wg = WG[$("loop").value];
    ids.forEach((k) => ($(`${k}-o`).textContent = fmtNum(+$(k).value, 2)));
    const e = eta(dx, dy, w), f = facet(b, e), r1 = w * Math.sqrt(0.1 * LN10);
    $("coup-out").innerHTML = `<div>相對對準耦合效率 η（完美對準 = 1）<b>${fmtNum(e, 6)}</b></div><div>單一接口損耗<b>${fmtNum(f, 3)} dB</b></div>
      <div>比完美對準多<b>${fmtNum(f - b, 3)} dB</b></div><div>1 dB 容差半徑<b>±${fmtNum(r1, 2)} μm</b></div>
      <div>迴路損耗（兩端同偏差）<b>${fmtNum(2 * f + wg, 3)} dB</b></div>`;
    const R = Math.max(2.5, r1 * 1.8);
    const xs = Array.from({ length: 101 }, (_, i) => (R * i) / 100);
    const r = Math.hypot(dx, dy);
    draw($("curve"), {
      title: "接口損耗 vs 偏移", xDomain: [0, R], yDomain: [b - 0.1, facet(b, eta(R, 0, w)) + 0.1], yFormat: (v) => fmtNum(v, 1), yLabel: "接口損耗（dB）", xLabel: "徑向偏移（μm）",
      xTicks: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4].filter((t) => t <= R).map((t) => ({ x: t, label: String(t) })),
      lines: [{ pts: xs.map((x) => [x, facet(b, eta(x, 0, w))]), cls: "s-accent" }],
      hlines: [{ y: b + 1, dash: true, label: "+1 dB" }], vlines: [{ x: r1, dash: true, label: `±${fmtNum(r1, 2)} μm` }],
      points: [{ x: Math.min(r, R), y: facet(b, eta(Math.min(r, R), 0, w)), r: 6, cls: "s-al03", title: "目前偏移" }],
    });
  }
  ids.forEach((k) => $(k).addEventListener("input", coupling));
  $("loop").addEventListener("change", coupling);
  $("reset-c").addEventListener("click", resetC);
  resetC();
  $("assume").innerHTML = `<strong>教學公式與假設（請勿視為元件規格）</strong><ul class="plain">
    <li>η 為兩個<strong>大小相同的高斯光斑</strong>只有橫向錯位時的重疊近似；未包含角度偏差、軸向間隙、模場大小不匹配、反射等效應（這些概括在 IL<sub>base</sub>）。</li>
    <li>η 是<strong>相對值</strong>，不是絕對耦合效率：η = 1 時接口仍有 IL<sub>base</sub> = ${B0} dB，換算單一接口絕對耦合效率約 ${fmtNum(100 * 10 ** (-B0 / 10), 0)}%（模型假設值）。</li>
    <li>名義值 w<sub>eff</sub> = ${W0} μm、IL<sub>base</sub> = ${B0} dB、波導名義損耗：來源 <code>${esc(src("W_EFF_UM"))}</code>（本專案自行假設）。</li>
    <li>測試波長 ${P.WAVELENGTH_NM.Value_Num} nm、光纖間距 ${P.FIBER_PITCH_UM.Value_Num} μm：來源 <code>${esc(src("WAVELENGTH_NM"))}</code>。</li>
    <li>FAU 視為剛體：同一產品的四條迴路共享平移與旋轉，外圈 LP-01 對旋轉最敏感；因此四條迴路不是四個獨立樣本。</li></ul>`;

  // ---------- 逐步驗算 ----------
  $("ex").innerHTML = ex.map((r, i) => `<option value="${i}">示例 ${r.Example_No}：${r.Meas_ID}（${r.Unit_ID}，${r.Loop_ID}，${r.Stage_Code}）</option>`).join("");
  function steps() {
    const r = ex[+$("ex").value];
    const pr = mw(r.P_Ref_dBm), po = mw(r.P_Out_dBm);
    const ei = eta(r.X_In_Est_um, r.Y_In_Est_um, r.W_Eff_um), eo = eta(r.X_Out_Est_um, r.Y_Out_Est_um, r.W_Eff_um);
    const fi = facet(r.IL_Base_Facet_dB, ei), fo = facet(r.IL_Base_Facet_dB, eo), model = fi + r.IL_WG_Nom_dB + fo;
    const S = [
      ["P_ref（mW）", "10^(P_ref/10)", `10^(${fmtNum(r.P_Ref_dBm)}/10)`, r.P_Ref_mW_Calc, pr, 1e-6],
      ["P_out（mW）", "10^(P_out/10)", `10^(${fmtNum(r.P_Out_dBm)}/10)`, r.P_Out_mW_Calc, po, 1e-6],
      ["IL（由 dBm）", "P_ref − P_out", `${fmtNum(r.P_Ref_dBm)} − (${fmtNum(r.P_Out_dBm)})`, r.IL_From_dBm_Calc, r.P_Ref_dBm - r.P_Out_dBm, 1e-6],
      ["IL（由 mW）", "10·log10(P_ref/P_out)", `10·log10(${fmtNum(pr, 6)}/${fmtNum(po, 6)})`, r.IL_From_mW_Calc, 10 * Math.log10(pr / po), 1e-4],
      ["相對 η 輸入端", "exp[−(X²+Y²)/w²]", `X ${fmtNum(r.X_In_Est_um)}、Y ${fmtNum(r.Y_In_Est_um)} μm；w ${r.W_Eff_um}`, r.Eta_In_Calc, ei, 1e-6],
      ["相對 η 輸出端", "exp[−(X²+Y²)/w²]", `X ${fmtNum(r.X_Out_Est_um)}、Y ${fmtNum(r.Y_Out_Est_um)} μm`, r.Eta_Out_Calc, eo, 1e-6],
      ["輸入接口損耗", "IL_base − 10·log10(η)", `${r.IL_Base_Facet_dB} − 10·log10(${fmtNum(ei, 6)})`, r.IL_Facet_In_Calc, fi, 1e-6],
      ["輸出接口損耗", "IL_base − 10·log10(η)", `${r.IL_Base_Facet_dB} − 10·log10(${fmtNum(eo, 6)})`, r.IL_Facet_Out_Calc, fo, 1e-6],
      ["模型迴路損耗", "輸入 + 波導 + 輸出", `${fmtNum(fi, 4)} + ${r.IL_WG_Nom_dB} + ${fmtNum(fo, 4)}`, r.IL_Model_Expected_Calc, model, 1e-6],
      ["量測 − 模型", "IL − 模型", `${fmtNum(r.IL_dB)} − ${fmtNum(model, 4)}`, r.Model_Residual_dB, r.IL_dB - model, 1e-6],
    ];
    $("steps").innerHTML = S.map(([n, f, sub, xl, js, tol], i) => {
      const ok = Math.abs(xl - js) <= tol;
      return `<tr><td class="nowrap">${i + 1}. ${esc(n)}</td><td class="nowrap"><code>${esc(f)}</code></td><td><small>${esc(sub)}</small></td><td class="n">${fmtNum(xl, 6)}</td><td class="n">${fmtNum(js, 6)}</td><td class="${ok ? "pass" : "fail"}">${ok ? "✓" : "✕"}</td></tr>`;
    }).join("");
  }
  $("ex").addEventListener("change", steps);
  steps();

  // ---------- SPC ----------
  $("spec-limit").textContent = fmtNum(meta.spec_limit_dB, 1);
  $("spc-rows").innerHTML = lims.map((l) => {
    const sg = l.MR_Bar_dB / 1.128, u = l.CL_dB + 3 * sg, lo = l.CL_dB - 3 * sg;
    const ok = Math.abs(u - l.UCL_dB) < 1e-6 && Math.abs(lo - l.LCL_dB) < 1e-6;
    return `<tr><td class="mono">${esc(l.Chart_ID)}</td><td class="n">${l.Baseline_N}</td><td class="n">${fmtNum(l.CL_dB, 4)}</td><td class="n">${fmtNum(l.MR_Bar_dB, 4)}</td>
      <td class="n">${fmtNum(sg, 4)}</td><td class="n">${fmtNum(u, 4)}</td><td class="n">${fmtNum(lo, 4)}</td><td class="${ok ? "pass" : "fail"}">${ok ? "✓" : "✕"}</td></tr>`;
  }).join("");

  // ---------- 限制、來源、驗證 ----------
  // 所有模型假設與限制一律直接顯示（不收合、不要求先看時間軸）；與事件相關者標示對應事件
  $("limit-cards").innerHTML = meta.limitations.map((l, i) => `<div class="card"${l.spoiler_for ? ` data-event="${esc(l.spoiler_for)}"` : ""}><h3>${i + 1}. ${esc(l.title)}${l.spoiler_for ? ` <small class="chip">${esc(l.spoiler_for)} 模型假設</small>` : ""}</h3><p>${esc(l.text)}</p></div>`).join("");
  $("src").innerHTML = sources.map((s) => {
    const bad = /未能/.test(s.Verified_Status);
    return `<tr${bad ? ' style="opacity:.7"' : ""}><td class="mono">${esc(s.Source_ID)}</td><td>${esc(s.Publisher)}</td><td>${/^https?:\/\//.test(s.URL || "") && !bad ? `<a href="${esc(s.URL)}" rel="noopener" target="_blank">${esc(s.Title)}</a>` : esc(s.Title)}</td>
      <td><span class="chip ${bad ? "bad" : /部分/.test(s.Verified_Status) ? "pending" : "ok"}">${esc(s.Verified_Status.split("（")[0])}</span><br><small>${esc(s.Verified_Status)}</small></td><td><small>${esc(s.Usage_ZH)}</small></td></tr>`;
  }).join("");
  const cats = {};
  val.forEach((v) => { (cats[v.Category_ZH] ||= []).push(v); });
  const pass = val.filter((v) => v.Result_Code_V === "PASS").length;
  $("val").innerHTML = `<p><strong>${pass} / ${val.length}</strong> 項自動驗證通過。<strong>通過代表資料內部一致、可驗算，不代表符合真實工廠規格。</strong>
    其中 ${val.filter((v) => v.Truth_Based === 1).length} 項以模擬器內部真值比對，網站只公開結果。</p>
    <div class="table-wrap"><table><thead><tr><th>類別</th><th class="n">項目數</th><th class="n">通過</th></tr></thead><tbody>
    ${Object.entries(cats).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v.length}</td><td class="n">${v.filter((x) => x.Result_Code_V === "PASS").length}</td></tr>`).join("")}</tbody></table></div>`;
  onResize(coupling);
});
