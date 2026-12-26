# 互動測試執行器：以 Chrome（優先）／Edge DevTools Protocol（CDP）實時開啟 tools/qa/interaction_test.html 並讀回結果；只用 Python 標準函式庫。
# 用法：先執行 serve.bat，再執行 python tools/qa/run_interaction_test.py [網址]
import base64, json, os, socket, struct, subprocess, sys, tempfile, time, urllib.request
from urllib.parse import urlparse

from pathlib import Path
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from cdp_console_check import BROWSERS  # noqa: E402  W2-1：與其他測試工具相同的瀏覽器優先順序（Chrome 優先）
EDGE = next(b for b in BROWSERS if Path(b).exists())
PORT = 9333
url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000/tools/qa/interaction_test.html"
prof = tempfile.mkdtemp(prefix="cdp_")
p = subprocess.Popen([EDGE, "--headless=new", "--disable-gpu", f"--remote-debugging-port={PORT}", f"--user-data-dir={prof}",
                      "--window-size=1400,1000", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for _ in range(50):
        try:
            tabs = json.load(urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json"))
            page = [t for t in tabs if t["type"] == "page"][0]
            break
        except Exception:
            time.sleep(0.2)
    u = urlparse(page["webSocketDebuggerUrl"])
    s = socket.create_connection((u.hostname, u.port))
    key = base64.b64encode(os.urandom(16)).decode()
    s.sendall(f"GET {u.path} HTTP/1.1\r\nHost: {u.hostname}:{u.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
    buf = b""
    while b"\r\n\r\n" not in buf:
        buf += s.recv(4096)
    rest = buf.split(b"\r\n\r\n", 1)[1]

    def send(obj):
        data = json.dumps(obj).encode()
        hdr = bytearray([0x81])
        n = len(data)
        if n < 126: hdr.append(0x80 | n)
        elif n < 65536: hdr += bytes([0x80 | 126]) + struct.pack(">H", n)
        else: hdr += bytes([0x80 | 127]) + struct.pack(">Q", n)
        mask = os.urandom(4)
        s.sendall(bytes(hdr) + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def recv_exact(n):
        nonlocal_rest = recv_exact.rest
        while len(nonlocal_rest) < n:
            nonlocal_rest += s.recv(65536)
        out, recv_exact.rest = nonlocal_rest[:n], nonlocal_rest[n:]
        return out
    recv_exact.rest = rest

    def recv():
        msg = b""
        while True:
            h = recv_exact(2)
            fin, ln = h[0] & 0x80, h[1] & 0x7F
            if ln == 126: ln = struct.unpack(">H", recv_exact(2))[0]
            elif ln == 127: ln = struct.unpack(">Q", recv_exact(8))[0]
            msg += recv_exact(ln)
            if fin: return json.loads(msg)

    mid = [0]
    def call(method, params=None):
        mid[0] += 1
        send({"id": mid[0], "method": method, "params": params or {}})
        while True:
            r = recv()
            if r.get("id") == mid[0]:
                return r
    call("Page.navigate", {"url": url})
    t0 = time.time()
    while time.time() - t0 < 300:
        r = call("Runtime.evaluate", {"expression": "document.title", "returnByValue": True})
        if str(r["result"]["result"].get("value", "")).startswith("DONE"):
            break
        time.sleep(1)
    r = call("Runtime.evaluate", {"expression": "document.title + '\\n' + document.getElementById('out').textContent", "returnByValue": True})
    print(r["result"]["result"]["value"])
finally:
    p.terminate()
