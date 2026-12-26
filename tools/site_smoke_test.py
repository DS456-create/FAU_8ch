# -*- coding: utf-8 -*-
"""
網站冒煙測試（本機）：以無頭 Chrome（優先）／Edge 開啟每一頁（桌面 1366 px 與手機 390 px），
檢查頁面完成載入、沒有 JavaScript 錯誤、沒有資料載入失敗訊息、導覽連結都指向實際存在的頁面，
並在「資料與驗算」頁執行瀏覽器端驗收（原有 230 項＋W2 明細驗收）。可選擇輸出截圖。

W2-1 修正：Edge 159 起 `--dump-dom` 連最簡單的頁面都回傳空白，造成全部頁面誤判失敗。
現在改為 Chrome 優先，並在使用前以一個 data: 網址實際探測「能否輸出 DOM」；探測失敗的瀏覽器自動跳過，
都失敗時明確中止（不會把工具問題誤報成網站問題）。可用 --browser 指定瀏覽器路徑。

前提：先啟動本機伺服器（serve.bat，或 python -m http.server <port>）。
用法：python tools/site_smoke_test.py --base http://127.0.0.1:8000 [--shots <資料夾>]
"""
import argparse
import re
import subprocess
import sys
import tempfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlparse
from urllib.request import urlopen

PAGES = ["", "process/", "quality/", "unit/", "e01/", "e02/", "physics/", "data/", "presentation/"]
VIEWPORTS = {"desktop": (1366, 900), "mobile": (390, 844)}
BROWSERS = [r"C:\Program Files\Google\Chrome\Application\chrome.exe", r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"]
PROBE = "data:text/html,<html><body><p id=probe>fau-probe-ok</p></body></html>"


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hrefs = []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            h = dict(attrs).get("href")
            if h:
                self.hrefs.append(h)


def browser(prefer=None):
    """回傳第一個「實際能輸出 DOM」的瀏覽器；探測失敗者跳過並說明原因。"""
    cands = [prefer] if prefer else BROWSERS
    for b in cands:
        if not b or not Path(b).exists():
            continue
        out = run(b, tempfile.mkdtemp(prefix="fau_probe_"), ["--dump-dom", PROBE], timeout=60)
        if "fau-probe-ok" in out:
            print(f"使用瀏覽器：{b}")
            return b
        print(f"跳過 {b}：--dump-dom 探測沒有輸出（已知 Edge 159 起的瀏覽器行為，不是網站問題）")
    sys.exit("找不到可正常輸出 DOM 的 Chrome／Edge；請以 --browser 指定，或改用 tools/qa/cdp_console_check.py")


def run(b, profile, args, timeout=90):
    cmd = [b, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
           f"--user-data-dir={profile}", "--virtual-time-budget=20000", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", *args]
    return subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout).stdout


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8000/")
    ap.add_argument("--shots", default=None)
    ap.add_argument("--browser", default=None)
    a = ap.parse_args()
    base = a.base.rstrip("/") + "/"
    b = browser(a.browser)
    profile = tempfile.mkdtemp(prefix="fau_site_test_")
    fails = []
    for p in PAGES:
        for vp, (w, h) in VIEWPORTS.items():
            url = urljoin(base, p) + ("?autorun" if p == "data/" else "")
            dom = run(b, profile, [f"--window-size={w},{h}", "--dump-dom", url])
            ready = re.search(r'<html[^>]*data-ready="([^"]+)"', dom)
            errs = re.search(r'<html[^>]*data-js-errors="(\d+)"', dom)
            acc = re.search(r'<html[^>]*data-acceptance="([^"]+)"', dom)
            dacc = re.search(r'<html[^>]*data-detail-acceptance="([^"]+)"', dom)
            loadfail = "資料載入失敗" in dom
            ok = bool(ready and ready.group(1) == "1") and not errs and not loadfail
            extra = f"  驗收 {acc.group(1)}" if acc else ""
            if p == "data/" and (not acc or acc.group(1).split("/")[0] != acc.group(1).split("/")[1]):
                ok = False
                extra += "  ← 瀏覽器驗收未全數通過"
            if dacc:
                extra += f"  明細驗收 {dacc.group(1)}"
            if p == "data/" and (not dacc or dacc.group(1).split("/")[0] != dacc.group(1).split("/")[1]):
                ok = False
                extra += "  ← 明細驗收未全數通過"
            print(f"[{'PASS' if ok else 'FAIL'}] /{p:<9s} {vp:<7s} ready={ready.group(1) if ready else '—'} js_errors={errs.group(1) if errs else 0}{extra}")
            if not ok:
                fails.append(f"/{p} {vp}")
            if vp == "desktop":
                lp = Links(); lp.feed(dom)
                for h in lp.hrefs:
                    if "powerbi" in h.lower():  # Power BI 已停止：任何頁面都不得再連到該頁
                        fails.append(f"殘留 Power BI 連結 {h}（於 /{p}）")
                    u = urljoin(urljoin(base, p), h)
                    if urlparse(u).netloc != urlparse(base).netloc or h.startswith("#"):
                        continue
                    try:
                        with urlopen(u.split("#")[0], timeout=10) as r:
                            if r.status != 200:
                                fails.append(f"連結 {h}（於 /{p}）HTTP {r.status}")
                    except Exception as e:  # noqa: BLE001
                        fails.append(f"連結 {h}（於 /{p}）{e}")
            if a.shots:
                out = Path(a.shots) / f"{(p.strip('/') or 'home')}_{vp}.png"
                out.parent.mkdir(parents=True, exist_ok=True)
                run(b, profile, [f"--window-size={w},{h * 3}", f"--screenshot={out}", "--hide-scrollbars", url])
    print("\n結果：" + ("全部通過" if not fails else "失敗 " + "；".join(fails)))
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
