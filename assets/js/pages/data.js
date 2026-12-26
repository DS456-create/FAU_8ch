import { boot, loadTable, loadJSON, esc, fmtTime, url } from "../core.js?v=b8fd4f3565";
import { runAcceptance } from "../acceptance.js?v=b8fd4f3565";
import { runDetailAcceptance } from "../acceptance_detail.js?v=b8fd4f3565";
import { loadDetail } from "../trace.js?v=b8fd4f3565";

const fmt = (v) => (v == null ? "—" : Number.isInteger(v) ? String(v) : Number(v).toFixed(6));

boot(async () => {
  const $ = (id) => document.getElementById(id);
  const m = await loadJSON("manifest");
  $("manifest").innerHTML = `<p>來源：<code>${esc(m.source.workbook)}</code>（MD5 <code>${esc(m.source.md5)}</code>）｜匯出 ${esc(fmtTime(m.generated_at))}｜匯出程式 ${esc(m.exporter_version)}｜
    匯出時 Python 驗收 ${m.checks.acceptance.passed}/${m.checks.acceptance.total} 通過｜禁止項目掃描 ${esc(m.checks.forbidden_scan)}</p>
    <div class="table-wrap"><table><thead><tr><th>檔案</th><th class="n">列數</th><th class="n">大小</th><th>SHA-256（前 16 碼）</th></tr></thead><tbody>
    ${m.files.map((f) => `<tr><td><a href="${url(`assets/data/${f.name}`)}">${esc(f.name)}</a></td><td class="n">${f.rows == null ? "—（非資料表）" : f.rows}</td><td class="n">${(f.bytes / 1024).toFixed(1)} KB</td><td class="mono">${esc(f.sha256.slice(0, 16))}…</td></tr>`).join("")}
    </tbody></table></div>
    <h3 style="margin-top:14px">遮蔽紀錄</h3><ul class="plain">${m.checks.redactions.map((r) => `<li><span class="mono">${esc(r.event)}</span>．${esc(r.field)}：${esc(r.reason)}</li>`).join("")}</ul>`;

  async function run() {
    $("summary").textContent = "計算中…";
    const [units, points, limits, equipDaily, calendar, expected] = await Promise.all([
      loadTable("fact_unit"), loadTable("spc_points"), loadTable("spc_limits"), loadTable("equip_daily"), loadTable("calendar"), loadJSON("kpi_expected")]);
    const res = runAcceptance({ units, points, limits, equipDaily, calendar, expected });
    window.__acceptanceResults = res; // 供本機驗收工具讀取（跨平台驗收矩陣使用實際測試結果）
    const pass = res.filter((r) => r.ok).length;
    $("summary").innerHTML = `<span class="${pass === res.length ? "pass" : "fail"}">${pass} / ${res.length} 通過</span>`;
    $("results").innerHTML = res.map((r, i) => `<tr${i === res.findIndex((x) => x.id === r.id) ? ` id="${esc(r.id)}"` : ""}><td class="mono">${esc(r.id)}</td><td>${esc(r.label)}</td>
      <td class="n">${fmt(r.got)}</td><td class="n">${fmt(r.exp)}</td><td class="${r.ok ? "pass" : "fail"}">${r.ok ? "✓ 通過" : "✕ 不符"}</td></tr>`).join("");
    document.documentElement.dataset.acceptance = `${pass}/${res.length}`;
    if (location.hash) { const el = document.getElementById(location.hash.slice(1)); if (el) el.scrollIntoView(); }
  }
  $("run").addEventListener("click", run);

  // W2-1／W2-2 明細驗收（按需載入明細資料）
  async function runDetail() {
    $("detail-summary").textContent = "載入明細並計算中…";
    const t0 = performance.now();
    const [T, ed] = await Promise.all([loadDetail(), loadTable("equip_daily")]);
    const t1 = performance.now();
    const { res, timing } = runDetailAcceptance(T, m, ed);
    window.__detailAcceptance = { res, timing: { loadMs: t1 - t0, ...T.timing, ...timing } };
    const pass = res.filter((r) => r.ok).length;
    const f2 = (v) => (typeof v === "boolean" ? (v ? "是" : "否") : fmt(v));
    $("detail-summary").innerHTML = `<span class="${pass === res.length ? "pass" : "fail"}">${pass} / ${res.length} 通過</span>
      <span class="muted">｜明細載入與解析 ${(t1 - t0).toFixed(0)} ms｜全部產品履歷建立 ${timing.unitHistoryAllMs.toFixed(0)} ms（本機瀏覽器實測）</span>`;
    $("detail-results").innerHTML = res.map((r) => `<tr><td class="mono">${esc(r.id)}</td><td>${esc(r.label)}</td><td class="n">${f2(r.got)}</td><td class="n">${f2(r.exp)}</td>
      <td class="${r.ok ? "pass" : "fail"}">${r.ok ? "✓ 通過" : "✕ 不符"}</td></tr>`).join("");
    document.documentElement.dataset.detailAcceptance = `${pass}/${res.length}`;
  }
  $("run-detail").addEventListener("click", runDetail);
  // 帶 #AT-xxx 或 ?autorun 進入時自動執行，方便從 KPI 卡片跳轉查看
  if (location.hash.startsWith("#AT-") || new URLSearchParams(location.search).has("autorun")) await run();
  if (new URLSearchParams(location.search).has("autorun") || location.hash === "#detail-acceptance") await runDetail();
});
