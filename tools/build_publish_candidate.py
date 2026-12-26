# -*- coding: utf-8 -*-
"""
建立發布候選資料夾（W1.2；W2-2 擴充白名單；W2-2-R1 加入資產版本戳記檢查）
==========================
以「明確檔案白名單」從網站開發資料夾複製到 publish_candidate/：
  * 只複製下方 PUBLISH_FILES 與 DATA_FILES 逐一列名的檔案；不用萬用字元，不依賴 .gitignore。
  * 資料檔必須與 assets/data/manifest.json 的 SHA-256 一致，且來源 Excel MD5 必須是定版值。
  * 任何檢查失敗 → 不建立（先建在暫存資料夾，全部通過才取代 publish_candidate/）。
  * 建置紀錄寫到 audit/PUBLISH_CANDIDATE_MANIFEST.json（本機專用，不隨發布）。

建立後請執行：python tools/audit_public_site.py --root publish_candidate --candidate

用法：python tools/build_publish_candidate.py
"""
import hashlib
import json
import shutil
import sys
import tempfile
from datetime import datetime
from pathlib import Path

sys.dont_write_bytecode = True  # 匯入 stamp_asset_version 時不產生 __pycache__（.pyc 內含本機絕對路徑）
SITE = Path(__file__).resolve().parents[1]
OUT = SITE / "publish_candidate"
PINNED_MD5 = "171f652bf039c5a53308da0bb9fc194d"

# ---- 發布白名單：逐檔列名（新增任何公開檔案都必須先審查，再加入此清單）----
PUBLISH_FILES = [
    # 9 個頁面（Power BI 已停止開發：powerbi/ 頁面、程式與狀態檔只保留在開發資料夾，見 RETIRED_FILES）
    "index.html", "process/index.html", "quality/index.html", "e01/index.html", "e02/index.html",
    "physics/index.html", "data/index.html", "unit/index.html", "presentation/index.html",
    # 樣式與前端程式
    "assets/css/site.css", "assets/css/present.css",
    "assets/js/core.js", "assets/js/kpi.js", "assets/js/charts.js", "assets/js/timeline.js",
    "assets/js/acceptance.js", "assets/js/file-guard.js",
    # W2-2 共用工程核心（兩種展示模式共用）
    "assets/js/trace.js", "assets/js/trace_charts.js", "assets/js/context.js", "assets/js/acceptance_detail.js",
    # W2-2-R1：兩種模式共用的 E01 四步摘要、產品流向圖
    "assets/js/story.js", "assets/js/route_flow.js",
    "assets/js/pages/home.js", "assets/js/pages/process.js", "assets/js/pages/quality.js", "assets/js/pages/e01.js",
    "assets/js/pages/e02.js", "assets/js/pages/physics.js", "assets/js/pages/data.js",
    "assets/js/pages/unit.js", "assets/js/pages/present.js",
    # 第三方：reveal.js 6.0.2（MIT，本機 vendor，未修改；只取實際使用的已編譯檔案）
    "assets/vendor/reveal/reveal.mjs", "assets/vendor/reveal/reveal.css", "assets/vendor/reveal/plugin/notes.mjs",
    "assets/vendor/reveal/LICENSE.txt", "assets/vendor/reveal/README.txt",
    # GitHub Pages 設定（空檔）
    ".nojekyll",
]
# 已停止的 Power BI 項目：原始檔保留在開發資料夾，不發布（W2-2-R2）
RETIRED_FILES = ["powerbi/index.html", "assets/js/pages/powerbi.js", "assets/content/powerbi_status.json"]
DATA_FILES = [
    "calc_examples.json", "calendar.json", "code_map.json", "equip_daily.json", "equipment.json", "events.json",
    "fact_unit.json", "kpi_definitions.json", "kpi_expected.json", "meta.json", "params_public.json", "sources.json",
    "spc_limits.json", "spc_points.json", "station_flow.json", "stations.json", "validation_summary.json", "manifest.json",
    # W2-1 明細層（按需載入）
    "fact_route.json", "fact_optical.json", "fact_loop.json", "cure_batches.json", "materials.json", "hold_review.json",
]
ALL_FILES = PUBLISH_FILES + [f"assets/data/{n}" for n in DATA_FILES]


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def main():
    errs = []
    for r in ALL_FILES:
        if not (SITE / r).is_file():
            errs.append(f"白名單檔案不存在：{r}")
    man = json.loads((SITE / "assets/data/manifest.json").read_text(encoding="utf-8"))
    if man["source"]["md5"] != PINNED_MD5:
        errs.append("manifest 記錄的來源 Excel MD5 不是定版值")
    listed = {f["name"]: f["sha256"] for f in man["files"]}
    if set(listed) != set(DATA_FILES) - {"manifest.json"}:
        errs.append(f"manifest 檔案清單與 DATA_FILES 不一致：{sorted(set(listed) ^ (set(DATA_FILES) - {'manifest.json'}))}")
    for n, h in listed.items():
        p = SITE / "assets/data" / n
        if p.exists() and sha(p) != h:
            errs.append(f"{n} 的 SHA-256 與 manifest 不符（請重新執行匯出工具）")
    # 資產版本戳記必須是最新的（否則瀏覽器可能拿舊快取模組搭配新頁面）
    from stamp_asset_version import check as stamp_check
    ver, stale = stamp_check()
    if stale:
        errs.append(f"資產版本戳記未更新（請先執行 tools/stamp_asset_version.py）：{'、'.join(stale)}")
    # 開發資料夾中「看似可公開、但未列入白名單」的檔案：只回報、不複製
    cand = [p.relative_to(SITE).as_posix() for p in SITE.rglob("*") if p.is_file()]
    skipped = sorted(r for r in cand if r not in ALL_FILES and not r.startswith(("tools/", "audit/", "publish_candidate/")))
    if errs:
        print("建置中止：")
        for e in errs:
            print("  ✕ " + e)
        sys.exit(1)

    tmp = Path(tempfile.mkdtemp(prefix="fau_pub_"))
    try:
        for r in ALL_FILES:
            d = tmp / r
            d.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(SITE / r, d)
        assert OUT.resolve().parent == SITE.resolve() and OUT.name == "publish_candidate"
        if OUT.exists():
            shutil.rmtree(OUT)
        shutil.copytree(tmp, OUT)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    record = {"built_at": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"), "output": "publish_candidate/", "file_count": len(ALL_FILES),
              "source_excel_md5": man["source"]["md5"], "exporter_version": man["exporter_version"], "asset_version": ver,
              "files": [{"path": r, "sha256": sha(OUT / r), "bytes": (OUT / r).stat().st_size} for r in ALL_FILES],
              "not_copied_from_site_root": skipped}
    (SITE / "audit").mkdir(exist_ok=True)
    (SITE / "audit/PUBLISH_CANDIDATE_MANIFEST.json").write_text(json.dumps(record, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"已建立 publish_candidate/：{len(ALL_FILES)} 個檔案，共 {sum(f['bytes'] for f in record['files']) / 1e6:.2f} MB")
    print("刻意未複製（不在白名單）：" + ("、".join(skipped) if skipped else "無"))


if __name__ == "__main__":
    main()
