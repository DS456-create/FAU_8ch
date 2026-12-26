# -*- coding: utf-8 -*-
"""
本機預覽伺服器（serve.bat 呼叫；只提供靜態檔案，沒有後端）
=========================================================
與 python -m http.server 相同，但：
  * 每個回應加上 Cache-Control: no-cache：瀏覽器每次使用前都向伺服器確認（未變更時回 304，成本很低），
    不會因「推測式快取」拿舊的 JS／CSS 搭配新頁面（W2-2 使用者實際遇到的問題）。
  * 明確指定 .js／.mjs 的 MIME 類型為 text/javascript（Windows 登錄檔可能把 .js 設成 text/plain，ES 模組會載入失敗）。
只用 Python 標準函式庫。

用法：python tools/serve_local.py [--port 8000] [--root <資料夾>]
"""
import argparse
import functools
import http.server
from pathlib import Path

SITE = Path(__file__).resolve().parents[1]


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
                      ".svg": "image/svg+xml", ".html": "text/html; charset=utf-8"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):  # 只顯示錯誤，避免命令視窗被每個請求洗版
        if args and str(args[1]).startswith(("4", "5")):
            super().log_message(fmt, *args)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--root", default=str(SITE))
    a = ap.parse_args()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", a.port), functools.partial(Handler, directory=a.root))
    print(f"  Serving (no-cache): http://127.0.0.1:{a.port}/", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
