# -*- coding: utf-8 -*-
"""
公開資產安全審查（W1.1）
========================
檢查整個網站資料夾（含隱藏檔），輸出 JSON 結果；不修改任何檔案。

  A. 檔案盤點：每個檔案依「發布白名單」分類；不在白名單也不在本機專用清單者 → 失敗
  B. 完整性：assets/data/*.json 的 SHA-256 必須等於 manifest.json；不得有清單外的 JSON
  C. 禁止內容：16 個隱藏參數代碼、不公開的生成參數、隨機種子值、內部真值名稱、本機路徑、電子郵件、二進位資料檔
  D. 遮蔽值：由 Excel（唯讀、只在記憶體中）重建 4 處被遮蔽的原始字串，在全部檔案（含 \\u 跳脫形式）中搜尋
  E. 揭露時點：E01／E02 在根因確認時點之前的事件，不得含確認根因
  F. 靜態劇透：E01 根因機制關鍵字出現在時間軸以外的位置 → 列出供人工判斷

注意：本工具只回報「存在／不存在」，不輸出被遮蔽的原始數值。

用法：python tools/audit_public_site.py [--source-dir ..\\FAU_Photonics_Portfolio] [--json 輸出路徑]
"""
import argparse
import fnmatch
import hashlib
import json
import re
import sys
from pathlib import Path

import pandas as pd

SITE = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True  # 不在網站資料夾留下 __pycache__
sys.path.insert(0, str(SITE / "tools"))
from export_public_json import REDACTIONS, XLSX_NAME, code  # noqa: E402
from build_publish_candidate import ALL_FILES  # noqa: E402  發布白名單（逐檔列名，單一來源）

# ---- 開發資料夾：可發布檔案（與 build_publish_candidate.ALL_FILES 一致）----
PUBLISH = list(ALL_FILES)
# ---- 開發資料夾：本機專用（保留供重現與測試，但不部署；W1.2 起 README 不隨發布）----
LOCAL_ONLY = ["tools/*.py", "tools/qa/*", "audit/*", "serve.bat", "README.md", "publish_candidate/*",
              # W2-2-R2：已停止的 Power BI 項目，只保留在開發資料夾（發布候選模式下出現仍判定失敗）
              "powerbi/index.html", "assets/js/pages/powerbi.js", "assets/content/powerbi_status.json"]
# 允許出現「內部真值名稱」字樣的檔案（只作為封鎖清單或檢查規則，不含任何值）
NAME_LIST_ALLOWED = ["tools/export_public_json.py", "tools/audit_public_site.py", "audit/*"]
EXCLUDED_PARAMS = ("SEED DUR_LOG_SD REALIGN_DUR_RATIO OVEN_WAIT_MAX XY_EST_SD_UM P_REF_DRIFT_SD_DB MEAS_NOISE_SD_DB "
                   "P_IQC_REJECT P_DA_REJECT P_VI_REJECT E01_FIX_TIME E01_HOLD_TIME E01_HOLD_SCOPE_START E01_CONFIRM_TIME "
                   "SPC_REVIEW_LAG_MIN DOWNTIME_WINDOWS").split()
INTERNAL_NAMES = ["early_termination", "IL_true", "rx_um", "ry_um", "roll_urad", "Truth_Item", "internal_model_truth",
                  "model_truth_internal", "event_truth_internal", "V1_archive"]
BINARY_EXT = {".xlsx", ".xls", ".xlsm", ".csv", ".pbix", ".pbit", ".zip", ".7z", ".db", ".sqlite", ".pkl", ".parquet"}
MECHANISM = ["回程誤差", "提前終止", "backlash", "Backlash", "死區"]


def match(rel, pats):
    return any(fnmatch.fnmatch(rel, p) for p in pats)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source-dir", default=str(SITE.parent / "FAU_Photonics_Portfolio"))
    ap.add_argument("--json", default=None)
    ap.add_argument("--root", default=None, help="要審查的資料夾（預設為網站開發資料夾）")
    ap.add_argument("--candidate", action="store_true", help="發布候選模式：只允許白名單逐檔列名的檔案，任何其他檔案都判定失敗")
    a = ap.parse_args()
    ROOT = (SITE / a.root).resolve() if a.root and not Path(a.root).is_absolute() else Path(a.root) if a.root else SITE
    R = {"mode": "candidate" if a.candidate else "dev", "A_inventory": {}, "B_integrity": {}, "C_forbidden": [], "D_redactions": [],
         "E_disclosure": [], "F_static_mentions": []}
    files = sorted(p for p in ROOT.rglob("*") if p.is_file())
    rels = [p.relative_to(ROOT).as_posix() for p in files]

    # A. 盤點
    inv = {"publish": [], "local_only": [], "unknown": [], "hidden_files": [r for r in rels if any(s.startswith(".") for s in r.split("/"))]}
    for r in rels:
        if a.candidate:
            inv["publish" if r in ALL_FILES else "unknown"].append(r)
        else:
            inv["publish" if r in ALL_FILES else "local_only" if match(r, LOCAL_ONLY) else "unknown"].append(r)
    inv["missing_whitelisted"] = [r for r in ALL_FILES if r not in rels] if a.candidate else []
    inv["binary_data_files"] = [r for r in rels if Path(r).suffix.lower() in BINARY_EXT]
    inv["total"] = len(rels)
    R["A_inventory"] = inv

    # B. 完整性
    man = json.loads((ROOT / "assets/data/manifest.json").read_text(encoding="utf-8"))
    listed = {f["name"]: f["sha256"] for f in man["files"]}
    mism, extra = [], []
    for p in (ROOT / "assets/data").glob("*.json"):
        if p.name == "manifest.json":
            continue
        h = hashlib.sha256(p.read_bytes()).hexdigest()
        if p.name not in listed:
            extra.append(p.name)
        elif listed[p.name] != h:
            mism.append(p.name)
    R["B_integrity"] = {"files_in_manifest": len(listed), "sha_mismatch": mism, "unlisted_json": extra,
                        "missing_listed": [n for n in listed if not (ROOT / "assets/data" / n).exists()],
                        "source_md5": man["source"]["md5"]}

    # 由 Excel（唯讀）取得隱藏參數代碼、種子值、遮蔽原文（只留在記憶體）
    xlsx = Path(a.source_dir) / XLSX_NAME
    cfg = pd.read_excel(xlsx, sheet_name="02｜模擬參數 Config")
    cfg.columns = [code(c) for c in cfg.columns]
    hidden = list(cfg.loc[cfg.Hidden_Truth_Flag == 1, "Param_Code"])
    seed = str(cfg.loc[cfg.Param_Code == "SEED", "Value_Text"].iloc[0]).strip()
    ev = pd.read_excel(xlsx, sheet_name="10｜工程事件 Eng_Events")
    ev.columns = [code(c) for c in ev.columns]
    secrets = []
    for eid, fld, pat, _rep, why in REDACTIONS:
        txt = str(ev.loc[ev.Event_ID == eid, fld].iloc[0])
        m = re.search(pat, txt)
        if m:
            secrets.append((f"{eid}.{fld}", why, m.group(0), re.findall(r"[-+]?\d+\.\d+", m.group(0))))

    # C. 禁止內容
    for p, r in zip(files, rels):
        t = p.read_text(encoding="utf-8", errors="ignore")
        for c in hidden:
            if re.search(r"(?<![A-Z0-9_])" + re.escape(c) + r"(?![A-Z0-9_])", t):
                R["C_forbidden"].append({"file": r, "item": f"隱藏參數代碼 {c}"})
        if r.startswith("assets/"):
            for c in EXCLUDED_PARAMS:
                if re.search(r'"' + re.escape(c) + r'"', t):
                    R["C_forbidden"].append({"file": r, "item": f"不公開生成參數 {c}"})
            if re.search(r"(?<!\d)" + re.escape(seed) + r"(?!\d)", t):
                R["C_forbidden"].append({"file": r, "item": "隨機種子值"})
        if not match(r, NAME_LIST_ALLOWED):
            for n in INTERNAL_NAMES:
                if n.lower() in t.lower():
                    R["C_forbidden"].append({"file": r, "item": f"內部真值名稱 {n}"})
        for pat, name in [(r"[A-Za-z]:\\\\Users\\\\|[A-Za-z]:/Users/|\\Users\\admin|/Users/admin", "本機使用者路徑"),
                          (r"[\w.+-]+@[\w-]+\.(com|net|org|tw|io)\b", "電子郵件")]:
            if r == "tools/audit_public_site.py":
                continue  # 本檔只含檢查用的正規表示式
            if re.search(pat, t):
                R["C_forbidden"].append({"file": r, "item": name})

    # D. 遮蔽值（原字串、JSON \u 跳脫形式、數值片段＋單位）
    for key, why, s, nums in secrets:
        variants = {s, json.dumps(s)[1:-1], json.dumps(s, ensure_ascii=True)[1:-1]}
        found = []
        for p, r in zip(files, rels):
            t = p.read_text(encoding="utf-8", errors="ignore")
            if any(v in t for v in variants):
                found.append(r)
            elif r.startswith("assets/data/events") or r.endswith(".html") or r.startswith("assets/js"):
                # 數值＋單位片段（避免 fact_unit 浮點數的巧合命中，只查敘述性檔案）
                for n in nums:
                    if re.search(re.escape(n) + r"\s*(μm|dB)", t):
                        found.append(f"{r}（數值片段）")
                        break
        R["D_redactions"].append({"item": key, "reason": why, "present_in": sorted(set(found)), "status": "ABSENT" if not found else "PRESENT"})

    # E. 揭露時點
    evd = json.loads((ROOT / "assets/data/events.json").read_text(encoding="utf-8"))["events"]
    for grp in ["E01", "E02"]:
        g = [e for e in evd if e["Event_Group"] == grp]
        conf = sorted(e["root_cause"]["confirmed_at"] for e in g if e.get("root_cause") and e["root_cause"].get("confirmed_at"))
        t_conf = conf[0] if conf else None
        for e in g:
            pre = t_conf is None or e["known_at"] < t_conf
            if not pre:
                continue
            issues = []
            if e.get("root_cause"):
                issues.append("確認前的事件帶有 root_cause")
            for f in ["Observation_ZH", "Quality_Classification_ZH", "Action_ZH", "Verification_Method_ZH", "Description_ZH", "Evidence_Note_ZH"]:
                if e.get(f) and re.search(r"確認：|根因為|已確認根因|確認根因為", e[f]):
                    issues.append(f"{f} 含確認語句")
            mech = [f for f in ["Observation_ZH", "Suspected_Cause_ZH", "Action_ZH", "Verification_Method_ZH", "Description_ZH", "Evidence_Note_ZH"]
                    if e.get(f) and any(w in e[f] for w in MECHANISM)]
            R["E_disclosure"].append({"event": e["Event_ID"], "known_at": e["known_at"], "group_confirmed_at": t_conf,
                                      "issues": issues, "mechanism_words_in": mech,
                                      "suspected_labeled_hypothesis": bool(e.get("Suspected_Cause_ZH"))})

    # F. 靜態劇透（時間軸以外）
    for p, r in zip(files, rels):
        if r == "assets/data/events.json" or match(r, LOCAL_ONLY):
            continue
        t = p.read_text(encoding="utf-8", errors="ignore")
        for w in MECHANISM:
            for m in re.finditer(re.escape(w), t):
                R["F_static_mentions"].append({"file": r, "word": w, "context": t[max(0, m.start() - 40): m.end() + 40].replace("\n", " ")})

    fail = (inv["unknown"] or inv["missing_whitelisted"] or inv["binary_data_files"] or mism or extra or R["B_integrity"]["missing_listed"] or R["C_forbidden"]
            or any(d["status"] != "ABSENT" for d in R["D_redactions"]) or any(e["issues"] for e in R["E_disclosure"]))
    R["result"] = "FAIL" if fail else "PASS"
    out = json.dumps(R, ensure_ascii=False, indent=1)
    if a.json:
        Path(a.json).write_text(out, encoding="utf-8")
    print(out)
    sys.exit(1 if fail else 0)


if __name__ == "__main__":
    main()
