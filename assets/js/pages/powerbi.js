import { boot, loadContent, esc, url } from "../core.js?v=b8fd4f3565";

// Power BI 頁：只呈現 assets/content/powerbi_status.json 中「使用者提供的實際成果」。
// 每個報表頁保留三個位置：截圖（evidence）、工程結論（conclusion_zh）、規劃內容；未提供時一律顯示「待完成／待提供」。
boot(async () => {
  const s = await loadContent("powerbi_status");
  const $ = (id) => document.getElementById(id);
  $("facts").innerHTML = `<p class="muted">更新日期 ${esc(s.updated)}｜來源：${esc(s.source_zh)}</p>
    <ul class="plain">${s.reported_facts.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>`;
  $("pages").innerHTML = s.planned_pages.map((p) => {
    const shot = p.status === "done" && p.evidence
      ? `<img src="${esc(url(p.evidence))}" alt="${esc(p.name)} 截圖" style="max-width:100%;border:1px solid var(--border);border-radius:8px">`
      : `<div class="pending-box"><strong>待完成</strong><span>尚未提供實際截圖</span></div>`;
    const concl = p.conclusion_zh
      ? `<p><strong>工程結論：</strong>${esc(p.conclusion_zh)}</p>`
      : `<p class="muted"><strong>工程結論：</strong><span class="chip pending">待使用者撰寫</span></p>`;
    return `<div class="card"><h3>${esc(p.name)}</h3>${shot}${concl}
      <p class="muted" style="margin-top:8px;font-size:.9rem">規劃內容：${esc(p.content_zh)}</p></div>`;
  }).join("");
  const rows = s.kpi_crosscheck || [];
  $("cross").innerHTML = `
    <p>${rows.length ? "" : '<span class="chip pending">跨平台驗收：尚未完成</span> '}網站端已用公開 JSON 自動比對共同驗收案例（見 <a href="${url("data/")}">資料與驗算</a>）。
    Power BI 端已回報部分 KPI 與 E01 圖表建置，但<strong>逐項量值名稱與數值尚未提供</strong>，因此本網站目前不宣稱任何單一 KPI 已完成「跨平台驗收」。網站驗算通過不等於跨平台驗收完成。</p>
    <div class="table-wrap"><table><thead><tr><th>對照列</th><th>KPI</th><th>驗收案例</th><th class="n">Excel 正式值</th><th>網站</th><th>Power BI 量值</th><th class="n">Power BI 數值</th><th>狀態</th></tr></thead><tbody>
    ${rows.length ? rows.map((c) => `<tr><td class="mono">${esc(c.row_id)}</td><td>${esc(c.kpi)}</td><td class="mono">${esc(c.at)}</td><td class="n">${esc(c.excel_value)}</td>
      <td>${esc(c.web_status)}</td><td>${esc(c.pbi_measure || "待提供")}</td><td class="n">${esc(c.pbi_value ?? "待提供")}</td>
      <td><span class="chip ${c.status === "已驗收" ? "ok" : "pending"}">${esc(c.status || "待驗收")}</span></td></tr>`).join("")
      : `<tr><td colspan="8" class="muted">保留位置：Power BI 逐項驗算結果提供後，於此列出與 Excel 正式值、網站結果的對照。目前全部為「待驗收」。</td></tr>`}
    </tbody></table></div>`;
  $("deliv").innerHTML = s.deliverables.map((d) => `<tr><td class="mono">${esc(d.id)}</td><td>${esc(d.zh)}</td><td><span class="chip ${d.status === "done" ? "ok" : "pending"}">${d.status === "done" ? "已提供" : "待提供"}</span></td></tr>`).join("");
});
