import { boot, loadTable, loadJSON, esc, fmtInt, codeLabel, url } from "../core.js?v=b8fd4f3565";
import { routeFlow } from "../route_flow.js?v=b8fd4f3565";

boot(async () => {
  const [stations, equipment, flowDoc, codeMap] = await Promise.all([
    loadTable("stations"), loadTable("equipment"), loadJSON("station_flow"), loadTable("code_map")]);
  stations.sort((a, b) => a.Route_Seq - b.Route_Seq);
  const flow = Object.fromEntries(flowDoc.stations.map((s) => [s.Station_ID, s]));
  const st = (id) => stations.find((s) => s.Station_ID === id);
  const unitsWith = (sid, op, res) => (flow[sid].by_operation_result.find((x) => x.Operation_Code === op && x.Result_Code === res) || {}).units || 0;
  const rejects = (sid) => flow[sid].by_operation_result.filter((x) => x.Result_Code === "REJECT").reduce((s, x) => s + x.units, 0);
  let mode = "units";
  let sel = (location.hash || "#S01").slice(1);
  if (!flow[sel]) sel = "S01";

  const flowEl = document.getElementById("flow");
  function renderFlow() {
    flowEl.innerHTML = stations.map((s) => {
      const f = flow[s.Station_ID];
      const rj = rejects(s.Station_ID);
      const eqs = equipment.filter((e) => (e.Station_IDs || "").split(/[;,、\s]+/).includes(s.Station_ID));
      const badges = [];
      if (rj) badges.push(`<span class="chip bad">✕ 判退 ${fmtInt(rj)}</span>`);
      if (s.Station_ID === "S04") badges.push(`<span class="chip">↺ 重新對準 ${fmtInt(flowDoc.rework.realign_units)}</span>`);
      if (s.Station_ID === "S07") badges.push(`<span class="chip">↺ 確認重測 ${fmtInt(flowDoc.rework.retest_units)}</span>`);
      const val = mode === "units" ? `${fmtInt(f.units_in)} 件` : `${s.Nominal_Duration_min} 分鐘`;
      return `<li><button type="button" class="station" data-id="${esc(s.Station_ID)}" aria-pressed="${s.Station_ID === sel}">
        <span class="sid">${esc(s.Station_ID)}</span><span class="sname">${esc(s.Station_Name_ZH)}</span>
        <span class="sval">${esc(val)}</span>
        <span class="eqs">${eqs.map((e) => `<span>${esc(e.Equipment_ID)}</span>`).join("")}</span>
        <span class="badges">${badges.join("")}</span></button></li>`;
    }).join("");
    flowEl.querySelectorAll(".station").forEach((b) => {
      b.addEventListener("click", () => select(b.dataset.id, false));
      b.addEventListener("keydown", (e) => {
        const i = stations.findIndex((s) => s.Station_ID === b.dataset.id);
        if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); select(stations[Math.min(stations.length - 1, i + 1)].Station_ID, true); }
        if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); select(stations[Math.max(0, i - 1)].Station_ID, true); }
      });
    });
  }
  function select(id, focus) {
    sel = id;
    history.replaceState(null, "", `#${id}`);
    renderFlow();
    renderRoute();
    renderDetail();
    if (focus) flowEl.querySelector(`[data-id="${id}"]`).focus();
  }
  // 產品流向圖（與面試展示模式 A2 共用 route_flow.js）：點圖上的站與點下方站點按鈕效果相同
  const renderRoute = () => routeFlow(document.getElementById("route-flow"), { stations, flowDoc, sel, onSelect: (id) => select(id, false) });

  const d = flowDoc.dispositions;
  document.getElementById("exits").innerHTML = `<span class="muted">S08 出口：</span>
    <span class="chip ok">合格入庫 ${fmtInt(d.STORE)}</span><span class="chip bad">報廢 ${fmtInt(d.SCRAP)}</span><span class="chip">退回供應商 ${fmtInt(d.RTV)}</span>`;

  function renderDetail() {
    const s = st(sel), f = flow[sel];
    const eqs = equipment.filter((e) => (e.Station_IDs || "").split(/[;,、\s]+/).includes(sel));
    const rows = f.by_operation_result.map((x) => `<tr><td>${esc(codeLabel(codeMap, "OPERATION", x.Operation_Code))}<br><small class="mono">${esc(x.Operation_Code)}</small></td>
      <td>${esc(codeLabel(codeMap, "RESULT", x.Result_Code))}<br><small class="mono">${esc(x.Result_Code)}</small></td><td class="n">${fmtInt(x.units)}</td></tr>`).join("");
    const extra = {
      S04: "點膠前任一迴路 > 對準內控門檻即重新對準一次（膠尚未固化，可以重對）。重新對準後仍超出內控者依規則續流（OVER_LIMIT_PROCEED）。",
      S05: "點膠與 UV 預固定在對準機上完成；熱固化在批次烘烤爐。設備占用時間以「批次」計算，不能把同爐多件的在爐時間相加。",
      S06: "與 S04 同件同迴路配對，計算固化損耗差 ΔIL_cure。WARN＝超過監控門檻但未判不良。",
      S07: "四條迴路全部 ≤ 規格才合格。首測不合格會清潔接頭後確認重測一次；FPY 只看第一次。",
      S08: "處置：合格入庫、報廢、退回供應商；E01 隔離品依最終測試資料複判。",
    }[sel] || "";
    document.getElementById("detail").innerHTML = `
      <h2>${esc(s.Station_ID)}｜${esc(s.Station_Name_ZH)} <small class="muted">${esc(s.Station_Name_EN)}</small></h2>
      <div class="grid g2">
        <div><p><strong>主要目的：</strong>${esc(s.Purpose_ZH)}</p>
          <p><strong>設備類型：</strong>${esc(s.Equipment_Type_ZH)}</p>
          <p><strong>輸入條件：</strong>${esc(s.Input_Condition_ZH)}<br><strong>輸出條件：</strong>${esc(s.Output_Condition_ZH)}</p></div>
        <div><p><strong>量測／檢驗項目：</strong>${esc(s.Inspection_Items_ZH)}</p>
          <p><strong>可能的工程異常（一般失效模式）：</strong>${esc(s.Possible_Issues_ZH)}<br>
            <small class="muted">此為製程設計階段既有的一般失效模式清單（Excel 04 製程站點），列出「可能」發生的異常類型，不是任何工程事件的調查結論。</small></p>
          <p><strong>名義處理時間：</strong><span class="num">${esc(s.Nominal_Duration_min)}</span> 分鐘（教學假設）</p></div>
      </div>
      ${extra ? `<p class="notice">${esc(extra)}</p>` : ""}
      <h3 style="margin-top:14px">設備</h3>
      <div class="table-wrap"><table><thead><tr><th>設備</th><th>名稱</th><th class="n">名義產出（件/時）</th><th class="n">批次容量</th><th>型號</th></tr></thead><tbody>
      ${eqs.map((e) => `<tr><td class="mono">${esc(e.Equipment_ID)}</td><td>${esc(e.Equipment_Name_ZH)}</td><td class="n">${e.Nominal_Throughput_UPH ?? "—"}</td>
        <td class="n">${e.Batch_Capacity_Units ? `${e.Batch_Capacity_Units} 件／${e.Batch_Process_min} 分` : "—"}</td><td><small>${esc(e.Model_Code)}</small></td></tr>`).join("")}
      </tbody></table></div>
      <h3 style="margin-top:14px">本站件數（唯一產品）：進站 <span class="num">${fmtInt(f.units_in)}</span> 件，過站紀錄 <span class="num">${fmtInt(f.records)}</span> 列</h3>
      <div class="table-wrap"><table><thead><tr><th>操作</th><th>結果</th><th class="n">產品數</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="muted" style="font-size:.85rem;margin-top:8px">資料：stations.json、equipment.json、station_flow.json（由 Excel 04、05、08 匯出）。相關 KPI 見 <a href="${url("quality/")}">品質儀表板</a>${sel === "S04" ? `、<a href="${url("e01/")}">E01</a>` : ""}${sel === "S05" || sel === "S06" ? `、<a href="${url("e02/")}">E02</a>` : ""}。</p>`;
  }

  document.querySelectorAll("#mode button").forEach((b) => b.addEventListener("click", () => {
    mode = b.dataset.mode;
    document.querySelectorAll("#mode button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    renderFlow();
  }));
  renderFlow();
  renderRoute();
  renderDetail();
});
