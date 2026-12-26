# -*- coding: utf-8 -*-
"""
發布候選版測試伺服器（只用於本機驗收，不隨發布）
================================================
* 只提供 --root 指定的發布候選資料夾內容。
* 測試頁以虛擬路徑 /__qa__/ 提供（實體檔案在 tools/qa/，不複製進發布候選），讓互動測試維持同源。
* 記錄每一個請求到 --log；可用來證明網站執行時沒有讀取發布候選以外的任何檔案。

用法：python tools/qa/serve_candidate_for_test.py --root <發布候選資料夾> --port 8770 --log <請求紀錄檔>
"""
import argparse
import functools
import http.server
import os
import posixpath
import time
from pathlib import Path
from urllib.parse import unquote, urlsplit

QA_DIR = Path(__file__).resolve().parent
# W2-2：代表產品預期值（由 tools/verify_detail_export.py 從 Excel 獨立產生；本機測試專用，不在發布候選內）
QA_EXTRA = {"expected.json": QA_DIR.parents[1] / "audit" / "W2_REPRESENTATIVE_EXPECTED.json",
            "evidence.json": QA_DIR.parents[1] / "audit" / "W2_2_R2_EVIDENCE_EXPECTED.json"}  # tools/verify_story_evidence.py 從 Excel 獨立計算


class Handler(http.server.SimpleHTTPRequestHandler):
    log_path = None

    def translate_path(self, path):
        p = posixpath.normpath(unquote(urlsplit(path).path))
        if p.startswith("/__qa__/"):
            name = p[len("/__qa__/"):]
            if name in QA_EXTRA:
                return str(QA_EXTRA[name])
            if "/" in name or name not in {"interaction_test.html"}:
                return str(QA_DIR / "__not_allowed__")
            return str(QA_DIR / name)
        return super().translate_path(path)

    def log_message(self, fmt, *args):
        if self.log_path:
            with open(self.log_path, "a", encoding="utf-8") as f:
                f.write("%s %s\n" % (time.strftime("%H:%M:%S"), fmt % args))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", required=True)
    ap.add_argument("--port", type=int, default=8770)
    ap.add_argument("--log", default=None)
    a = ap.parse_args()
    Handler.log_path = a.log
    if a.log and os.path.exists(a.log):
        os.remove(a.log)
    h = functools.partial(Handler, directory=str(Path(a.root).resolve()))
    print(f"serving {Path(a.root).resolve().name} on http://127.0.0.1:{a.port}/ （測試頁：/__qa__/interaction_test.html）", flush=True)
    http.server.ThreadingHTTPServer.request_queue_size = 128  # 預設 5：多個瀏覽器平行測試時連線會被延遲，造成假性逾時
    http.server.ThreadingHTTPServer(("127.0.0.1", a.port), h).serve_forever()


if __name__ == "__main__":
    main()
