// 跨頁追溯與返回（W2-2）：所有頁面（含面試展示模式）用同一套規則產生「開啟產品履歷」連結與「返回原分析情境」。
// 返回位置以「網站根目錄相對路徑＋查詢參數＋雜湊」保存（例如 e01/?eq=AL-03&t=…&pt=U…、presentation/#/2/1），
// 因此在 GitHub Pages 子路徑下也成立；只接受站內相對路徑，避免被當成任意網址跳轉。
import { url, ROOT, safeFrom } from "./core.js?v=b8fd4f3565";

export { safeFrom };

/** 目前頁面相對於網站根目錄的位置（含 ?query 與 #hash） */
export function herePath() {
  const root = new URL(`${ROOT}/`, location.href);
  const here = new URL(location.href);
  let p = here.pathname.startsWith(root.pathname) ? here.pathname.slice(root.pathname.length) : here.pathname.replace(/^\//, "");
  p = p.replace(/index\.html$/, "");
  return p + here.search + here.hash;
}

/** 產品履歷連結。label＝返回按鈕上的文字（例如「E01 管制圖」）；from 預設為目前位置 */
export function unitHref(id, { label = document.title.split("｜")[0], from = herePath() } = {}) {
  const q = new URLSearchParams({ id });
  if (from) q.set("from", from);
  if (label) q.set("fromLabel", label);
  return `${url("unit/")}?${q.toString()}`;
}

/** 工程分析頁連結（帶返回位置）：由簡報進入 E01／E02／品質等頁後，頁首會出現「← 返回」 */
export function pageHref(path, { label, from = herePath() }) {
  return `${url(path)}?${new URLSearchParams({ from, fromLabel: label })}`;
}

/** 以 replaceState 把目前分析狀態寫回網址（不新增瀏覽紀錄），讓返回時可以恢復 */
export function saveState(params) {
  const u = new URL(location.href);
  for (const [k, v] of Object.entries(params)) {
    if (v == null || v === "") u.searchParams.delete(k); else u.searchParams.set(k, v);
  }
  history.replaceState(history.state, "", u.pathname + u.search + u.hash);
}

export function readState(keys) {
  const q = new URLSearchParams(location.search);
  return Object.fromEntries(keys.map((k) => [k, q.get(k)]));
}
