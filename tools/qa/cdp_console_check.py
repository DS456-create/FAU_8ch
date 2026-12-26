# -*- coding: utf-8 -*-
"""
主控台與版面檢查（W1.1；W2-2 改為 Chrome 優先、阻擋外部網路、四種解析度）：以 Chrome DevTools Protocol（CDP）實際開啟每一頁，
使用裝置模擬（真正的 390 px 手機視窗與 1366 px 桌面），收集：
  - JavaScript 例外（Runtime.exceptionThrown）
  - console.error / console.warn
  - 瀏覽器記錄（Log.entryAdded：error / warning，例如資源載入失敗）
  - 網路失敗或 HTTP ≥ 400 的回應
  - 超出視窗右緣的元素（排除可橫向捲動的表格與公式框）
  - 頁面是否完成載入（data-ready）、是否顯示資料載入失敗訊息
並可輸出整頁截圖。只用 Python 標準函式庫。

用法：python tools/qa/cdp_console_check.py --base http://127.0.0.1:8000/ [--shots 資料夾] [--pages "" "e01/"]
"""
import argparse
import base64
import json
import os
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

# W2-1：Chrome 優先（Edge 159 起 --dump-dom 回傳空白，見 site_smoke_test.py）；CDP 測試兩者皆可用
BROWSERS = [r"C:\Program Files\Google\Chrome\Application\chrome.exe", r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"]
PAGES = ["", "process/", "quality/", "unit/", "e01/", "e02/", "physics/", "data/", "presentation/"]
# W2-2：主要驗收解析度 1366×768、1920×1080；另檢查平板與手機
VIEWPORTS = {"desktop": dict(width=1366, height=768, deviceScaleFactor=1, mobile=False),
             "wide": dict(width=1920, height=1080, deviceScaleFactor=1, mobile=False),
             "tablet": dict(width=768, height=1024, deviceScaleFactor=2, mobile=True),
             "mobile": dict(width=390, height=844, deviceScaleFactor=2, mobile=True)}
# 阻擋所有外部網路（只允許本機）：驗證離線可用、沒有必要的外部 CDN／字型依賴
BLOCK_EXTERNAL = "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"

OVERFLOW_JS = r"""
(() => {
  if (window.__openAll) document.querySelectorAll('details').forEach((d) => (d.open = true));
  const vw = document.documentElement.clientWidth, out = [];
  // 面試展示模式是固定視窗的簡報（未顯示的投影片本來就在畫面外），改由 present_cdp_test.py 檢查
  if (document.body.classList.contains('present')) return JSON.stringify({ vw, sw: vw, ready: document.documentElement.dataset.ready || null,
    loadErr: !!document.querySelector('.notice.err'), errText: '', over: [], overCount: 0, titles: document.querySelectorAll('svg title').length });
  // 排除：可橫向捲動的容器、SVG 內部、跳到內容連結、收合中 <details> 的內容（使用者看不到）
  const skip = (el) => el.closest('.table-wrap, .formula-box, svg, .skip') || (el.closest('details:not([open])') && !el.closest('summary'));
  for (const el of document.body.querySelectorAll('*')) {
    if (skip(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width && r.right > vw + 1) out.push((el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : '')) + ' right=' + Math.round(r.right));
  }
  return JSON.stringify({ vw, sw: document.documentElement.scrollWidth, ready: document.documentElement.dataset.ready || null,
    loadErr: !!document.querySelector('.notice.err'), errText: (document.querySelector('.notice.err') || {}).textContent || '',
    over: out.slice(0, 8), overCount: out.length, titles: document.querySelectorAll('svg title').length });
})()
"""


class CDP:
    def __init__(self, ws_url):
        u = urlparse(ws_url)
        self.s = socket.create_connection((u.hostname, u.port))
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall(f"GET {u.path} HTTP/1.1\r\nHost: {u.hostname}:{u.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                       f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            buf += self.s.recv(4096)
        self.buf = buf.split(b"\r\n\r\n", 1)[1]
        self.id = 0
        self.events = []

    def _exact(self, n):
        while len(self.buf) < n:
            self.buf += self.s.recv(1 << 16)
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _recv(self):
        msg = b""
        while True:
            h = self._exact(2)
            ln = h[1] & 0x7F
            if ln == 126:
                ln = struct.unpack(">H", self._exact(2))[0]
            elif ln == 127:
                ln = struct.unpack(">Q", self._exact(8))[0]
            msg += self._exact(ln)
            if h[0] & 0x80:
                return json.loads(msg)

    def call(self, method, params=None):
        self.id += 1
        data = json.dumps({"id": self.id, "method": method, "params": params or {}}).encode()
        hdr = bytearray([0x81])
        n = len(data)
        hdr += bytes([0x80 | n]) if n < 126 else (bytes([0x80 | 126]) + struct.pack(">H", n) if n < 65536 else bytes([0x80 | 127]) + struct.pack(">Q", n))
        mask = os.urandom(4)
        self.s.sendall(bytes(hdr) + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))
        while True:
            r = self._recv()
            if r.get("id") == self.id:
                return r.get("result", {})
            if "method" in r:
                self.events.append(r)

    def pump(self, seconds):
        self.s.settimeout(0.2)
        end = time.time() + seconds
        while time.time() < end:
            try:
                r = self._recv()
                if "method" in r:
                    self.events.append(r)
            except (socket.timeout, TimeoutError):
                pass
        self.s.settimeout(None)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8000/")
    ap.add_argument("--shots", default=None)
    ap.add_argument("--pages", nargs="*", default=None)
    ap.add_argument("--viewports", nargs="*", default=None, help="只測指定解析度，例如 desktop wide")
    ap.add_argument("--port", type=int, default=9340)
    a = ap.parse_args()
    base = a.base if a.base.endswith("/") else a.base + "/"
    browser = next((b for b in BROWSERS if Path(b).exists()), None)
    if not browser:
        sys.exit("找不到 Edge 或 Chrome")
    port = a.port
    with socket.socket() as probe:  # W2-2-R2：埠已被其他瀏覽器佔用時會誤連到舊瀏覽器，結果不可信，直接中止
        if probe.connect_ex(("127.0.0.1", port)) == 0:
            sys.exit(f"除錯埠 {port} 已被其他程式使用；請用 --port 指定其他埠")
    prof = tempfile.mkdtemp(prefix="fau_cdp_")
    proc = subprocess.Popen([browser, "--headless=new", "--disable-gpu", f"--remote-debugging-port={port}", f"--user-data-dir={prof}",
                             "--no-first-run", BLOCK_EXTERNAL, "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    fails = []
    try:
        for _ in range(100):
            try:
                tabs = json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json"))
                ws = [t for t in tabs if t["type"] == "page"][0]["webSocketDebuggerUrl"]
                break
            except Exception:  # noqa: BLE001
                time.sleep(0.2)
        c = CDP(ws)
        for d in ["Runtime", "Log", "Page", "Network"]:
            c.call(f"{d}.enable")
        for p in (a.pages if a.pages is not None else PAGES):
            for vp, m in ((k, v) for k, v in VIEWPORTS.items() if a.viewports is None or k in a.viewports):
                c.call("Emulation.setDeviceMetricsOverride", m)
                c.call("Network.setCacheDisabled", {"cacheDisabled": True})
                c.events.clear()
                url = base + p
                c.call("Page.navigate", {"url": url})
                t0 = time.time()
                while time.time() - t0 < 20:
                    c.pump(0.5)
                    st = json.loads(c.call("Runtime.evaluate", {"expression": OVERFLOW_JS, "returnByValue": True})["result"]["value"])
                    if st["ready"]:
                        break
                c.pump(1.0)
                st = json.loads(c.call("Runtime.evaluate", {"expression": OVERFLOW_JS, "returnByValue": True})["result"]["value"])
                probs = []
                for e in c.events:
                    meth, pr = e["method"], e.get("params", {})
                    if "chrome-extension://" in json.dumps(pr):
                        continue  # 本機瀏覽器安裝的擴充功能（例如政策安裝的書目工具）產生的訊息，不是網站程式
                    if meth == "Runtime.exceptionThrown":
                        probs.append("JS 例外：" + pr["exceptionDetails"].get("exception", {}).get("description", pr["exceptionDetails"].get("text", ""))[:160])
                    elif meth == "Runtime.consoleAPICalled" and pr.get("type") in ("error", "warning", "assert"):
                        probs.append(f"console.{pr['type']}：" + " ".join(str(x.get("value", x.get("description", ""))) for x in pr.get("args", []))[:160])
                    elif meth == "Log.entryAdded" and pr["entry"]["level"] in ("error", "warning"):
                        probs.append(f"Log {pr['entry']['level']}：{pr['entry'].get('text', '')[:160]} {pr['entry'].get('url', '')}")
                    elif meth == "Network.loadingFailed" and not pr.get("canceled"):
                        probs.append(f"網路失敗：{pr.get('errorText')}")
                    elif meth == "Network.requestWillBeSent" and not pr["request"]["url"].startswith(("http://127.0.0.1", "data:", "about:", "chrome-extension:", "blob:")):
                        probs.append(f"外部網路請求：{pr['request']['url'][:120]}")
                    elif meth == "Network.responseReceived" and pr["response"]["status"] >= 400:
                        probs.append(f"HTTP {pr['response']['status']}：{pr['response']['url']}")
                if st["ready"] != "1":
                    probs.append(f"未完成載入（data-ready={st['ready']}）")
                if st["loadErr"]:
                    probs.append("顯示資料載入失敗：" + st["errText"][:120])
                if st["sw"] > st["vw"] + 1 or st["overCount"]:
                    probs.append(f"水平溢出：scrollWidth {st['sw']} > {st['vw']}；元素 {st['overCount']} 個 {st['over']}")
                # 展開所有 <details>（公式、資料性質說明）後再量一次：使用者展開時也不得溢出
                c.call("Runtime.evaluate", {"expression": "window.__openAll = true"})
                so = json.loads(c.call("Runtime.evaluate", {"expression": OVERFLOW_JS, "returnByValue": True})["result"]["value"])
                c.call("Runtime.evaluate", {"expression": "window.__openAll = false; document.querySelectorAll('details.formula, details.data-note').forEach(d => d.open = false)"})
                if so["sw"] > so["vw"] + 1 or so["overCount"]:
                    probs.append(f"展開說明後水平溢出：scrollWidth {so['sw']} > {so['vw']}；元素 {so['overCount']} 個 {so['over']}")
                tag = "PASS" if not probs else "FAIL"
                print(f"[{tag}] /{p:<9s} {vp:<7s} 視窗 {st['vw']}px  SVG 提示框 {st['titles']} 個" + ("" if not probs else "\n      " + "\n      ".join(probs)))
                if probs:
                    fails.append(f"/{p} {vp}")
                if a.shots:
                    lm = c.call("Page.getLayoutMetrics")
                    h = int(lm["cssContentSize"]["height"])
                    img = c.call("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": True,
                                                            "clip": {"x": 0, "y": 0, "width": m["width"], "height": min(h, 6000), "scale": 1}})
                    out = Path(a.shots) / f"{(p.strip('/') or 'home')}_{vp}.png"
                    out.parent.mkdir(parents=True, exist_ok=True)
                    out.write_bytes(base64.b64decode(img["data"]))
        print("\n結果：" + ("全部通過" if not fails else "需處理 " + "、".join(fails)))
    finally:
        proc.terminate()
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
