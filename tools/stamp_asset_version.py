# -*- coding: utf-8 -*-
"""
前端資產版本戳記（W2-2-R1：修正瀏覽器快取造成的新舊檔案混用）
================================================================
問題：靜態網站的 HTML、CSS 與 ES 模組（import ... from "../core.js"）網址固定不變；
伺服器沒有送 Cache-Control 時，瀏覽器依 Last-Modified 做「推測式快取」，更新後可能用新 HTML 搭配舊模組。

做法（低複雜度、適用本機與 GitHub Pages）：
  * 以全部前端檔案（全部頁面、assets/js、assets/css、vendor）的內容計算一個版本號（SHA-256 前 10 碼）；
    計算前先移除既有的 ?v= 戳記，所以重複執行結果相同（冪等）。
  * 在每個 HTML 的 <script src>／<link href>，以及每個 JS 的相對 import 加上同一個 ?v=版本號。
    任何前端檔案一改，所有網址一起改變 → 瀏覽器一定重新下載，不會新舊混用。
  * 第三方 vendor 檔案不修改（只參與版本號計算）。資料 JSON 由 core.js 以 cache:"no-cache" 讀取，每次都向伺服器確認。

用法：
  python tools/stamp_asset_version.py           # 更新戳記
  python tools/stamp_asset_version.py --check   # 只檢查；有任何檔案未戳記或戳記過期 → 結束碼 1
"""
import argparse
import hashlib
import re
import sys
from pathlib import Path

SITE = Path(__file__).resolve().parents[1]
PAGES = ["index.html", "process/index.html", "quality/index.html", "unit/index.html", "e01/index.html", "e02/index.html",
         "physics/index.html", "data/index.html", "presentation/index.html"]
RETIRED_PAGES = ["powerbi/index.html"]  # 已停止、不發布；開發資料夾內仍存在時一併戳記，避免留下過期參照
VENDOR_DIR = "assets/vendor/"
V = r"(?:\?v=[0-9a-f]{6,})?"
RE_HTML = re.compile(r'(<(?:script|link)\b[^>]*?\b(?:src|href)=")((?:\.\.?/|assets/)[^"?#:]*\.(?:m?js|css))' + V + r'(")')
RE_JS = re.compile(r'(\b(?:from|import)\s*\(?\s*["\'])(\.\.?/[^"\'?#]+\.m?js)' + V + r'(["\'])')
STRIP = re.compile(r"\?v=[0-9a-f]{6,}")


def front_files():
    fs = [SITE / p for p in PAGES] + [SITE / p for p in RETIRED_PAGES if (SITE / p).is_file()]
    fs += sorted((SITE / "assets/js").rglob("*.js"))
    fs += sorted((SITE / "assets/css").glob("*.css"))
    fs += sorted(p for p in (SITE / VENDOR_DIR).rglob("*") if p.is_file() and p.suffix in (".mjs", ".js", ".css"))
    return fs


def rel(p):
    return p.relative_to(SITE).as_posix()


def compute_version(files):
    h = hashlib.sha256()
    for p in files:
        h.update(rel(p).encode() + b"\0")
        h.update(STRIP.sub("", p.read_bytes().decode("utf-8")).encode("utf-8") + b"\0")
    return h.hexdigest()[:10]


def stamped_text(p, ver):
    t = p.read_bytes().decode("utf-8")  # 保留原本的換行字元（不經 universal newline 轉換）
    if p.suffix == ".html":
        return t, RE_HTML.sub(lambda m: f"{m.group(1)}{m.group(2)}?v={ver}{m.group(3)}", t)
    return t, RE_JS.sub(lambda m: f"{m.group(1)}{m.group(2)}?v={ver}{m.group(3)}", t)


def plan():
    files = front_files()
    ver = compute_version(files)
    changes, refs = [], 0
    for p in files:
        if rel(p).startswith(VENDOR_DIR):
            continue
        old, new = stamped_text(p, ver)
        refs += len((RE_HTML if p.suffix == ".html" else RE_JS).findall(new))
        if new != old:
            changes.append((p, new))
    return ver, changes, refs


def check():
    """供其他工具呼叫：回傳 (版本號, 未更新的檔案清單)"""
    ver, changes, _ = plan()
    return ver, [rel(p) for p, _ in changes]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    ver, changes, refs = plan()
    if a.check:
        if changes:
            print(f"FAIL：資產版本 {ver}；{len(changes)} 個檔案未戳記或戳記過期：" + "、".join(rel(p) for p, _ in changes))
            sys.exit(1)
        print(f"PASS：資產版本 {ver}；{refs} 個本機資產參照全部一致")
        return
    for p, new in changes:
        p.write_bytes(new.encode("utf-8"))
    print(f"資產版本 {ver}：更新 {len(changes)} 個檔案；共 {refs} 個本機資產參照")


if __name__ == "__main__":
    main()
