# -*- coding: utf-8 -*-
"""
簡報工程證據獨立驗證（W2-2-R2）
================================
以 openpyxl 直接讀 Excel V2 儲存格（唯讀，不經匯出程式與公開 JSON），獨立計算簡報新增的工程證據：
  1. C2：Y 偏移產品數／分母（由 09 光學量測「最後一次對準」四迴路、輸入輸出端 Y 估計平均重算旗標，不直接採用既有旗標）
  2. C1：監控期首個規則 1 訊號、7/10 良率檢討與 7/14 停機時的累積超界點數
  3. C3：代表產品 U260709-008 的 X／Y、逐迴路損耗、ΔIL_cure 與處置
  4. E02：同一母體的固化前損耗、ΔIL_cure、FPY 與分層方向；固化前＋ΔIL 是否等於固化後（統計基礎相同才可相加）
  5. B2：低於 95% 的投入日與來源分組
輸出 audit/W2_2_R2_EVIDENCE_EXPECTED.json，供瀏覽器測試與畫面數字比對。Excel 前後雜湊必須相同。

用法：python tools/verify_story_evidence.py [--source-dir ..\\FAU_Photonics_Portfolio]
"""
import argparse
import json
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from statistics import mean

import openpyxl

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from verify_detail_export import SITE, XLSX, code, hashes, sheet_rows  # noqa: E402

PINNED_MD5 = "171f652bf039c5a53308da0bb9fc194d"
REP = "U260709-008"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source-dir", default=str(SITE.parent / "FAU_Photonics_Portfolio"))
    a = ap.parse_args()
    xp = Path(a.source_dir) / XLSX
    h0 = hashes(xp)
    wb = openpyxl.load_workbook(xp, read_only=True, data_only=True)
    X = {p: sheet_rows(wb, p) for p in ["07", "08", "09", "10", "11", "19", "23"]}
    wb.close()
    U = {r["Unit_ID"]: {**r, **{k: v for k, v in q.items() if v is not None}} for r in X["07"] for q in [{}]}
    for q in X["11"]:
        U[q["Unit_ID"]].update({k: v for k, v in q.items() if v is not None})
    dates = sorted({str(u["Input_Date"])[:10] for u in U.values()})
    seq = {d: i + 1 for i, d in enumerate(dates)}
    for u in U.values():
        u["d"] = str(u["Input_Date"])[:10]; u["wd"] = seq[u["d"]]

    opt = defaultdict(list)
    for r in X["09"]:
        opt[(r["Unit_ID"], r["Stage_Code"])].append(r)
    for uid, u in U.items():
        al, pc, fi = opt[(uid, "ALIGN")], opt[(uid, "POST_CURE")], opt[(uid, "FINAL")]
        if al:
            last = max(r["Test_Seq"] for r in al)
            L = [r for r in al if r["Test_Seq"] == last]
            u["last"] = {r["Loop_ID"]: r for r in L}
            u["y"] = mean((r["Y_In_Est_um"] + r["Y_Out_Est_um"]) / 2 for r in L)
            u["x"] = mean((r["X_In_Est_um"] + r["X_Out_Est_um"]) / 2 for r in L)
            u["pre"] = mean(r["IL_dB"] for r in L)
        if pc:
            u["pc"] = {r["Loop_ID"]: r["IL_dB"] for r in pc}
            u["post"] = mean(u["pc"].values())
            u["dil"] = mean(u["pc"][k] - u["last"][k]["IL_dB"] for k in u["pc"])
        if fi:
            u["ff"] = {r["Loop_ID"]: r["IL_dB"] for r in fi if r["Test_Seq"] == 1}
            u["pass"] = all(v <= 3.8 for v in u["ff"].values())
    out, checks = {"source": {"workbook": XLSX, "md5": h0[0], "sha256": h0[1]}}, []

    def chk(name, ok, info=""):
        checks.append({"check": name, "ok": bool(ok), "info": str(info)})
        print(f"[{'PASS' if ok else 'FAIL'}] {name}：{info}")

    # 1. Y 偏移
    def ys(eq, z0, z1):
        v = [u for u in U.values() if u["Align_Equipment_ID"] == eq and z0 <= u["wd"] <= z1 and "y" in u]
        hit = [u for u in v if round(u["y"], 6) <= -0.5]
        ng = lambda w: sum(1 for u in w if "pass" in u and not u["pass"])
        return {"k": len(hit), "n": len(v), "ng_hit": ng(hit), "ng_all": ng(v)}
    out["yshift"] = {"al03_base": ys("AL-03", 1, 5), "al03_abn": ys("AL-03", 6, 10), "al03_imp": ys("AL-03", 14, 20), "al01_abn": ys("AL-01", 6, 10), "al02_abn": ys("AL-02", 6, 10)}
    auth = {"al03_base": (2, 98), "al03_abn": (28, 89), "al03_imp": (1, 139), "al01_abn": (0, 105), "al02_abn": (1, 103)}
    for k, (n, d) in auth.items():
        y = out["yshift"][k]
        chk(f"Y 偏移 {k}", (y["k"], y["n"]) == (n, d), f"由光學量測重算 {y['k']}/{y['n']}，授權書 {n}/{d}")
    y = out["yshift"]["al03_abn"]
    chk("異常期首測不合格全部落在 Y 偏移產品", y["ng_hit"] == y["ng_all"] == 9, f"{y['ng_hit']}/{y['ng_all']}")

    # 2. SPC 時序
    s = sorted((p for p in X["19"] if code(p["Chart_ID"]) == "SPC-AL03-ALIGN"), key=lambda p: p["Point_Time"])
    m1 = [p for p in s if p["SPC_Phase_Code"] == "MONITOR" and p["Rule1_Flag"] == 1]
    b1 = [p for p in s if p["SPC_Phase_Code"] == "BASELINE" and p["Rule1_Flag"] == 1]
    t1, t2 = datetime(2026, 7, 10, 9), datetime(2026, 7, 14, 15)
    out["spc"] = {"first_unit": m1[0]["Unit_ID"], "first_time": m1[0]["Point_Time"].isoformat(), "cum_0710": sum(p["Point_Time"] <= t1 for p in m1), "cum_0714": sum(p["Point_Time"] <= t2 for p in m1), "baseline_over": [p["Unit_ID"] for p in b1]}
    chk("規則 1 累積點數（7/10 09:00、7/14 15:00）", (out["spc"]["cum_0710"], out["spc"]["cum_0714"]) == (7, 26), out["spc"])
    e2 = next(e for e in X["10"] if e["Event_ID"] == "EV-E01-02")
    txt = " ".join(str(v) for v in e2.values())
    chk("7/10 紀錄只載明持續生產與檢查安排，沒有未停機原因", "持續生產" in txt and "停機" not in txt, e2.get("Action_ZH"))

    # 3. 代表產品
    r = U[REP]
    lp = sorted(r["last"])
    out["rep"] = {"id": REP, "x_mean": round(r["x"], 6), "y_mean": round(r["y"], 6),
                  "loops": {k: {"x_in": r["last"][k]["X_In_Est_um"], "y_in": r["last"][k]["Y_In_Est_um"], "x_out": r["last"][k]["X_Out_Est_um"], "y_out": r["last"][k]["Y_Out_Est_um"],
                                "align": r["last"][k]["IL_dB"], "post": r["pc"][k], "final": r["ff"][k]} for k in lp},
                  "align_mean": round(r["pre"], 6), "post_mean": round(r["post"], 6), "dil": round(r["dil"], 6), "reason": r["First_Fail_Reason_Code"], "disposition": r["Final_Disposition_Code"]}
    chk("代表產品：對準 4 迴路皆 ≤ 3.6、固化後 4 迴路皆 > 3.8、首測不合格並報廢",
        all(r["last"][k]["IL_dB"] <= 3.6 and r["pc"][k] > 3.8 for k in lp) and not r["pass"] and r["Final_Disposition_Code"] == "SCRAP" and r["y"] <= -0.5, out["rep"])

    # 4. E02
    T = [u for u in U.values() if 15 <= u["wd"] <= 17]
    E = {}
    for mat in ("ADH-A", "ADH-B"):
        g = [u for u in T if u["Adhesive_Type"] == mat]
        v = [u for u in g if "dil" in u]
        E[mat] = {"input": len(g), "n": len(v), "pre": mean(u["pre"] for u in v), "dil": mean(u["dil"] for u in v), "post": mean(u["post"] for u in v),
                  "pass": sum(u["pass"] for u in v if "pass" in u), "tested": sum("pass" in u for u in v), "n_pre_only": sum("pre" in u for u in g)}
        e = E[mat]
        chk(f"{mat} 固化前、ΔIL、固化後同一母體且可相加", e["n"] == e["n_pre_only"] and abs(e["pre"] + e["dil"] - e["post"]) < 1e-9, f"n={e['n']}；{e['pre']:.4f}+{e['dil']:.4f}={e['post']:.4f}")
    A, B = E["ADH-A"], E["ADH-B"]
    chk("E02 授權書數值", [f"{A['pre']:.3f}", f"{B['pre']:.3f}", f"{A['dil']:.3f}", f"{B['dil']:.3f}"] == ["2.805", "2.800", "0.031", "0.369"] and (A["pass"], A["tested"], B["pass"], B["tested"]) == (88, 89, 79, 89),
        f"FPY {A['pass']}/{A['tested']}、{B['pass']}/{B['tested']}")
    strat = {}
    for col in ("Align_Equipment_ID", "Cure_Oven_ID"):
        for k in sorted({u[col] for u in T if u.get(col)}):
            d = [mean(u["dil"] for u in T if u.get(col) == k and u["Adhesive_Type"] == m and "dil" in u) for m in ("ADH-A", "ADH-B")]
            strat[k] = round(d[1] - d[0], 4)
    chk("分層方向一致（每台對準設備、烘烤爐 B−A > 0）", all(v > 0 for v in strat.values()) and len(strat) == 5, strat)
    out["e02"] = {**{k: {q: round(w, 6) if isinstance(w, float) else w for q, w in v.items()} for k, v in E.items()}, "strata": strat}

    # 5. 每日低點
    low = {}
    for d in dates:
        g = [u for u in U.values() if u["d"] == d and "pass" in u]
        if sum(u["pass"] for u in g) / len(g) < 0.95:
            sub = lambda c, k: "{}/{}".format(*(lambda w: (sum(u["pass"] for u in w), len(w)))([u for u in g if u[c] == k]))
            low[d] = {"all": f"{sum(u['pass'] for u in g)}/{len(g)}", "AL-03": sub("Align_Equipment_ID", "AL-03"), "ADH-A": sub("Adhesive_Type", "ADH-A"), "ADH-B": sub("Adhesive_Type", "ADH-B")}
    out["low_days"] = low
    chk("每日 FPY < 95% 的日子", list(low) == ["2026-07-14", "2026-07-21", "2026-07-22"], low)

    h1 = hashes(xp)
    chk("Excel 開始／結束雜湊相同且為定版", h0 == h1 and h0[0] == PINNED_MD5, h1)
    out["checks"] = checks
    (SITE / "audit/W2_2_R2_EVIDENCE_EXPECTED.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    ok = sum(c["ok"] for c in checks)
    print(f"\n結果：{ok}/{len(checks)} 通過")
    sys.exit(0 if ok == len(checks) else 1)


if __name__ == "__main__":
    main()
