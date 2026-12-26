# -*- coding: utf-8 -*-
"""
明細層獨立驗證（W2-1／W2-2）
============================
與匯出程式互相獨立：以 openpyxl 直接讀 Excel V2 儲存格原值（唯讀，不經 pandas），對照公開 JSON：
  1. 5 張明細表逐欄逐筆比對（JSON 值 ↔ Excel 儲存格）
  2. 代表性產品（規則與網站 trace.js scenarios() 相同，由實際資料篩出）的預期履歷：
     過站數、經過站點、量測數、四迴路各階段 IL、ΔIL_cure、重測次數（未進 S07＝不適用）、固化批次、SPC 點、事件關聯、隔離複判
     → audit/W2_REPRESENTATIVE_EXPECTED.json，供瀏覽器測試與產品履歷頁的 window.__unitView 逐欄比對
  3. Excel 開始／結束的 MD5 與 SHA-256 必須相同

用法：python tools/verify_detail_export.py [--source-dir ..\\FAU_Photonics_Portfolio]
"""
import argparse
import hashlib
import json
import re
import sys
from collections import defaultdict
from datetime import date, datetime
from pathlib import Path

import openpyxl

SITE = Path(__file__).resolve().parents[1]
DATA = SITE / "assets" / "data"
XLSX = "FAU_Photonics_PilotLine_2026_v2.xlsx"
TABLES = {"fact_route": "08", "fact_optical": "09", "fact_loop": "23", "cure_batches": "24", "materials": "06"}


def hashes(p):
    b = p.read_bytes()
    return hashlib.md5(b).hexdigest(), hashlib.sha256(b).hexdigest()


def code(h):
    m = re.search(r"\(([^)]+)\)\s*$", str(h))
    return m.group(1) if m else str(h)


def sheet_rows(wb, prefix):
    ws = next(wb[n] for n in wb.sheetnames if n.startswith(prefix))
    it = ws.iter_rows(values_only=True)
    hdr = [code(h) for h in next(it)]
    return [dict(zip(hdr, r)) for r in it if any(v is not None for v in r)]


def norm(v, t):
    if v is None or v == "":
        return None
    if isinstance(v, datetime):
        return v.strftime("%Y-%m-%d") if t == "date" else v.strftime("%Y-%m-%dT%H:%M:%S")
    if isinstance(v, date):
        return v.strftime("%Y-%m-%d")
    if t == "int":
        return int(v)
    if t == "number":
        return float(v)
    return v if isinstance(v, str) else v


def table(name):
    d = json.loads((DATA / f"{name}.json").read_text(encoding="utf-8"))
    cols = [c["code"] for c in d["columns"]]
    return d, [dict(zip(cols, r)) for r in d["rows"]]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source-dir", default=str(SITE.parent / "FAU_Photonics_Portfolio"))
    a = ap.parse_args()
    xp = Path(a.source_dir) / XLSX
    h0 = hashes(xp)
    wb = openpyxl.load_workbook(xp, read_only=True, data_only=True)
    X = {p: sheet_rows(wb, p) for p in ["06", "07", "08", "09", "10", "11", "19", "23", "24"]}
    wb.close()
    out = {"source": {"workbook": XLSX, "md5": h0[0], "sha256": h0[1]}, "cell_compare": [], "representatives": []}

    # ---- 1. 逐欄逐筆
    total_fail = 0
    for name, sh in TABLES.items():
        doc, rows = table(name)
        pk = doc["primary_key"][0]
        types = {c["code"]: c["type"] for c in doc["columns"]}
        src = {r[pk]: r for r in X[sh]}
        bad, cells = 0, 0
        for r in rows:
            s = src.get(r[pk])
            if s is None:
                bad += len(r)
                continue
            for c, v in r.items():
                cells += 1
                e = norm(s.get(c), types[c])
                if isinstance(e, float) or isinstance(v, float):
                    ok = (e is None and v is None) or (e is not None and v is not None and abs(float(e) - float(v)) <= 1e-12)
                else:
                    ok = e == v
                bad += not ok
        rec = dict(table=name, sheet=sh, json_rows=len(rows), excel_rows=len(X[sh]), columns=len(doc["columns"]), cells=cells, mismatches=bad,
                   ok=bad == 0 and len(rows) == len(X[sh]))
        total_fail += not rec["ok"]
        out["cell_compare"].append(rec)
        print(f"[{'PASS' if rec['ok'] else 'FAIL'}] {name}: {len(rows)} 列 × {len(doc['columns'])} 欄＝{cells:,} 格，不一致 {bad}（Excel {sh} 列數 {len(X[sh])}）")

    # ---- 2. 代表性產品（規則同 assets/js/trace.js scenarios()）
    U = {r["Unit_ID"]: r for r in X["07"]}
    Q = {r["Unit_ID"]: r for r in X["11"]}
    route, opt, loop = defaultdict(list), defaultdict(list), defaultdict(list)
    for r in X["08"]:
        route[r["Unit_ID"]].append(r)
    for r in X["09"]:
        opt[r["Unit_ID"]].append(r)
    for r in X["23"]:
        loop[r["Unit_ID"]].append(r)
    s04 = {u for u, rs in route.items() if any(r["Station_ID"] == "S04" for r in rs)}
    rea = {u for u, rs in route.items() if any(r["Operation_Code"] == "REALIGN" for r in rs)}
    ids = sorted(U)
    f = lambda u, k: (Q[u] if k in Q[u] else U[u])[k]
    first = lambda cond: next((u for u in ids if cond(u)), None)
    sig = sorted((p for p in X["19"] if code(p["Chart_ID"]) == "SPC-AL03-ALIGN" and p["SPC_Phase_Code"] == "MONITOR" and p["Rule1_Flag"] == 1), key=lambda p: p["Point_Time"])[0]
    rules = [
        ("normal", "正常合格", first(lambda u: f(u, "Store_Flag") == 1 and f(u, "First_Pass_Flag") == 1 and u not in rea and f(u, "Retest_Flag") == 0 and f(u, "E01_Scope_Flag") == 0 and f(u, "Adhesive_Type") == "ADH-A")),
        ("realign", "重新對準", first(lambda u: u in rea)),
        ("retest", "確認重測", first(lambda u: f(u, "Retest_Flag") == 1 and f(u, "Retest_Result_Code") == "PASS_ARTIFACT") or first(lambda u: f(u, "Retest_Flag") == 1)),
        ("reject", "前段判退", first(lambda u: u not in s04)),
        ("e01hold", "E01 實際隔離", first(lambda u: f(u, "E01_Scope_Flag") == 1 and f(u, "Hold_Flag") == 1 and f(u, "Hold_Type_Code") == "WIP_HOLD")),
        ("e01scrap", "E01 範圍・隔離前已報廢", first(lambda u: f(u, "Hold_Type_Code") == "SCOPE_SCRAPPED")),
        ("e02", "E02 試驗材料", first(lambda u: f(u, "Adhesive_Type") == "ADH-B")),
        ("scrap", "最終不合格報廢", first(lambda u: f(u, "Entered_S07_Flag") == 1 and f(u, "Final_Disposition_Code") == "SCRAP" and f(u, "E01_Scope_Flag") == 0 and u not in rea)),
        ("spc", "AL-03 首個規則 1 訊號", sig["Unit_ID"]),
        ("e01stock", "E01 庫存隔離後解除", first(lambda u: f(u, "Hold_Type_Code") == "STOCK_HOLD")),
    ]
    batches = {r["Cure_Batch_ID"]: r for r in X["24"]}
    events = X["10"]
    spc = defaultdict(list)
    for p in X["19"]:
        spc[p["Unit_ID"]].append(p)
    iso = lambda v: v.strftime("%Y-%m-%dT%H:%M:%S") if isinstance(v, datetime) else (v if isinstance(v, str) and re.match(r"\d{4}-", v) else None)
    for key, label, uid in rules:
        rs = sorted(route[uid], key=lambda r: (r["Start_Time"], r["Route_Seq"]))
        os_ = opt[uid]
        pick = lambda st, tt, lp: next((o["IL_dB"] for o in os_ if o["Stage_Code"] == st and o["Test_Type_Code"] == tt and o["Loop_ID"] == lp), None)
        lv = []
        for lp in ["LP-01", "LP-02", "LP-03", "LP-04"]:
            L = next((x for x in loop[uid] if x["Loop_ID"] == lp), None)
            lv.append(dict(loop=lp, alignFirst=pick("ALIGN", "FIRST", lp), realign=pick("ALIGN", "REALIGN", lp), alignLast=L["IL_Align_Final_dB"] if L else None,
                           postCure=L["IL_PostCure_dB"] if L else None, dIL=L["Delta_IL_Cure_dB"] if L else None, finalFirst=pick("FINAL", "FIRST", lp), retest=pick("FINAL", "RETEST", lp)))
        u, q = U[uid], Q[uid]
        lots = {u["PIC_Lot_ID"], u["FAU_Lot_ID"], u["ADH_Lot_ID"]} - {None}
        rel = []
        for e in events:
            if e["Event_Group"] == "E01" and u["E01_Scope_Flag"] == 1:
                rel.append(f"{e['Event_ID']}:scope")
            elif e.get("Affected_Material_ID") and e["Affected_Material_ID"] in lots:
                rel.append(f"{e['Event_ID']}:material")
            elif e.get("Affected_Equipment_ID") and e["Affected_Equipment_ID"] not in (None, "—"):
                t0, t1 = iso(e["Occurred_Time"]), iso(e["Event_Close_Time"]) or iso(e["Occurred_Time"])
                if any(r["Equipment_ID"] == e["Affected_Equipment_ID"] and iso(r["Start_Time"]) <= t1 and iso(r["End_Time"]) >= t0 for r in rs):
                    rel.append(f"{e['Event_ID']}:overlap")
        ev_order = sorted(events, key=lambda e: (iso(e["Detected_Time"]), e["Event_ID"]))
        rel = [r for e in ev_order for r in rel if r.startswith(e["Event_ID"] + ":")]
        out["representatives"].append(dict(
            key=key, label=label, id=uid, ops=len(rs), meas=len(os_), loops=len(loop[uid]),
            stationsEntered=sorted({r["Station_ID"] for r in rs}), skipped=[s for s in ["S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08"] if s not in {r["Station_ID"] for r in rs}],
            retestCount=(q["Retest_Count"] if q["Entered_S07_Flag"] == 1 else None), batch=u["Cure_Batch_ID"],
            batchUnits=(batches[u["Cure_Batch_ID"]]["Batch_Units"] if u["Cure_Batch_ID"] else None), loopView=lv,
            spc=[dict(chart=code(p["Chart_ID"]), value=p["Value_dB"], signal=p["Signal_Flag"]) for p in sorted(spc[uid], key=lambda p: code(p["Chart_ID"]))],
            events=rel, holdReview=q.get("Hold_Review_ZH"), cycleHr=u["Cycle_Time_hr"],
            disposition=u["Final_Disposition_Code"], entered_s07=q["Entered_S07_Flag"], realign=int(uid in rea), retest=q["Retest_Flag"],
            e01_scope=u["E01_Scope_Flag"], hold_type=q["Hold_Type_Code"], adhesive=u["Adhesive_Type"]))
        print(f"  代表產品 {key:<9s} {label:<14s} {uid}：過站 {len(rs)}、量測 {len(os_)}、迴路 {len(loop[uid])}、SPC 點 {len(spc[uid])}、事件 {len(rel)}")

    h1 = hashes(xp)
    out["source"]["unchanged"] = h0 == h1
    out["result"] = "PASS" if total_fail == 0 and h0 == h1 else "FAIL"
    (SITE / "audit").mkdir(exist_ok=True)
    (SITE / "audit" / "W2_REPRESENTATIVE_EXPECTED.json").write_text(json.dumps(out, ensure_ascii=False, indent=1, default=str), encoding="utf-8")
    print(f"Excel 雜湊前後一致：{h0 == h1}（MD5 {h1[0]}）")
    print("結果：" + out["result"])
    sys.exit(0 if out["result"] == "PASS" else 1)


if __name__ == "__main__":
    main()
