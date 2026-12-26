# -*- coding: utf-8 -*-
"""
瀏覽器快取與版本一致性測試（W2-2-R1）
=====================================
模擬「網站更新」：伺服器先提供舊版 A，瀏覽器（開啟快取、不關閉）先瀏覽 A；接著伺服器切換成新版 B，
再檢查各種操作後，頁面 HTML、所有 JS／CSS 模組是否來自「同一個版本」（不得新舊混用）。

A、B 由發布候選白名單複製而來，只加上測試標記：
  * 每個 HTML 加 data-qa-html="A|B"；core.js 設定 data-qa-build="A|B"（實際執行的是哪一版 core.js）
  * B 的 core.js 多一個匯出 QA_NEW，B 的 unit.js 會 import 它——舊 core.js 搭配新 unit.js 會像使用者遇到的一樣卡在載入中
情境：
  0. 重現原始問題：未加版本戳記＋伺服器不送 Cache-Control（舊 serve.bat 的 python -m http.server）、舊檔案修改時間較早
  1. 修正後：版本戳記＋本機 serve.bat 標頭（Cache-Control: no-cache），根路徑與 GitHub Pages 子路徑
  2. 修正後：版本戳記＋GitHub Pages 標頭（Cache-Control: max-age=600），根路徑與子路徑
每個修正後情境都測：正常重新整理、一般導覽、工程分析模式 ↔ 面試展示模式互相跳轉、強制重新整理、新瀏覽器工作階段。
只用 Python 標準函式庫。

用法：python tools/qa/cache_version_test.py [--log 檔案]
"""
import argparse
import http.server
import json
import os
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path
from urllib.parse import unquote, urlsplit

sys.dont_write_bytecode = True
QA = Path(__file__).resolve().parent
TOOLS = QA.parent
SITE = TOOLS.parent
sys.path.insert(0, str(QA)); sys.path.insert(0, str(TOOLS))
from cdp_console_check import BROWSERS, BLOCK_EXTERNAL, CDP  # noqa: E402
from build_publish_candidate import ALL_FILES  # noqa: E402
import stamp_asset_version as stamp  # noqa: E402

STATE = {"root": None, "headers": "plain", "prefix": "/"}


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".mjs": "text/javascript"}

    def translate_path(self, path):
        p = posixpath.normpath(unquote(urlsplit(path).path))
        pre = STATE["prefix"].rstrip("/")
        if pre and p.startswith(pre):
            p = p[len(pre):] or "/"
        rel = p.lstrip("/")
        full = Path(STATE["root"]) / rel
        return str(full)

    def end_headers(self):
        h = STATE["headers"]
        if h == "no-cache":
            self.send_header("Cache-Control", "no-cache")
        elif h == "max-age":
            self.send_header("Cache-Control", "max-age=600")
        super().end_headers()

    def log_message(self, *a):
        pass


def make_versions(work, stamped):
    dirs = {}
    for b in ("A", "B"):
        d = work / b
        for r in ALL_FILES:
            (d / r).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(SITE / r, d / r)
        for p in d.rglob("*.html"):
            t = p.read_bytes().decode("utf-8").replace('<html lang="zh-Hant"', f'<html data-qa-html="{b}" lang="zh-Hant"', 1)
            p.write_bytes(t.encode("utf-8"))
        core = d / "assets/js/core.js"
        extra = f'\nexport const QA_BUILD = "{b}";\ndocument.documentElement.dataset.qaBuild = QA_BUILD;\n' + ("export const QA_NEW = 1;\n" if b == "B" else "")
        core.write_bytes(core.read_bytes() + extra.encode("utf-8"))
        if b == "B":
            u = d / "assets/js/pages/unit.js"
            u.write_bytes(b'import { QA_NEW } from "../core.js";\nvoid QA_NEW;\n' + u.read_bytes())
        if stamped:
            stamp.SITE = d
            _, changes, _ = stamp.plan()
            for p, new in changes:
                p.write_bytes(new.encode("utf-8"))
            stamp.SITE = SITE
        else:
            for p in list(d.rglob("*.html")) + list(d.rglob("*.js")):
                p.write_bytes(stamp.STRIP.sub("", p.read_bytes().decode("utf-8")).encode("utf-8"))
        dirs[b] = d
    if not stamped:  # 舊版檔案「很久以前修改」：沒有 Cache-Control 時，瀏覽器依 Last-Modified 推測可快取數天
        old = time.time() - 60 * 86400
        for p in dirs["A"].rglob("*"):
            if p.is_file():
                os.utime(p, (old, old))
    ver = {}
    for b, d in dirs.items():
        stamp.SITE = d
        ver[b] = stamp.compute_version(stamp.front_files()) if stamped else "unstamped"
        stamp.SITE = SITE
    return dirs, ver


STATE_JS = """(()=>{const e=document.documentElement;const res=performance.getEntriesByType('resource').map(r=>r.name)
  .filter(n=>/\\/assets\\/(js|css|vendor)\\//.test(n)).map(n=>{const m=n.match(/[?&]v=([0-9a-f]+)/);return m?m[1]:'none'});
  return {html:e.dataset.qaHtml||'',build:e.dataset.qaBuild||'',ver:e.dataset.assetVersion||'',ready:e.dataset.ready||'',
    errors:(window.__errors||[]).length,resVers:[...new Set(res)],nRes:res.length,stuck:/載入產品資料中|載入中…/.test((document.getElementById('load')||{}).textContent||'')}})()"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--log", default=None)
    a = ap.parse_args()
    results = []
    lines = []

    def log(ok, msg):
        results.append(bool(ok))
        s = f"[{'PASS' if ok else 'FAIL'}] {msg}"
        lines.append(s)
        print(s, flush=True)

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    browser = next(b for b in BROWSERS if Path(b).exists())
    dport = 9377

    def run(label, stamped, headers, prefix, expect_fixed):
        work = Path(tempfile.mkdtemp(prefix="fau_cache_"))
        dirs, ver = make_versions(work, stamped)
        STATE.update(root=str(dirs["A"]), headers=headers, prefix=prefix)
        base = f"http://127.0.0.1:{port}{prefix}"
        prof = tempfile.mkdtemp(prefix="fau_cprof_")
        proc = subprocess.Popen([browser, "--headless=new", "--disable-gpu", f"--remote-debugging-port={dport}", f"--user-data-dir={prof}",
                                 "--no-first-run", BLOCK_EXTERNAL, "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(100):
                try:
                    tabs = [t for t in json.load(urllib.request.urlopen(f"http://127.0.0.1:{dport}/json")) if t["type"] == "page"]
                    ws = tabs[0]["webSocketDebuggerUrl"]
                    break
                except Exception:  # noqa: BLE001
                    time.sleep(0.2)
            c = CDP(ws)
            for d in ["Runtime", "Page", "Network"]:
                c.call(f"{d}.enable")
            ev = lambda cc, js: cc.call("Runtime.evaluate", {"expression": js, "returnByValue": True})["result"].get("value")

            def settle(cc, sec=12):
                t0 = time.time()
                while time.time() - t0 < sec:
                    cc.pump(0.3)
                    try:
                        if ev(cc, "document.documentElement.dataset.ready||''") and ev(cc, "document.readyState") == "complete":
                            break
                    except Exception:  # noqa: BLE001
                        pass
                cc.pump(0.5)
                return ev(cc, STATE_JS)

            def nav(cc, path):
                cc.call("Page.navigate", {"url": base + path})
                return settle(cc)

            def consistent(s):
                return (s["html"] == s["build"] and s["build"] in ver and s["ver"] == ver[s["build"]] and s["resVers"] == [ver[s["build"]]] if stamped else s["html"] == s["build"]) \
                    and s["ready"] == "1" and s["errors"] == 0 and not s["stuck"]

            def desc(s):
                return f"HTML {s['html']}／執行中 core.js {s['build'] or '（未執行）'}／版本 {s['ver']}／資源版本 {s['resVers']}／ready {s['ready'] or '—'}／錯誤 {s['errors']}" + ("／卡在載入中" if s["stuck"] else "")

            # 先以舊版 A 瀏覽（建立快取）
            for p in ["", "process/", "presentation/"]:
                s = nav(c, p)
            log(consistent(s) and s["build"] == "A", f"{label}｜先瀏覽舊版 A（首頁、製程、面試展示）：{desc(s)}")
            STATE["root"] = str(dirs["B"])  # 網站更新為 B
            steps = []
            c.call("Page.reload", {"ignoreCache": False}); steps.append(("正常重新整理（面試展示）", settle(c)))
            steps.append(("一般導覽回首頁", nav(c, "")))
            c.call("Page.reload", {"ignoreCache": False}); steps.append(("首頁正常重新整理", settle(c)))
            ev(c, "(document.querySelector('a.present-link')||{click(){}}).click()"); steps.append(("工程分析 → 面試展示（點導覽列）", settle(c)))
            ev(c, "(document.querySelector('.p-toolbar a.p-btn')||{click(){}}).click()"); steps.append(("面試展示 → 工程分析（點工具列）", settle(c)))
            steps.append(("前往從未開過的頁面（產品履歷）", nav(c, "unit/?id=U260708-021")))
            c.call("Page.reload", {"ignoreCache": True}); steps.append(("強制重新整理", settle(c)))
            if expect_fixed:
                for name, s in steps:
                    log(consistent(s), f"{label}｜{name}：{desc(s)}")
                log(steps[-1][1]["build"] == "B", f"{label}｜強制重新整理後一定是新版 B")
                # 新瀏覽器工作階段（獨立的瀏覽器內容，不共用快取）
                cb = CDP(json.load(urllib.request.urlopen(f"http://127.0.0.1:{dport}/json/version"))["webSocketDebuggerUrl"])  # 瀏覽器層級連線
                ctx = cb.call("Target.createBrowserContext")["browserContextId"]
                tid = cb.call("Target.createTarget", {"url": "about:blank", "browserContextId": ctx})["targetId"]
                ws2 = next(t["webSocketDebuggerUrl"] for t in json.load(urllib.request.urlopen(f"http://127.0.0.1:{dport}/json")) if t["id"] == tid)
                c2 = CDP(ws2)
                for d in ["Runtime", "Page"]:
                    c2.call(f"{d}.enable")
                c2.call("Page.navigate", {"url": base}); s = settle(c2)
                log(consistent(s) and s["build"] == "B", f"{label}｜新瀏覽器工作階段：{desc(s)}")
                c2.call("Page.navigate", {"url": base + "presentation/"}); s = settle(c2)
                log(consistent(s) and s["build"] == "B" and ev(c2, "!!window.__deck"), f"{label}｜新工作階段開啟面試展示：{desc(s)}")
            else:
                mixed = [(n, s) for n, s in steps if not consistent(s)]
                log(bool(mixed), f"{label}｜重現原始問題：{len(mixed)}/{len(steps)} 個操作出現新舊版本混用或卡住" +
                    ("；例：" + "；".join(f"{n} → {desc(s)}" for n, s in mixed[:3]) if mixed else "（本次未重現）"))
        finally:
            proc.terminate()
            time.sleep(0.5)
            shutil.rmtree(work, ignore_errors=True)

    run("原始問題重現（無戳記、無 Cache-Control）", False, "plain", "/", False)
    run("修正後｜本機 serve.bat（no-cache）｜根路徑", True, "no-cache", "/", True)
    run("修正後｜本機 serve.bat（no-cache）｜子路徑", True, "no-cache", "/fau-photonics-portfolio/", True)
    run("修正後｜GitHub Pages 標頭（max-age=600）｜根路徑", True, "max-age", "/", True)
    run("修正後｜GitHub Pages 標頭（max-age=600）｜子路徑", True, "max-age", "/fau-photonics-portfolio/", True)
    srv.shutdown()
    ok = sum(results)
    lines.append(f"\n結果：{ok}/{len(results)} 通過")
    print(lines[-1])
    if a.log:
        Path(a.log).write_text("\n".join(lines), encoding="utf-8")
    sys.exit(0 if ok == len(results) else 1)


if __name__ == "__main__":
    main()
