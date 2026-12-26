# -*- coding: utf-8 -*-
"""
匯出網站端驗收結果（實際在瀏覽器中執行 data/ 頁的驗收，讀回每一項結果）
供工程資料夾 docs/build_cross_platform_matrix.py 產生跨平台驗收矩陣使用。

用法：python tools/qa/export_web_acceptance.py --base http://127.0.0.1:8770/ --out audit/WEB_ACCEPTANCE_RESULTS.json
"""
import argparse
import json
import subprocess
import sys
import tempfile
import time
import urllib.request
from datetime import datetime
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from cdp_console_check import BROWSERS, CDP  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--label", default="")
    a = ap.parse_args()
    base = a.base if a.base.endswith("/") else a.base + "/"
    browser = next(b for b in BROWSERS if Path(b).exists())
    port = 9342
    proc = subprocess.Popen([browser, "--headless=new", "--disable-gpu", f"--remote-debugging-port={port}",
                             f"--user-data-dir={tempfile.mkdtemp(prefix='fau_acc_')}", "about:blank"],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                ws = [t for t in json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json")) if t["type"] == "page"][0]["webSocketDebuggerUrl"]
                break
            except Exception:  # noqa: BLE001
                time.sleep(0.2)
        c = CDP(ws)
        c.call("Page.enable")
        c.call("Page.navigate", {"url": base + "data/?autorun"})
        res = None
        for _ in range(120):
            time.sleep(0.5)
            v = c.call("Runtime.evaluate", {"expression": "JSON.stringify(window.__acceptanceResults || null)", "returnByValue": True})["result"].get("value")
            if v and v != "null":
                res = json.loads(v)
                break
        if res is None:
            sys.exit("未取得瀏覽器驗收結果")
        out = {"generated_at": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"), "label": a.label, "page": "data/?autorun",
               "passed": sum(r["ok"] for r in res), "total": len(res), "results": res}
        Path(a.out).write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"網站端驗收 {out['passed']}/{out['total']} → {a.out}")
    finally:
        proc.terminate()


if __name__ == "__main__":
    main()
