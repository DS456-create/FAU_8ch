# -*- coding: utf-8 -*-
"""
面試展示模式（Reveal.js）瀏覽器層級測試（W2-2）
==============================================
以 Chrome DevTools Protocol 送出「真實」鍵盤與滑鼠事件（Input.dispatchKeyEvent／dispatchMouseEvent，
不是 JavaScript 合成事件），在 1366×768 與 1920×1080 檢查：
  * W2-2-R3：13 張同一層連續投影片；← → ↑ ↓ 逐張前後、無 fragment（空白鍵＝下一張）、Esc 總覽（全部縮圖都可見）、F 全螢幕與退出、S 講者備註視窗
  * 工具列按鈕（總覽、全螢幕）可用滑鼠操作
  * 簡報縮放後，滑鼠點到的圖表點＝實際被選取的點（座標一致）
  * 管制點 → 產品履歷 → 返回原章節
  * 總覽模式下各投影片的圖表都已繪製
  * 阻擋所有外部網路時仍可完整操作；所有請求都在本機
  * 每張投影片截圖（--shots）
  * W2-2-R2：A1 → C3 → 產品履歷 → 返回；E02 → 深入分析 → 返回；D1 → E02 分析 → 返回；工程模式深淺色切換；
    方向按鈕可點且不蓋住內容；C2／C3／B2 標籤不壓到資料點
只用 Python 標準函式庫。可用 --viewports 與 --port 分開平行執行兩種解析度。

用法：python tools/qa/present_cdp_test.py --base http://127.0.0.1:8770/ [--shots audit/screens]
"""
import argparse
import base64
import json
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from cdp_console_check import BROWSERS, BLOCK_EXTERNAL, CDP  # noqa: E402

KEYS = {"ArrowRight": 39, "ArrowLeft": 37, "ArrowDown": 40, "ArrowUp": 38, "Escape": 27, " ": 32, "f": 70, "s": 83}
SLIDES = ["a1", "a2", "b1", "b2", "c1", "c2", "c3", "c4", "e02plan", "e02", "phys", "valid", "d1"]
N = len(SLIDES)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", required=True)
    ap.add_argument("--shots", default=None)
    ap.add_argument("--headed", action="store_true", help="以有畫面的 Chrome 執行（實際驗證全螢幕；會短暫出現瀏覽器視窗）")
    ap.add_argument("--viewports", nargs="*", default=["1366x768", "1920x1080"])
    ap.add_argument("--port", type=int, default=9361)
    a = ap.parse_args()
    base = a.base if a.base.endswith("/") else a.base + "/"
    browser = next(b for b in BROWSERS if Path(b).exists())
    port = a.port
    proc = subprocess.Popen([browser, *([] if a.headed else ["--headless=new"]), "--disable-gpu", f"--remote-debugging-port={port}", f"--user-data-dir={tempfile.mkdtemp(prefix='fau_pres_')}",
                             "--no-first-run", BLOCK_EXTERNAL, "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    results, requests = [], []

    def log(ok, msg):
        results.append((bool(ok), msg))
        print(f"[{'PASS' if ok else 'FAIL'}] {msg}")

    try:
        for _ in range(100):
            try:
                ws = [t for t in json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json")) if t["type"] == "page"][0]["webSocketDebuggerUrl"]
                break
            except Exception:  # noqa: BLE001
                time.sleep(0.2)
        c = CDP(ws)
        for d in ["Runtime", "Page", "Network", "Log"]:
            c.call(f"{d}.enable")
        ev = lambda js: c.call("Runtime.evaluate", {"expression": js, "returnByValue": True, "awaitPromise": True})["result"].get("value")

        def key(k):
            code = KEYS[k]
            for t in ("rawKeyDown", "keyUp"):
                p = {"type": t, "key": k, "windowsVirtualKeyCode": code, "nativeVirtualKeyCode": code, "code": {" ": "Space"}.get(k, k if len(k) > 1 else f"Key{k.upper()}")}
                if t == "rawKeyDown" and len(k) == 1:
                    c.call("Input.dispatchKeyEvent", {**p, "type": "keyDown", "text": k})
                else:
                    c.call("Input.dispatchKeyEvent", p)
            c.pump(0.6)

        def click(x, y):
            for t in ("mouseMoved", "mousePressed", "mouseReleased"):
                c.call("Input.dispatchMouseEvent", {"type": t, "x": x, "y": y, "button": "left", "clickCount": 1})
            c.pump(0.5)

        def rect(sel):
            return ev(f"(()=>{{const r=document.querySelector({json.dumps(sel)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2,r.width,r.height]}})()")

        def nav(url):
            if url == "about:blank":  # 只用來清掉同頁雜湊導覽，不等待網站就緒旗標
                c.call("Page.navigate", {"url": url}); c.pump(0.2)
                return
            c.call("Page.navigate", {"url": url})
            for _ in range(80):
                c.pump(0.25)
                if ev("document.documentElement.dataset.ready||''"):
                    break
            c.pump(0.6)

        idx = lambda: ev("JSON.stringify(window.__deck.getIndices())")
        for vw, vh in [tuple(map(int, v.split("x"))) for v in a.viewports]:
            tag = f"{vw}×{vh}"
            c.call("Emulation.setDeviceMetricsOverride", dict(width=vw, height=vh, deviceScaleFactor=1, mobile=False))
            c.events.clear()
            nav(base + "presentation/")
            log(ev("document.documentElement.dataset.ready") == "1" and ev("window.__deck.getTotalSlides()") == N, f"{tag} 載入完成，{N} 張投影片")
            sc = ev("window.__deck.getScale()")
            log(sc and 0.3 < sc < 2.5, f"{tag} 簡報縮放比例 {sc:.3f}（版面 1600×900，16:9）")
            nst = ev("document.querySelectorAll('.reveal .slides section section').length")
            log(nst == 0 and ev("[...document.querySelectorAll('.reveal .slides > section')].map(s=>s.id).join()") == ",".join(SLIDES), f"{tag} 13 張投影片同一層、依序排列（無子章節 {nst}）")
            key("ArrowRight"); i = json.loads(idx())
            log(i["h"] == 1 and i["v"] == 0, f"{tag} 真實按鍵 → 下一張 {i}")
            key("ArrowDown"); i = json.loads(idx())
            log(i["h"] == 2 and i["v"] == 0, f"{tag} 真實按鍵 ↓ 也是下一張 {i}")
            key("ArrowUp"); key("ArrowLeft"); i = json.loads(idx())
            log(i["h"] == 0 and i["v"] == 0, f"{tag} 真實按鍵 ↑ ← 回到上一張 {i}")
            nfr = ev("document.querySelectorAll('.reveal .fragment').length")
            key(" "); i = json.loads(idx())
            log(nfr == 0 and (i["h"], i["v"]) == (1, 0), f"{tag} 無 fragment（{nfr} 個）：空白鍵直接前往下一張 {i}，不需逐步按出結論")
            seen = []
            nav("about:blank"); nav(base + "presentation/")
            for _ in range(N - 1):
                seen.append(ev("window.__deck.getCurrentSlide().id")); key("ArrowRight")
            seen.append(ev("window.__deck.getCurrentSlide().id")); key("ArrowRight")
            log(seen == SLIDES and ev("window.__deck.getCurrentSlide().id") == "d1", f"{tag} 只按 → 從第 1 張連續走到第 {N} 張：{'→'.join(seen)}")
            key("Escape")
            log(ev("window.__deck.isOverview()"), f"{tag} Esc 開啟章節總覽")
            c.pump(0.6)
            n_svg = ev("document.querySelectorAll('.reveal .slides [data-chart] svg').length")
            log(n_svg >= 2, f"{tag} 總覽模式下圖表已繪製（{n_svg} 張）")
            vis = ev("[...document.querySelectorAll('.reveal .slides section:not(.stack)')].filter(s=>getComputedStyle(s).display!=='none'&&s.querySelector('.sl')&&s.querySelector('.sl').offsetHeight>0).length")
            log(vis == N, f"{tag} 總覽縮圖：{N} 張投影片內容全部可見（實際 {vis}）")
            if a.shots:
                Path(a.shots).mkdir(parents=True, exist_ok=True)
                (Path(a.shots) / f"present_overview_{vw}x{vh}.png").write_bytes(base64.b64decode(c.call("Page.captureScreenshot", {"format": "png"})["data"]))
            key("Escape")
            log(not ev("window.__deck.isOverview()"), f"{tag} 再按 Esc 關閉總覽")
            x, y, *_ = rect("#btn-overview"); click(x, y)
            ov = ev("window.__deck.isOverview()"); click(x, y)
            log(ov and not ev("window.__deck.isOverview()"), f"{tag} 滑鼠點工具列「總覽」開啟與關閉")
            # 全螢幕：無頭 Chrome 一律拒絕 Fullscreen API（Permissions check failed），因此無頭模式檢查
            # 「真實按鍵／滑鼠在使用者操作中對 <html> 發出全螢幕請求、且沒有未處理錯誤」；--headed 時實際進入並退出全螢幕
            ev("window.__fs=[];if(!window.__fsSpy){const o=Element.prototype.requestFullscreen;Element.prototype.requestFullscreen=function(){window.__fs.push([this.tagName,navigator.userActivation.isActive]);return o.apply(this,arguments)};window.__fsSpy=1}")
            if a.headed:  # 裝置尺寸模擬會讓瀏覽器拒絕全螢幕：實測時暫時關閉模擬、把分頁帶到前景
                c.call("Emulation.clearDeviceMetricsOverride"); c.call("Page.bringToFront"); c.pump(0.8)
            key("f"); c.pump(1.0 if a.headed else 0)
            fs = ev("!!document.fullscreenElement")
            calls = ev("JSON.stringify(window.__fs)")
            if fs:
                ev("document.exitFullscreen().then(()=>1)"); c.pump(0.8)
            if a.headed:
                log(fs and not ev("!!document.fullscreenElement"), f"{tag} F 實際進入全螢幕並退出（有畫面的瀏覽器）")
            else:
                log(json.loads(calls) == [["HTML", True]], f"{tag} F 鍵在使用者操作中對 <html> 發出全螢幕請求 {calls}（無頭模式不支援實際全螢幕）")
            ev("window.__fs=[]")
            x, y, *_ = rect("#btn-full"); click(x, y); c.pump(1.0 if a.headed else 0)
            fs2 = ev("!!document.fullscreenElement"); calls = ev("JSON.stringify(window.__fs)")
            ev("document.fullscreenElement?document.exitFullscreen().then(()=>1):1"); c.pump(0.8)
            if a.headed:
                c.call("Emulation.setDeviceMetricsOverride", dict(width=vw, height=vh, deviceScaleFactor=1, mobile=False)); c.pump(0.5)
            if a.headed:
                log(fs2 and not ev("!!document.fullscreenElement"), f"{tag} 滑鼠點工具列「全螢幕」實際進入並退出")
            else:
                log(json.loads(calls) == [["HTML", True]], f"{tag} 滑鼠點工具列「全螢幕」發出全螢幕請求 {calls}")
            # 講者備註：按 S 會開新視窗（about:blank 寫入備註介面）
            before = len([t for t in json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json")) if t["type"] == "page"])
            key("s"); time.sleep(1.0)
            after = [t for t in json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json")) if t["type"] == "page"]
            log(len(after) > before, f"{tag} S 開啟講者備註視窗（分頁 {before} → {len(after)}）")
            for t in after:
                if "Notes" in t.get("title", "") or t["url"] == "about:blank":
                    if t["webSocketDebuggerUrl"] != ws:
                        urllib.request.urlopen(f"http://127.0.0.1:{port}/json/close/{t['id']}")
            # 縮放座標一致：以真實滑鼠點 C2 管制圖上一個規則 1 點，確認被選取的就是該點
            nav(base + "presentation/#/c2")
            pt = ev("""(()=>{const n=[...document.querySelectorAll('#c2-chart .pt')].filter(n=>n.getAttribute('class').includes('s-bad'))[3];
                       const r=n.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,t:n.querySelector('title').textContent.split('｜')[0]};})()""")
            click(pt["x"], pt["y"])
            got = ev("(document.querySelector('#c2-readout b')||{}).textContent||''")
            log(got == pt["t"], f"{tag} 縮放後滑鼠點選管制點座標一致：點 {pt['t']} → 讀值 {got}")
            x, y, *_ = rect("#c2-link"); click(x, y)
            for _ in range(60):
                c.pump(0.25)
                if ev("(window.__unitView||{}).id||''"):
                    break
            log(ev("window.__unitView.id") == got, f"{tag} 滑鼠點「開啟完整產品履歷」→ 產品履歷 {got}")
            x, y, *_ = rect("#back"); click(x, y)
            for _ in range(60):
                c.pump(0.25)
                if ev("document.documentElement.dataset.ready||''") == "1" and ev("!!window.__deck"):
                    break
            log(ev("location.hash") == "#/c2" and ev("window.__deck.getCurrentSlide().id") == "c2", f"{tag} 返回後回到原投影片 {ev('location.hash')}")
            # ---- W2-2-R2 必要操作流程（全部以真實鍵盤／滑鼠）
            def wait_js(js, n=80):
                for _ in range(n):
                    c.pump(0.25)
                    if ev(js):
                        return True
                return False

            nav(base + "presentation/")
            for _ in range(SLIDES.index("c3")):
                key("ArrowRight")
            wait_js("!!document.querySelector('#c3-link')")
            log(ev("location.hash") == "#/c3" and ev("document.querySelector('#c3-chart').dataset.unit") == "U260709-008", f"{tag} 流程一：A1 以方向鍵走到 C3，代表產品 U260709-008")
            # 與時機無關的檢查：C3 在 slidechanged 時繪製，連結的返回位置必須固定是 #/c3（不可記成上一張）
            fr3 = ev("new URL(document.querySelector('#c3-link').href).searchParams.get('from')")
            log(fr3 == "presentation/#/c3", f"{tag} 流程一：C3「開啟完整產品履歷」的返回位置＝{fr3}")
            x, y, *_ = rect("#c3-link"); click(x, y); wait_js("(window.__unitView||{}).id")
            uid = ev("(window.__unitView||{}).id")
            x, y, *_ = rect("#back"); click(x, y); wait_js("window.__deck&&document.documentElement.dataset.ready==='1'")
            log(uid == "U260709-008" and ev("location.hash") == "#/c3", f"{tag} 流程一：C3 → 產品履歷 {uid} → 返回 {ev('location.hash')}")
            for name, sid, sel in [("流程二：E02 投影片", "e02", "#e02-link"), ("流程三：D1", "d1", "#d1-links a[href*='/e02/']")]:
                nav("about:blank"); nav(base + f"presentation/#/{sid}")
                x, y, *_ = rect(sel); click(x, y); wait_js("document.querySelector('#page-back')&&document.documentElement.dataset.ready==='1'")
                at = ev("location.pathname"); lab = ev("document.querySelector('#page-back').textContent")
                if sid == "e02":  # 同一頁順便驗證工程模式深淺色切換（真實滑鼠），且不影響簡報的深色主題
                    th = [ev("document.documentElement.dataset.theme||'auto'")]; bg = []
                    for _ in range(3):
                        x, y, *_ = rect(".theme-btn"); click(x, y)
                        th.append(ev("document.documentElement.dataset.theme||'auto'")); bg.append(ev("getComputedStyle(document.body).backgroundColor"))
                        if a.shots and th[-1] in ("dark", "light"):
                            (Path(a.shots) / f"e02_page_{th[-1]}_{vw}x{vh}.png").write_bytes(base64.b64decode(c.call("Page.captureScreenshot", {"format": "png"})["data"]))
                    x, y, *_ = rect(".theme-btn")
                    while ev("document.documentElement.dataset.theme||'auto'") != "light":
                        click(x, y)
                    log(set(th) == {"auto", "dark", "light"} and bg[th[1:].index("dark")] != bg[th[1:].index("light")], f"{tag} 工程模式主題切換 {'→'.join(th)}，背景色確實改變")
                elif a.shots:
                    (Path(a.shots) / f"e02_page_return_bar_{vw}x{vh}.png").write_bytes(base64.b64decode(c.call("Page.captureScreenshot", {"format": "png"})["data"]))
                x, y, *_ = rect("#page-back"); click(x, y); wait_js("window.__deck&&document.documentElement.dataset.ready==='1'")
                log(at.endswith("/e02/") and ev("location.hash") == f"#/{sid}" and ev("window.__deck.getCurrentSlide().id") == sid and ev("document.documentElement.dataset.theme") == "dark",
                    f"{tag} {name} → E02 深入分析 → 「{lab}」→ {ev('location.hash')}（簡報維持深色）")
            nav("about:blank"); nav(base + "presentation/")
            x, y, *_ = rect(".controls .navigate-right"); click(x, y); r1 = json.loads(idx())
            x, y, *_ = rect(".controls .navigate-left"); click(x, y); r2 = json.loads(idx())
            log((r1["h"], r1["v"], r2["h"], r2["v"]) == (1, 0, 0, 0), f"{tag} 縮小後的方向按鈕仍可用滑鼠操作 {r1} → {r2}")
            # W2-2-R3 新增投影片的深入連結：真實滑鼠點選 → 工程分析頁 → 頁首「← 返回」→ 原投影片
            for sid, sel, path in [("c4", "#c4-link", "/e01/"), ("phys", "#phys-link", "/physics/"), ("valid", "#valid-link", "/data/")]:
                nav("about:blank"); nav(base + f"presentation/#/{sid}")
                x, y, *_ = rect(sel); click(x, y); wait_js("document.querySelector('#page-back')&&document.documentElement.dataset.ready==='1'")
                at = ev("location.pathname")
                x, y, *_ = rect("#page-back"); click(x, y); wait_js("window.__deck&&document.documentElement.dataset.ready==='1'")
                log(at.endswith(path) and ev("location.hash") == f"#/{sid}" and ev("window.__deck.getCurrentSlide().id") == sid, f"{tag} {sid} → {at} → 返回 {ev('location.hash')}")
            # 每張投影片：方向按鈕不得與內容重疊；圖表標籤不得壓到資料點或互相重疊
            hit, lab_bad = [], []
            for s in SLIDES:
                ev(f"location.hash='#/{s}'"); c.pump(1.0)
                if s == "c3":
                    wait_js("!!document.querySelector('#c3-link')")
                h = ev("""(()=>{const sl=window.__deck.getCurrentSlide().querySelector('.sl');const C=[...document.querySelectorAll('.reveal .controls button')].map(b=>b.getBoundingClientRect()).filter(r=>r.width);
                  const out=[];for(const el of sl.querySelectorAll('*')){if(el.tagName==='g'||el.tagName==='svg')continue;const own=[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim());const cs=getComputedStyle(el);
                    if(!own&&!(cs.borderTopWidth!=='0px'||cs.backgroundColor!=='rgba(0, 0, 0, 0)'))continue;const b=el.getBoundingClientRect();if(!b.width)continue;
                    if(C.some(k=>b.left<k.right-1&&b.right>k.left+1&&b.top<k.bottom-1&&b.bottom>k.top+1))out.push(el.tagName+'.'+(el.id||el.getAttribute('class')||''));}return [C.length,out.slice(0,3)];})()""")
                if h[1] or not h[0]:
                    hit.append(f"{s}: {h}")
                lb = ev("""(()=>{const sl=window.__deck.getCurrentSlide();const T=[...sl.querySelectorAll('[data-chart] svg text')].filter(t=>/^(UCL|CL|LCL) |^LP-0|^監控期|^工作日|^ADH-B \\d|^AL-03 \\d|^平均|^\\+\\d/.test(t.textContent));
                  const P=[...sl.querySelectorAll('[data-chart] .pt')].map(p=>p.getBoundingClientRect());const X=(a,b)=>a.left<b.right-1&&a.right>b.left+1&&a.top<b.bottom-1&&a.bottom>b.top+1;const out=[];
                  const R=T.map(t=>{const r=t.getBoundingClientRect(),k=r.height*.22;return {left:r.left,right:r.right,top:r.top+k,bottom:r.bottom-k,t:t.textContent}});
                  R.forEach((r,i)=>{if(P.some(p=>X(r,p)))out.push(r.t+' 壓到資料點');R.slice(i+1).forEach(q=>{if(X(r,q))out.push(r.t+' × '+q.t)})});return [T.length,out.slice(0,4)];})()""")
                # 物理投影片固定有 2 個「+x dB」標籤（0.5 與 1.0 μm），少於 2 表示標籤沒有畫出來
                if lb[1] or (s in ("b2", "c2", "c3", "e02") and lb[0] < 3) or (s == "phys" and lb[0] < 2):
                    lab_bad.append(f"{s}: {lb}")
            log(not hit, f"{tag} 方向按鈕不與任何投影片內容重疊" + ("：" + "；".join(hit) if hit else ""))
            log(not lab_bad, f"{tag} 圖表標籤（B2、C2、C3、E02、物理）不壓到資料點、不互相重疊" + ("：" + "；".join(lab_bad) if lab_bad else ""))
            # 每張投影片：內容不得超出 1600×900 版面、不得有文字被截斷；--shots 時另存截圖
            over = []
            for s in SLIDES:
                ev(f"location.hash='#/{s}'"); c.pump(1.2)
                r = ev("""(()=>{const sl=document.querySelector('.reveal .slides section.present .sl')||document.querySelector('.reveal .slides section.present');
                  const box=sl.getBoundingClientRect();const bad=[];
                  for(const el of sl.querySelectorAll('*')){const b=el.getBoundingClientRect();if(!b.width||el.closest('svg'))continue;
                    if(b.bottom>box.bottom+2||b.right>box.right+2)bad.push(el.tagName+'.'+el.className+' '+Math.round(b.bottom-box.bottom));
                    if((el.matches('li,dd,p,div'))&&el.scrollHeight>el.clientHeight+2&&getComputedStyle(el).overflow!=='visible')bad.push('clip '+el.tagName+'.'+el.className);}
                  return bad.slice(0,3);})()""")
                if r:
                    over.append(f"{s}: {r}")
                if a.shots:
                    out = Path(a.shots)
                    out.mkdir(parents=True, exist_ok=True)
                    img = c.call("Page.captureScreenshot", {"format": "png"})
                    (out / f"present_{s}_{vw}x{vh}.png").write_bytes(base64.b64decode(img["data"]))
            log(not over, f"{tag} {N} 張投影片內容都在版面內、無截斷" + ("：" + "；".join(over) if over else ""))
            errs = [e for e in c.events if (e["method"] == "Runtime.exceptionThrown" or (e["method"] == "Log.entryAdded" and e["params"]["entry"]["level"] == "error"))
                    and "chrome-extension://" not in json.dumps(e["params"])]  # 排除本機瀏覽器擴充功能的訊息
            log(not errs, f"{tag} JavaScript 錯誤 0（實際 {len(errs)}）" + ("：" + json.dumps(errs[0]["params"], ensure_ascii=False)[:200] if errs else ""))
            reqs = [e["params"]["request"]["url"] for e in c.events if e["method"] == "Network.requestWillBeSent"]
            requests += reqs
            ext = [u for u in reqs if not u.startswith(("http://127.0.0.1", "data:", "about:", "chrome-extension:", "blob:"))]  # chrome-extension＝瀏覽器內建元件，非網站請求
            log(not ext, f"{tag} 阻擋外部網路下完整操作；請求 {len(reqs)} 筆，外部 {len(ext)} 筆")
        vend = sorted({u.split("/assets/vendor/")[1].split("?")[0] for u in requests if "/assets/vendor/" in u})  # ?v= 為資產版本戳記
        log(set(vend) >= {"reveal/reveal.mjs", "reveal/reveal.css", "reveal/plugin/notes.mjs"}, "Reveal.js 資源全部由本機 assets/vendor/ 載入：" + "、".join(vend))
    finally:
        proc.terminate()
    ok = sum(r[0] for r in results)
    print(f"\n結果：{ok}/{len(results)} 通過")
    sys.exit(0 if ok == len(results) else 1)


if __name__ == "__main__":
    main()
