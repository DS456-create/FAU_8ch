# -*- coding: utf-8 -*-
"""
公開 JSON 匯出工具（W1）
========================
從 FAU 工程資料夾的 V2 Excel（唯讀）輸出網站使用的公開 JSON。

依據（工程資料夾 docs/）：
  WEBSITE_DATA_SPEC.md       檔案格式、欄位白名單、參數白名單
  WEB_PUBLIC_DATA_POLICY.md  禁止公開清單、發布前掃描
  KPI_CONTRACT.md            KPI 定義（推導欄公式與其一致）
  KPI_ACCEPTANCE_TESTS.md    驗收預期值（kpi_acceptance_expected.json）

安全原則：
  * 只輸出白名單欄位與白名單參數；不複製 Excel、CSV、V1 備份、internal_model_truth/。
  * 隱藏參數代碼只在記憶體中用來「掃描」輸出檔，不會寫入任何輸出。
  * 由隱藏參數或生成參數推導出的模擬事件紀錄數值會被遮蔽（REDACTIONS）。
  * 任何檢查失敗 → 整批不輸出（先寫到暫存資料夾，全部通過才取代 assets/data/）。

用法：
  python tools/export_public_json.py                       # 預設來源：與本網站資料夾並列的 FAU_Photonics_Portfolio
  python tools/export_public_json.py --source-dir <路徑>
"""
import argparse
import hashlib
import json
import math
import re
import shutil
import sys
import tempfile
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd

SITE = Path(__file__).resolve().parents[1]
OUT = SITE / "assets" / "data"
DEFAULT_SRC = SITE.parent / "FAU_Photonics_Portfolio"
XLSX_NAME = "FAU_Photonics_PilotLine_2026_v2.xlsx"
EXPECTED_JSON = Path("docs") / "kpi_acceptance_expected.json"
PINNED_MD5 = "171f652bf039c5a53308da0bb9fc194d"
SCHEMA_VERSION = "1.0.0"
EXPORTER_VERSION = "w2.1-1.1.0"
# W2-1 新增的明細表與預期列數（= Excel 工作表列數；匯出時另以 Excel 實際列數比對）
DETAIL_TABLES = ["fact_route", "fact_optical", "fact_loop", "cure_batches", "materials", "hold_review"]
DATA_VERSION = "V2"

# ---------------------------------------------------------------- 白名單
WL = {
    "units": "Unit_ID Lot_ID Input_Date Input_Day_Seq PIC_Lot_ID FAU_Lot_ID ADH_Lot_ID Adhesive_Type Trial_Flag "
             "Align_Equipment_ID Cure_Oven_ID Cure_Batch_ID Last_Process_Station_ID Status_Code Final_Disposition_Code "
             "First_Op_Start_Time Disposition_Time Cycle_Time_hr UV_To_Cure_Wait_min Long_UV_Wait_Flag E01_Scope_Flag".split(),
    "quality": "Entered_S07_Flag First_Test_Time First_Test_Date First_Test_Loops_Pass First_Pass_Flag First_Test_Result_Code "
               "Worst_Loop_ID_First Worst_Loop_IL_First_dB First_Fail_Reason_Code Align_Y_Est_Mean_um Align_Y_Shift_Obs_Flag "
               "Retest_Flag Retest_Count Retest_Result_Code Final_Quality_Code Store_Flag Defect_Category_Code "
               "Hold_Type_Code Hold_Flag Hold_Start_Time Hold_Release_Time".split(),
    "spc_limits": "Chart_ID Equipment_Scope Source_Stage_Code Baseline_N CL_dB MR_Bar_dB Sigma_Est_dB UCL_dB LCL_dB MR_UCL_dB".split(),
    "spc_points": "SPC_Point_ID Chart_ID Unit_ID Point_Seq Point_Time Source_Stage_Code Equipment_ID Value_dB MR_dB "
                  "SPC_Phase_Code Rule1_Flag Rule2_Flag Signal_Flag".split(),
    "equip_daily": "Equip_Day_Key Date Workday_Seq Equipment_ID Available_min Downtime_min Busy_min Idle_min "
                   "Unit_Process_min_Sum Utilization Units_Processed Batches".split(),
    "stations": "Station_ID Station_Name_ZH Station_Name_EN Route_Seq Purpose_ZH Equipment_Type_ZH Equipment_IDs "
                "Input_Condition_ZH Output_Condition_ZH Inspection_Items_ZH Possible_Issues_ZH Nominal_Duration_min".split(),
    "equipment": "Equipment_ID Equipment_Name_ZH Equipment_Type_Code Equipment_Type_ZH Primary_Station_ID Station_IDs "
                 "Model_Code Status_Code Nominal_Throughput_UPH Batch_Capacity_Units Batch_Process_min "
                 "Nominal_Spec_ZH P_Ref_Nominal_dBm Last_Calibration_Date Calibration_Method_ZH Maintenance_Note_ZH".split(),
    # ---- W2-1 明細層（WEB_PUBLIC_DATA_POLICY §4 白名單；自由文字欄已逐條人工審查，見 W2_DEVELOPMENT_REPORT §E）----
    "route": "Process_Record_ID Unit_ID Station_ID Route_Seq Operation_Code Attempt_No Equipment_ID Cure_Batch_ID "
             "Start_Time End_Time Duration_min Wait_Before_min Time_Basis_Code Equip_Busy_Count_Flag Result_Code Remark_ZH".split(),
    # 每列固定的說明文字（階段名稱、XY 估計方法、門檻類型、迴路光纖對應、波長、規格版本）不逐列重複，改放在 reference
    "optical": "Meas_ID Unit_ID Process_Record_ID Meas_Time Stage_Code Loop_ID Test_Equipment_ID P_Ref_dBm P_Out_dBm IL_dB "
               "X_In_Est_um Y_In_Est_um X_Out_Est_um Y_Out_Est_um Attempt_No Test_Seq Test_Type_Code First_Test_Flag "
               "Last_Test_In_Stage_Flag Limit_dB Judge_Code".split(),
    "loop": "Loop_Key Unit_ID Loop_ID Align_Equipment_ID Adhesive_Type Cure_Oven_ID Cure_Batch_ID Align_Date Align_Workday_Seq "
            "Realign_Flag Align_First_Meas_ID Align_Final_Meas_ID PostCure_Meas_ID PostCure_Meas_Time PostCure_Date Final_Meas_ID "
            "IL_Align_First_dB IL_Align_Final_dB IL_PostCure_dB IL_Final_First_dB Delta_IL_Cure_dB Delta_IL_Final_Post_dB "
            "Final_First_Judge_Code".split(),
    "cure_batches": "Cure_Batch_ID Cure_Oven_ID Batch_Start_Time Batch_End_Time Batch_Date Batch_Units Batch_Capacity_Units "
                    "Batch_Fill_Rate Cure_Condition_ZH Oven_Occupied_min Unit_Process_min_Sum ADH_A_Units ADH_B_Units "
                    "Mixed_Adhesive_Flag Max_UV_Wait_min".split(),  # Unit_ID_List 不輸出（政策 §4；改由 fact_unit.Cure_Batch_ID 對應）
    "materials": "Material_Lot_ID Material_Type_Code Material_Type_ZH Material_Name_ZH Material_Name_EN Use_Start_Date Use_End_Date "
                 "Start_Workday_Seq End_Workday_Seq Status_Code Status_ZH Trial_Flag Key_Param_ZH Param_Source Units_Used".split(),
    "calendar": "Date Weekday_No Weekday_ZH Workday_Flag Workday_Seq Input_Day_Flag Sim_Phase_Code Sim_Phase_ZH".split(),
    "code_map": "Code_Type Code Name_ZH Name_EN".split(),
    "sources": "Source_ID Publisher Title Pub_Year URL Supports_ZH Usage_ZH Verified_Status Limits_ZH".split(),
    "validation": "Check_ID Category_ZH Check_Name_ZH Records_Checked Exceptions Result_Code_V".split(),
    "params": "Param_Group Param_Name_ZH Param_Code Unit_Of_Measure Value_Text Value_Num Purpose_Param_ZH Source_ID "
              "Rationale_ZH Valid_Range".split(),
    "events": "Event_ID Event_Group Event_Group_ZH Event_Type_Code Event_Type_ZH Occurred_Time Detected_Time "
              "Affected_Equipment_ID Affected_Station_ID Affected_Material_ID Observation_ZH Suspected_Cause_ZH "
              "Quality_Classification_ZH Action_ZH Verification_Method_ZH Event_Close_Time Event_Status_Code "
              "Event_Status_ZH Downtime_min Evidence_Source_Code Evidence_Note_ZH Description_ZH".split(),
}
# 參數白名單（WEBSITE_DATA_SPEC §6）：只有這些代碼會輸出
PARAM_ALLOW = set("""SIM_START_DATE CALENDAR_END_DATE INPUT_WORKDAYS UNITS_PER_DAY SHIFT_AM SHIFT_PM
EQUIPMENT_LIST OVEN_CAPACITY DUR_S01 DUR_S02 DUR_S03 DUR_S04_ALIGN DUR_S05_UV DUR_S05_CURE DUR_S06 DUR_S07 DUR_S08
MATERIAL_LOT_PLAN ADH_B_WORKDAYS ADH_B_ASSIGN_RULE
WAVELENGTH_NM W_EFF_UM IL_BASE_FACET_DB FIBER_PITCH_UM IL_WG_NOM_DB LOOP_FIBER_MAP P_REF_NOM_DBM METER_RESOLUTION_DB
IL_SPEC_MAX_DB ALIGN_REALIGN_LIMIT_DB MAX_REALIGN MAX_RETEST RETEST_MIN_IMPROVE_DB DIL_CURE_CAUSE_DB SINGLE_LOOP_EXCESS_DB
SPC_BASELINE_WORKDAYS SPC_K SPC_D2 SPC_D4 SPC_RUN_LENGTH OBS_Y_SHIFT_FLAG_UM UV_WAIT_LONG_MIN""".split())

# 以內部真值比對的驗證項目：網站只顯示結果，不顯示名稱細節
TRUTH_BASED_CHECKS = {"V26", "V38"}

# 模擬事件紀錄中由生成器參數推導的數值 → 遮蔽。每條規則必須命中，否則中止（資料改變時強制人工複查）。
REDACT_NOTE = "〔數值不公開：此模擬事件紀錄的數值由生成器參數推導，公開會洩漏模型設定〕"
REDACTIONS = [
    # (Event_ID, 欄位, 正規表示式, 取代文字, 理由)
    ("EV-E01-04", "Observation_ZH", r"Y 軸回程誤差實測約 [0-9.]+ μm",
     "Y 軸回程誤差實測值" + REDACT_NOTE, "設備檢查實測值由生成器隱藏參數推導"),
    ("EV-E01-05", "Observation_ZH", r"殘餘徑向偏差估計平均 [0-9.]+ μm、最大 [0-9.]+ μm；Y 方向平均 [-+0-9.]+ μm",
     "殘餘偏差估計" + REDACT_NOTE, "標準樣品統計值由生成器隱藏參數抽樣"),
    ("EV-BG-02", "Observation_ZH", r"平均 [0-9.]+ dB、標準差 [0-9.]+ dB",
     "統計值" + REDACT_NOTE, "由不公開的量測雜訊參數抽樣"),
    ("EV-BG-02", "Verification_Method_ZH", r"重複性標準差符合本專案假設（約 [0-9.]+ dB）",
     "重複性符合本專案假設" + REDACT_NOTE, "揭露不公開的量測雜訊參數"),
]
INTERNAL_NAMES = ["early_termination", "IL_true", "rx_um", "ry_um", "roll_urad", "Truth_Item", "Hidden_Truth_Flag",
                  "internal_model_truth", "model_truth_internal", "event_truth_internal", "V1_archive"]
REVIEW_WORDS = ["真值", "提前終止", "回程誤差"]

PHASES = [("BASELINE", "基準期", 1, 5), ("E01_ABNORMAL", "AL-03 異常期", 6, 10), ("E01_INVESTIGATE", "調查與校正確認期", 11, 13),
          ("MONITOR", "改善後監控期", 14, 20)]

KPI_DEFINITIONS = [  # 逐條對應 KPI_CONTRACT.md（W1 網站使用者）
    dict(id="K01", zh="投入產品數", en="Units Input", unit="件", basis="INPUT_DATE", formula="COUNT(fact_unit)", numerator="—", denominator="—",
         note="依對準設備切片時，前段判退 14 件為「未對準」，不得隱藏。", at=["AT-A01"]),
    dict(id="K02", zh="首次測試良率", en="First Pass Yield (FPY)", unit="%", basis="INPUT_DATE / FIRST_TEST_DATE",
         formula="SUM(First_Pass_Flag) ÷ SUM(Entered_S07_Flag)", numerator="S07 首次測試四迴路全部 ≤ 3.8 dB 的產品",
         denominator="有進行 S07 首次完整測試的產品", note="比率一律分子和 ÷ 分母和；不得平均每日百分比。", at=["AT-A02", "AT-D02", "AT-D03"]),
    dict(id="K03", zh="最終入庫良率", en="Final Store Yield", unit="%", basis="INPUT_DATE", formula="SUM(Store_Flag) ÷ COUNT(fact_unit)",
         numerator="最終合格且入庫", denominator="全部投入產品（含前段判退）", note="分母與 FPY 不同；測試日口徑不適用。", at=["AT-A03"]),
    dict(id="K04", zh="確認重測率", en="Retest Rate", unit="%", basis="INPUT_DATE", formula="SUM(Retest_Flag) ÷ SUM(Entered_S07_Flag)",
         numerator="有確認重測的產品", denominator="進入 S07 的產品", note="重測量測列 108 列＝27 件 × 4 迴路，不可當件數。", at=["AT-A13"]),
    dict(id="K05", zh="首次對準平均損耗", en="Mean IL at First Alignment", unit="dB", basis="INPUT_DATE",
         formula="AVERAGE(IL_dB | Stage = ALIGN, First_Test_Flag = 1)", numerator="—", denominator="—",
         note="網站以每件四迴路平均（U_IL_Align_First）計算；因每件剛好 4 迴路，與迴路平均相同（AT-A14）。", at=["AT-A04"]),
    dict(id="K06", zh="最後一次對準平均損耗", en="Mean IL at Final Alignment", unit="dB", basis="INPUT_DATE",
         formula="AVERAGE(IL_dB | Stage = ALIGN, Last_Test_In_Stage_Flag = 1)", numerator="—", denominator="—",
         note="點膠前狀態，ΔIL_cure 的基準。", at=["AT-A05"]),
    dict(id="K07", zh="最終首測平均損耗", en="Mean IL at First Final Test", unit="dB", basis="INPUT_DATE",
         formula="AVERAGE(IL_dB | Stage = FINAL, First_Test_Flag = 1)", numerator="—", denominator="—", note="不可混入重測列。", at=["AT-A08"]),
    dict(id="K08", zh="重新對準率", en="Realign Rate", unit="%", basis="INPUT_DATE",
         formula="DISTINCT(Unit_ID | REALIGN) ÷ DISTINCT(Unit_ID | S04)", numerator="有重新對準操作的唯一產品",
         denominator="有經過 S04 的唯一產品", note="不可用量測列數。", at=["AT-A06"]),
    dict(id="K09", zh="平均固化損耗差 ΔIL_cure", en="Delta IL from Cure", unit="dB", basis="INPUT_DATE",
         formula="AVERAGE(IL_PostCure − IL_Align_Final)（同件同迴路配對）", numerator="—", denominator="—",
         note="統計比較以產品為樣本。", at=["AT-A07"]),
    dict(id="K10", zh="材料固化損耗差（E02）", en="ΔIL_cure by Adhesive", unit="dB", basis="INPUT_DATE（工作日 15–17）",
         formula="產品平均 ΔIL_cure(ADH-B) − 產品平均 ΔIL_cure(ADH-A)", numerator="—", denominator="—",
         note="固定交錯分配（非隨機）；只代表本合成資料。", at=["AT-M02"]),
    dict(id="K11", zh="SPC 管制界限（I-MR）", en="I-MR Control Limits", unit="dB", basis="POINT_TIME",
         formula="CL ± 3·MR̄/1.128（基準期工作日 1–5）", numerator="—", denominator="—", note="初步／教學用界限；網站不重算，直接讀檔。", at=["AT-A27"]),
    dict(id="K12", zh="SPC 訊號數", en="SPC Signal Count", unit="點", basis="POINT_TIME", formula="SUM(Signal_Flag)（規則1 或 規則2）",
         numerator="—", denominator="—", note="訊號率分母是管制點數，不是產品數。", at=["AT-A27", "AT-A28"]),
    dict(id="K13", zh="設備占用時間", en="Equipment Busy Time", unit="分鐘", basis="EQUIP_DATE", formula="SUM(Busy_min)",
         numerator="—", denominator="—", note="烘烤爐一批只算一次；不可加總產品在爐時間。", at=["AT-A23", "AT-A24"]),
    dict(id="K14", zh="設備稼動率", en="Equipment Utilization", unit="%", basis="EQUIP_DATE", formula="SUM(Busy_min) ÷ SUM(Available_min)",
         numerator="占用分鐘", denominator="可用分鐘（480 − 停機）", note="不可平均每日稼動率。", at=["AT-A23"]),
    dict(id="K16", zh="產品週期時間", en="Unit Cycle Time", unit="小時", basis="INPUT_DATE", formula="Disposition_Time − First_Op_Start_Time",
         numerator="—", denominator="—", note="右偏分布，須同時看中位數與 P90。", at=["AT-A20", "AT-A21"]),
    dict(id="K17", zh="UV→熱固化等待", en="UV-to-Cure Wait", unit="分鐘", basis="INPUT_DATE", formula="熱固化批次開始 − UV 預固定結束",
         numerator="—", denominator="—", note="模型未建立等待對光學品質的影響。", at=["AT-A22"]),
    dict(id="K19", zh="E01 追溯範圍與隔離件數", en="E01 Scope / Hold Units", unit="件", basis="—", formula="SUM(E01_Scope_Flag)、SUM(Hold_Flag)",
         numerator="—", denominator="—", note="起點為首次 SPC 訊號日，不是模擬器的異常起始時間。", at=["AT-A17"]),
    dict(id="K20", zh="可觀察 Y 偏移件數", en="Observed Y-Shift Units", unit="件", basis="INPUT_DATE", formula="SUM(Align_Y_Shift_Obs_Flag)",
         numerator="—", denominator="—", note="量測估計值 ≤ −0.50 μm；不是模擬器真值。", at=["AT-A18", "AT-C01"]),
    dict(id="K21", zh="不良類別件數（症狀）", en="Defect Category Count", unit="件", basis="INPUT_DATE", formula="COUNT BY Defect_Category_Code",
         numerator="—", denominator="—", note="症狀分類，不是根因。", at=["AT-A19"]),
]

LIMITATIONS = [
    ("合成資料", "全部良率、損耗、工時都是模型與假設的輸出，不代表任何公司、設備或產線的實際能力。"),
    ("SPC 初步界限", "基準期只有 1 週（每台約 100 點），管制界限為初步／教學用，不是正式量產界限。"),
    ("E02 非隨機", "E02 為固定交錯分配、單一批次、3 天；統計顯著只代表本合成資料，不是真實材料特性。"),
    ("UV 等待未建模", "UV 預固定至熱固化最長等待約 16 小時（跨夜）；等待對光學品質的影響沒有建模。"),
    ("模擬事件紀錄", "事件表中的設備檢查實測值、標準樣品重複對準、爐溫曲線等為模擬事件紀錄（工程假設），沒有原始資料表。"),
    ("來源查證", "公開來源中 SEMI 與 MDPI 兩筆未能實際查證（HTTP 403），本專案未引用其內容。"),
    ("範圍", "只模擬單一 1310 nm 波長的被動光學迴路；不含 DSP（數位訊號處理）、BER（位元錯誤率）、PAM4 等收發器測試，也不是完整 CPO 系統。"),
]

# 模擬器為教學目的設定的模型假設。內容會揭露事件的確認結論，因此標記 spoiler_for／reveal_after_event：
# 網站只在使用者讀完該事件（或主動展開）時才顯示。這是閱讀順序安排，不是存取控制——公開 JSON 任何人都能下載。
MODEL_ASSUMPTIONS = [
    dict(title="E01 模型假設：偏移方向（教學用設定）",
         text="這是模擬器為教學目的設定的模型假設，不是現場觀察，也不是工程師當時的推論：模型讓 E01 設備異常留下 −Y 方向的殘留偏移，"
              "並刻意與模型中的固化漂移同方向，因此會放大固化後損耗。真實設備的偏移方向與固化收縮方向不一定相同。",
         kind="MODEL_ASSUMPTION", spoiler_for="E01", reveal_after_event="EV-E01-06"),
]


# ---------------------------------------------------------------- 讀取
def md5(p):
    return hashlib.md5(p.read_bytes()).hexdigest()


def code(c):
    m = re.search(r"\(([^)]+)\)\s*$", str(c))
    return m.group(1) if m else str(c)


def load_sheets(xlsx):
    raw = pd.read_excel(xlsx, sheet_name=None)
    T = {}
    for name, df in raw.items():
        df = df.copy()
        df.columns = [code(c) for c in df.columns]
        T[name[:2]] = df
    return T


# ---------------------------------------------------------------- 序列化
def col_type(s, name):
    if pd.api.types.is_datetime64_any_dtype(s):
        return "date" if (name == "Date" or name.endswith("_Date")) else "datetime"
    if pd.api.types.is_numeric_dtype(s):
        nn = s.dropna()
        if name.endswith(("_Flag", "_Seq", "_Count", "_No")) or (len(nn) and np.all(np.equal(np.mod(nn, 1), 0)) and pd.api.types.is_integer_dtype(s)):
            return "int"
        return "number"
    return "string"


def cell(v, t):
    if v is None:
        return None
    if isinstance(v, float) and math.isnan(v):
        return None
    if v is pd.NaT:
        return None
    if t in ("date", "datetime"):
        if pd.isna(v):
            return None
        ts = pd.Timestamp(v)
        return ts.strftime("%Y-%m-%d") if t == "date" else ts.strftime("%Y-%m-%dT%H:%M:%S")
    if t == "int":
        if pd.isna(v):
            return None
        return int(v)
    if t == "number":
        if pd.isna(v):
            return None
        return float(v)
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (np.floating,)):
        return None if np.isnan(v) else float(v)
    return str(v)


def table_doc(df, table, grain, pk, sheets, units=None, derived=()):
    units = units or {}
    df = df.sort_values(pk).reset_index(drop=True)
    cols = []
    types = []
    for c in df.columns:
        t = col_type(df[c], c)
        types.append(t)
        d = {"code": c, "type": t}
        if c in units:
            d["unit"] = units[c]
        if c in derived:
            d["derived"] = True
        cols.append(d)
    rows = [[cell(v, t) for v, t in zip(r, types)] for r in df.itertuples(index=False, name=None)]
    return {"schema_version": SCHEMA_VERSION, "data_version": DATA_VERSION, "table": table, "grain_zh": grain,
            "primary_key": pk, "source": {"workbook": XLSX_NAME, "sheets": sheets}, "columns": cols, "rows": rows}


def dumps(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


# ---------------------------------------------------------------- 建立公開資料
def build(T, expected):
    u, r, o, q, lp = T["07"], T["08"], T["09"], T["11"], T["23"]
    out = {}

    # fact_unit：產品 ⋈ 品質 ＋ 推導欄（公式同 docs/compute_kpi_acceptance.py）
    fu = u[WL["units"]].merge(q[["Unit_ID"] + WL["quality"]], on="Unit_ID", how="left", validate="one_to_one")
    g = lambda m: o[m].groupby("Unit_ID").IL_dB.mean()
    der = pd.DataFrame({
        "U_IL_Align_First": g((o.Stage_Code == "ALIGN") & (o.First_Test_Flag == 1)),
        "U_IL_Align_Last": g((o.Stage_Code == "ALIGN") & (o.Last_Test_In_Stage_Flag == 1)),
        "U_IL_PostCure": g(o.Stage_Code == "POST_CURE"),
        "U_IL_Final_First": g((o.Stage_Code == "FINAL") & (o.First_Test_Flag == 1)),
        "U_DIL_Cure": lp.groupby("Unit_ID").Delta_IL_Cure_dB.mean(),
    })
    fu = fu.merge(der, left_on="Unit_ID", right_index=True, how="left")
    s04 = set(r[r.Station_ID == "S04"].Unit_ID)
    rea = set(r[r.Operation_Code == "REALIGN"].Unit_ID)
    fu["Entered_S04_Flag"] = fu.Unit_ID.isin(s04).astype(int)
    fu["Realign_Flag"] = fu.Unit_ID.isin(rea).astype(int)
    fas = r[r.Operation_Code == "ACTIVE_ALIGN"].groupby("Unit_ID").Start_Time.min().rename("First_Align_Start_Time")
    fu = fu.merge(fas, left_on="Unit_ID", right_index=True, how="left")
    derived = ["U_IL_Align_First", "U_IL_Align_Last", "U_IL_PostCure", "U_IL_Final_First", "U_DIL_Cure",
               "Entered_S04_Flag", "Realign_Flag", "First_Align_Start_Time"]
    dbu = {c: "dB" for c in fu.columns if c.endswith("_dB") or c.startswith("U_")}
    dbu.update(Cycle_Time_hr="小時", UV_To_Cure_Wait_min="分鐘", Align_Y_Est_Mean_um="μm")
    out["fact_unit"] = table_doc(fu, "fact_unit", "1 件產品", ["Unit_ID"], ["07", "11", "08", "09", "23"], dbu, derived)

    sl = T["18"][WL["spc_limits"]].copy()
    sl["Limit_Status"] = "初步／教學用界限：基準期僅 1 週，不是正式量產管制界限"
    out["spc_limits"] = table_doc(sl, "spc_limits", "1 張管制圖", ["Chart_ID"], ["18"])
    out["spc_points"] = table_doc(T["19"][WL["spc_points"]], "spc_points", "1 張管制圖上的 1 點（1 件產品）", ["SPC_Point_ID"], ["19"])
    out["equip_daily"] = table_doc(T["20"][WL["equip_daily"]], "equip_daily", "1 台設備 × 1 個工作日", ["Equip_Day_Key"], ["20"])
    out["stations"] = table_doc(T["04"][WL["stations"]], "stations", "1 個製程站", ["Station_ID"], ["04"])
    out["equipment"] = table_doc(T["05"][WL["equipment"]], "equipment", "1 台設備（型號為虛構代碼）", ["Equipment_ID"], ["05"])
    out["calendar"] = table_doc(T["12"][WL["calendar"]], "calendar", "1 個日曆日", ["Date"], ["12"])
    out["code_map"] = table_doc(T["16"][WL["code_map"]], "code_map", "1 個代碼", ["Code_Type", "Code"], ["16"])
    out["sources"] = table_doc(T["01"][WL["sources"]], "sources", "1 筆公開來源", ["Source_ID"], ["01"])
    out["calc_examples"] = table_doc(T["17"], "calc_examples", "1 筆 ALIGN 量測的逐步驗算（只用名義參數）", ["Example_No"], ["17"])

    v = T["13"][WL["validation"]].copy()
    v["Truth_Based"] = v.Check_ID.isin(TRUTH_BASED_CHECKS).astype(int)
    v.loc[v.Truth_Based == 1, "Check_Name_ZH"] = "以內部真值比對的模型驗證（細節不公開）"
    out["validation_summary"] = table_doc(v, "validation_summary", "1 項自動驗證（只含結果）", ["Check_ID"], ["13"])

    cfg = T["02"]
    hidden_codes = set(cfg.loc[cfg.Hidden_Truth_Flag == 1, "Param_Code"])
    assert not (hidden_codes & PARAM_ALLOW), "參數白名單包含隱藏參數"
    pp = cfg[cfg.Param_Code.isin(PARAM_ALLOW) & (cfg.Hidden_Truth_Flag == 0)][WL["params"]]
    missing = PARAM_ALLOW - set(pp.Param_Code)
    assert not missing, f"白名單參數在 Excel 中不存在：{missing}"
    out["params_public"] = table_doc(pp, "params_public", "1 個公開參數（白名單）", ["Param_Code"], ["02"])

    # station_flow：各站件數（唯一產品）
    flow = []
    st = T["04"].sort_values("Route_Seq")
    for _, s in st.iterrows():
        x = r[r.Station_ID == s.Station_ID]
        res = x.groupby(["Operation_Code", "Result_Code"]).Unit_ID.nunique()
        flow.append(dict(Station_ID=s.Station_ID, units_in=int(x.Unit_ID.nunique()), records=int(len(x)),
                         by_operation_result=[dict(Operation_Code=a, Result_Code=b, units=int(n)) for (a, b), n in res.items()]))
    disp = u.Final_Disposition_Code.value_counts()
    out["station_flow"] = {"schema_version": SCHEMA_VERSION, "data_version": DATA_VERSION, "table": "station_flow",
                           "grain_zh": "1 個製程站（唯一產品數）", "source": {"workbook": XLSX_NAME, "sheets": ["04", "08", "07"]},
                           "stations": flow, "dispositions": {k: int(n) for k, n in disp.items()},
                           "rework": {"realign_units": int(len(rea)), "retest_units": int(q.Retest_Flag.sum())}}

    # events：只含第 1–4 層；確認根因獨立成「揭露時點」= Root_Cause_Confirmed_Time
    ev = T["10"].copy()
    applied = []
    for eid, fld, pat, rep, why in REDACTIONS:
        idx = ev.index[ev.Event_ID == eid]
        assert len(idx) == 1, f"遮蔽規則找不到事件 {eid}"
        old = str(ev.at[idx[0], fld])
        m = re.search(pat, old)
        assert m, f"遮蔽規則未命中：{eid}.{fld}（資料可能已改變，請人工複查）"
        ev.at[idx[0], fld] = old[:m.start()] + rep + old[m.end():]
        applied.append(dict(event=eid, field=fld, reason=why, removed=m.group(0)))
    evs = []
    for _, e in ev.sort_values(["Detected_Time", "Event_ID"]).iterrows():
        d = {c: cell(e[c], "datetime" if c.endswith("_Time") else ("number" if c == "Downtime_min" else "string")) for c in WL["events"]}
        d = {k: (None if v in ("nan", "—") else v) for k, v in d.items()}
        d["known_at"] = d["Detected_Time"]
        rc_t, rc = e.Root_Cause_Confirmed_Time, str(e.Root_Cause_Result_ZH)
        if pd.notna(rc_t) and rc and "尚未確認" not in rc and rc != "nan":
            d["root_cause"] = {"confirmed_at": cell(rc_t, "datetime"), "text": rc}
        elif "不適用" in rc:
            d["root_cause"] = {"confirmed_at": None, "text": rc}
        else:
            d["root_cause"] = None
        evs.append(d)
    out["events"] = {"schema_version": SCHEMA_VERSION, "data_version": DATA_VERSION, "table": "events",
                     "grain_zh": "1 筆工程事件（第 1–4 層；確認根因以 confirmed_at 為揭露時點）",
                     "source": {"workbook": XLSX_NAME, "sheets": ["10"]},
                     "disclosure_rule_zh": "時間軸在時點 t 只顯示 known_at ≤ t 的事件；root_cause 只在 confirmed_at ≤ t 時顯示。第 5 層（模擬器預設真因）不存在於本檔。",
                     "redactions": [dict(event=a["event"], field=a["field"], reason=a["reason"]) for a in applied],
                     "events": evs}

    # 模型假設的揭露錨點必須是「帶確認時點的事件」，否則網站無法判斷何時可顯示
    for m in MODEL_ASSUMPTIONS:
        anchor = next((e for e in evs if e["Event_ID"] == m["reveal_after_event"]), None)
        if not (anchor and anchor.get("root_cause") and anchor["root_cause"].get("confirmed_at")):
            sys.exit(f"[中止] 模型假設 {m['title']} 的揭露錨點 {m['reveal_after_event']} 不存在或沒有 confirmed_at")

    # ---------------- W2-1 明細層 ----------------
    mins = dict(Duration_min="分鐘", Wait_Before_min="分鐘")
    out["fact_route"] = table_doc(r[WL["route"]], "fact_route", "1 件產品 × 1 次過站操作", ["Process_Record_ID"], ["08"], mins)
    out["fact_route"]["time_basis_zh"] = {
        "UNIT_OP": "單件作業：Duration_min 是這件產品實際占用設備的時間",
        "BATCH_SHARED": "批次共用：烘烤爐一批多件同時固化，Duration_min 是這件產品在爐時間，不是設備被這件產品獨占的時間；"
                        "設備占用請看 cure_batches.Oven_Occupied_min（一批只算一次，Equip_Busy_Count_Flag = 0）"}
    ou = {c: "dB" for c in ["IL_dB", "Limit_dB"]}
    ou.update(P_Ref_dBm="dBm", P_Out_dBm="dBm", X_In_Est_um="μm", Y_In_Est_um="μm", X_Out_Est_um="μm", Y_Out_Est_um="μm")
    out["fact_optical"] = table_doc(o[WL["optical"]], "fact_optical", "1 件產品 × 1 條迴路 × 1 次光學量測", ["Meas_ID"], ["09"], ou)
    # 每列固定的說明文字：先確認在 Excel 中確實是「同一階段只有一種值」，才收斂到 reference
    st = o[["Stage_Code", "Test_Type_Code", "Stage_ZH", "Limit_dB", "Limit_Type_ZH", "XY_Method_ZH"]].drop_duplicates()
    assert st.groupby(["Stage_Code", "Test_Type_Code"]).size().max() == 1, "同一量測階段有多種說明文字，不能收斂"
    lp_ref = o[["Loop_ID", "Loop_ZH", "Input_Fiber_Ch", "Output_Fiber_Ch"]].drop_duplicates().sort_values("Loop_ID")
    assert len(lp_ref) == 4 and o.Wavelength_nm.nunique() == 1 and o.Spec_Version.nunique() == 1
    out["fact_optical"]["reference"] = {
        "wavelength_nm": int(o.Wavelength_nm.iloc[0]), "spec_version": str(o.Spec_Version.iloc[0]),
        "stages": [{k: cell(v, "number" if k == "Limit_dB" else "string") for k, v in rr.items()}
                   for rr in st.sort_values(["Stage_Code", "Test_Type_Code"]).to_dict("records")],
        "loops": [dict(Loop_ID=a, Loop_ZH=b, Input_Fiber_Ch=int(c), Output_Fiber_Ch=int(d)) for a, b, c, d in lp_ref.itertuples(index=False)],
        "xy_note_zh": "X／Y 偏差是對準完成後以單向線掃描擬合峰值位置得到的「估計值」，不是精密位置實測；只有 ALIGN 階段有估計值，"
                      "固化後與最終測試沒有位置估計（空值＝此階段未估計，不是 0）。",
        "not_in_source_zh": "Excel V2 沒有波長掃描、偏振相依損耗（PDL）、回波損耗（RL）、溫濕度、UV 劑量與爐溫曲線、對準搜尋軌跡，網站不補造。",
    }
    lu = {c: "dB" for c in WL["loop"] if c.endswith("_dB")}
    out["fact_loop"] = table_doc(lp[WL["loop"]], "fact_loop", "1 件產品 × 1 條光學迴路（固化前後配對）", ["Loop_Key"], ["23"], lu)
    out["fact_loop"]["pairing_rule_zh"] = ("Delta_IL_Cure_dB = IL_PostCure_dB − IL_Align_Final_dB（同件同迴路；"
                                           "PostCure_Meas_ID 與 Align_Final_Meas_ID 是 fact_optical 的量測編號）。"
                                           "基準是「最後一次對準」，不是首次對準。")
    cb = T["24"][WL["cure_batches"]]
    out["cure_batches"] = table_doc(cb, "cure_batches", "1 個烘烤爐固化批次", ["Cure_Batch_ID"], ["24"],
                                    dict(Oven_Occupied_min="分鐘", Unit_Process_min_Sum="分鐘", Max_UV_Wait_min="分鐘"))
    out["materials"] = table_doc(T["06"][WL["materials"]], "materials", "1 個材料批次（材料名稱為虛構）", ["Material_Lot_ID"], ["06"])
    hr = q.loc[q.Hold_Review_ZH.notna(), ["Unit_ID", "Hold_Review_ZH"]]
    out["hold_review"] = table_doc(hr, "hold_review", "1 件有 E01 隔離複判紀錄的產品（自由文字，已人工審查）", ["Unit_ID"], ["11"])

    cal = T["12"]
    out["meta"] = {
        "schema_version": SCHEMA_VERSION, "data_version": DATA_VERSION,
        "disclaimer_zh": "本網站資料為依公開技術資料與明示假設建立之合成製程模擬資料，不是任何真實公司、設備或產線的資料。",
        "timezone_zh": "所有時間為模擬工廠當地時間，無時區；網站不依瀏覽器時區換算。",
        "period": {"start": str(pd.Timestamp(cal.Date.min()).date()), "end": str(pd.Timestamp(cal.Date.max()).date())},
        "phases": [dict(code=c, zh=z, workday_from=a, workday_to=b) for c, z, a, b in PHASES] +
                  [dict(code="E02_TRIAL", zh="ADH-B 材料試驗日", workday_from=15, workday_to=17)],
        "limitations": [dict(title=t, text=x, kind="LIMITATION") for t, x in LIMITATIONS] + MODEL_ASSUMPTIONS,
        "spec_limit_dB": float(cfg.loc[cfg.Param_Code == "IL_SPEC_MAX_DB", "Value_Num"].iloc[0]),
        "realign_limit_dB": float(cfg.loc[cfg.Param_Code == "ALIGN_REALIGN_LIMIT_DB", "Value_Num"].iloc[0]),
    }
    out["kpi_definitions"] = {"schema_version": SCHEMA_VERSION, "source_zh": "逐條對應工程資料夾 docs/KPI_CONTRACT.md", "kpis": KPI_DEFINITIONS}
    out["kpi_expected"] = {"schema_version": SCHEMA_VERSION, "source_zh": "複製自工程資料夾 docs/kpi_acceptance_expected.json（由 V2 Excel 唯讀計算）",
                           "source_md5": expected["meta"]["source_md5_before"], "results": expected["results"]}
    return out, hidden_codes, applied


# ---------------------------------------------------------------- 掃描
def scan(texts, hidden_codes, applied):
    fails, review = [], []
    pats = [(c, re.compile(re.escape(c))) for c in sorted(hidden_codes)] + [(n, re.compile(re.escape(n), re.I)) for n in INTERNAL_NAMES]
    pats += [("本機路徑", re.compile(r"[A-Za-z]:\\\\|/Users/|AppData")), ("電子郵件", re.compile(r"[\w.+-]+@[\w-]+\.[A-Za-z]{2,}"))]
    for fn, t in texts.items():
        for name, p in pats:
            if p.search(t):
                fails.append(f"{fn}: 命中禁止項目 {name}")
        for w in REVIEW_WORDS:
            n = t.count(w)
            if n:
                review.append(f"{fn}: 「{w}」出現 {n} 次（人工確認：只允許出現在第 3 層假設、第 4 層確認根因、說明文字）")
    ev = texts.get("events.json", "")
    for a in applied:
        if a["removed"] in ev:
            fails.append(f"events.json: 遮蔽失敗 {a['event']}.{a['field']}")
    return fails, review


# ---------------------------------------------------------------- 以輸出 JSON 重算驗收案例
def rows(doc):
    cols = [c["code"] for c in doc["columns"]]
    return pd.DataFrame(doc["rows"], columns=cols)


def acceptance(out, E):
    fu = rows(out["fact_unit"])
    sp = rows(out["spc_points"])
    sl = rows(out["spc_limits"]).set_index("Chart_ID")
    ed = rows(out["equip_daily"])
    res = []

    def chk(case, got, exp, tol):
        ok = (got is None and exp is None) or (got is not None and exp is not None and abs(float(got) - float(exp)) <= tol)
        res.append((case, got, exp, ok))

    def ratio(n, d):
        return (n / d) if d else None

    def bundle(m):
        x = fu[m]
        e7 = x.Entered_S07_Flag.sum(); s4 = x.Entered_S04_Flag.sum()
        return dict(units=len(x), fpy_n=x.First_Pass_Flag.sum(), fpy_d=e7, fpy=ratio(x.First_Pass_Flag.sum(), e7),
                    fy_n=x.Store_Flag.sum(), fy=ratio(x.Store_Flag.sum(), len(x)),
                    il1=x.U_IL_Align_First.mean(), ilL=x.U_IL_Align_Last.mean(), ilF=x.U_IL_Final_First.mean(),
                    re_n=x.Realign_Flag.sum(), re=ratio(x.Realign_Flag.sum(), s4), dil=x.U_DIL_Cure.mean())

    def cmp_bundle(tag, b, e):
        chk(f"{tag} 產品數", b["units"], e["units"], 0)
        chk(f"{tag} FPY 分子", b["fpy_n"], e["fpy"]["numerator"], 0)
        chk(f"{tag} FPY 分母", b["fpy_d"], e["fpy"]["denominator"], 0)
        chk(f"{tag} FPY", b["fpy"], e["fpy"]["value"], 1e-4)
        chk(f"{tag} 入庫良率", b["fy"], e["final_yield"]["value"], 1e-4)
        chk(f"{tag} 首次對準損耗", b["il1"], e["il_align_first"]["value"], 5e-4)
        chk(f"{tag} 最後一次對準損耗", b["ilL"], e["il_align_last"]["value"], 5e-4)
        chk(f"{tag} 最終首測損耗", b["ilF"], e["il_final_first"]["value"], 5e-4)
        chk(f"{tag} 重新對準率", b["re"], e["realign_rate"]["value"], 1e-4)
        chk(f"{tag} ΔIL_cure", b["dil"], e["dil_cure"]["value"], 5e-4)

    ALL = pd.Series(True, index=fu.index)
    cmp_bundle("AT-A01..A08", bundle(ALL), E["A01_all"])
    chk("AT-A13 重測產品", fu.Retest_Flag.sum(), E["A02_rowcount_trap"]["retest_units"], 0)
    for k, n in E["A06_status"]["hold_type"].items():
        chk(f"AT-A17 隔離類型 {k}", (fu.Hold_Type_Code == k).sum(), n, 0)
    chk("AT-A17 實際隔離", fu.Hold_Flag.sum(), E["A06_status"]["hold_flag_sum"], 0)
    chk("AT-A17 追溯範圍", fu.E01_Scope_Flag.sum(), E["A06_status"]["e01_scope"], 0)
    chk("AT-A18 Y 偏移旗標", fu.Align_Y_Shift_Obs_Flag.sum(), E["A06_status"]["y_shift_obs_units"], 0)
    c7 = E["A07_cycle_time"]
    chk("AT-A20 Cycle Time 平均", fu.Cycle_Time_hr.mean(), c7["all"]["mean"], 0.1)
    chk("AT-A20 Cycle Time 中位數", fu.Cycle_Time_hr.median(), c7["all"]["median"], 0.1)
    chk("AT-A20 Cycle Time P90", fu.Cycle_Time_hr.quantile(0.9), c7["p90_all"], 0.1)
    st = fu[fu.Status_Code == "STORED"].Cycle_Time_hr
    chk("AT-A21 入庫件 Cycle Time 中位數", st.median(), c7["stored"]["median"], 0.1)
    chk("AT-A22 UV 等待中位數", fu.UV_To_Cure_Wait_min.median(), c7["uv_wait"]["median"], 0.1)
    chk("AT-A22 UV 等待 > 120 分鐘", fu.Long_UV_Wait_Flag.sum(), c7["uv_wait_long_units"], 0)
    for e, v in E["A08_equipment"]["by_equipment"].items():
        x = ed[ed.Equipment_ID == e]
        chk(f"AT-A23 {e} 占用", x.Busy_min.sum(), v["Busy_min"], 0.1)
        chk(f"AT-A23 {e} 稼動率", ratio(x.Busy_min.sum(), x.Available_min.sum()), v["Utilization"], 1e-4)
    ov = ed[ed.Equipment_ID.str.startswith("OV")]
    chk("AT-A24 烘烤爐占用（批次）", ov.Busy_min.sum(), E["A08_equipment"]["oven_busy_from_batches"], 0.1)
    chk("AT-A24 陷阱值：產品在爐時間加總", ov.Unit_Process_min_Sum.sum(), E["A08_equipment"]["oven_naive_route_sum"], 0.1)
    for cid, v in E["A09_spc"]["charts"].items():
        p = sp[(sp.Chart_ID == cid) & (sp.SPC_Phase_Code == "MONITOR")]
        chk(f"AT-A27 {cid} UCL", sl.loc[cid, "UCL_dB"], v["UCL"], 5e-4)
        chk(f"AT-A27 {cid} 監控期訊號", p.Signal_Flag.sum(), v["monitor_signals"], 0)
        chk(f"AT-A27 {cid} CL", sl.loc[cid, "CL_dB"], v["CL"], 5e-4)
        chk(f"AT-A27 {cid} LCL", sl.loc[cid, "LCL_dB"], v["LCL"], 5e-4)
        chk(f"AT-A27 {cid} 基準樣本", sl.loc[cid, "Baseline_N"], v["baseline_n"], 0)
        chk(f"AT-A27 {cid} 監控期規則1", p.Rule1_Flag.sum(), v["monitor_rule1"], 0)
        chk(f"AT-A27 {cid} 監控期規則2", p.Rule2_Flag.sum(), v["monitor_rule2"], 0)
    # AT-A28：AL-03 管制圖依點日期所屬工作日分期的訊號數
    cal = rows(out["calendar"])
    wd = dict(zip(cal.Date, cal.Workday_Seq))
    a3 = sp[sp.Chart_ID == "SPC-AL03-ALIGN"].copy()
    a3["wd"] = a3.Point_Time.str[:10].map(wd)
    for key, n in E["A09_spc"]["al03_signals_by_point_phase"].items():
        lo, hi = [int(z) for z in re.search(r"\((\d+)-(\d+)\)", key).groups()]
        chk(f"AT-A28 AL-03 {key} 訊號", a3[(a3.wd >= lo) & (a3.wd <= hi)].Signal_Flag.sum(), n, 0)
    # AT-A14：ΔIL_cure 產品層標準差（樣本單位）
    chk("AT-A14 ΔIL_cure 產品層 SD", fu.U_DIL_Cure.dropna().std(ddof=1), E["A05_unit_vs_loop_mean"]["dil_unit_sd"], 5e-4)
    cmp_bundle("AT-D01", bundle(fu.Input_Date == "2026-07-08"), E["D01_input_0708"])
    cmp_bundle("AT-D02", bundle(fu.Input_Day_Seq.between(6, 10)), E["D02_input_wd6_10"])
    t = fu[(fu.First_Test_Date >= "2026-07-08") & (fu.First_Test_Date <= "2026-07-14")]
    chk("AT-D03 測試日口徑 FPY 分母", t.Entered_S07_Flag.sum(), E["D03_testdate_0708_0714"]["fpy"]["denominator"], 0)
    chk("AT-D03 測試日口徑 FPY", ratio(t.First_Pass_Flag.sum(), t.Entered_S07_Flag.sum()), E["D03_testdate_0708_0714"]["fpy"]["value"], 1e-4)
    for e, v in E["E01_by_aligner"].items():
        cmp_bundle(f"AT-E01 {e}", bundle(fu.Align_Equipment_ID == e), v)
    for key, v in E["E02_aligner_by_phase"].items():
        e, ph = key.split("|")
        a, b = [int(z) for z in re.search(r"\((\d+)-(\d+)\)", ph).groups()]
        m = (fu.Align_Equipment_ID == e) & fu.Input_Day_Seq.between(a, b)
        s = fu.loc[m, "U_IL_Align_First"].dropna()
        chk(f"AT-E02 {e} {ph} 件數", len(s), v["unit_first_align"]["n"], 0)
        chk(f"AT-E02 {e} {ph} 平均", s.mean(), v["unit_first_align"]["mean"], 5e-4)
        chk(f"AT-E02 {e} {ph} SD", s.std(ddof=1), v["unit_first_align"]["sd"], 5e-4)
        mA = m & (fu.Adhesive_Type == "ADH-A")
        chk(f"AT-E02 {e} {ph} FPY(ADH-A)", ratio(fu[mA].First_Pass_Flag.sum(), fu[mA].Entered_S07_Flag.sum()), v["fpy_adh_a_only"]["value"], 1e-4)
    for a in ["ADH-A", "ADH-B"]:
        m = fu.Input_Day_Seq.between(15, 17) & (fu.Adhesive_Type == a)
        s = fu.loc[m, "U_DIL_Cure"].dropna()
        v = E["M02_trial_wd15_17"][a]
        chk(f"AT-M02 {a} n", len(s), v["unit_dil"]["n"], 0)
        chk(f"AT-M02 {a} ΔIL_cure 產品平均", s.mean(), v["unit_dil"]["mean"], 5e-4)
        chk(f"AT-M02 {a} ΔIL_cure 產品 SD", s.std(ddof=1), v["unit_dil"]["sd"], 5e-4)
        chk(f"AT-M02 {a} 最後一次對準", fu.loc[m, "U_IL_Align_Last"].mean(), v["unit_last_align"]["mean"], 5e-4)
        chk(f"AT-M02 {a} FPY", ratio(fu[m].First_Pass_Flag.sum(), fu[m].Entered_S07_Flag.sum()), v["fpy"]["value"], 1e-4)
        for e, sv in v["by_aligner_unit_dil"].items():  # E02 分層：對準設備 × 黏著劑
            s2 = fu.loc[m & (fu.Align_Equipment_ID == e), "U_DIL_Cure"].dropna()
            chk(f"AT-M02 {a} × {e} n", len(s2), sv["n"], 0)
            chk(f"AT-M02 {a} × {e} ΔIL_cure 產品平均", s2.mean(), sv["mean"], 5e-4)
    m = (fu.Align_Equipment_ID == "AL-03") & fu.Input_Day_Seq.between(6, 10)
    cmp_bundle("AT-C01", bundle(m), E["C01_al03_wd6_10"])
    chk("AT-C01 Y 偏移旗標", fu[m].Align_Y_Shift_Obs_Flag.sum(), E["C01_al03_wd6_10"]["y_shift_obs_units"], 0)
    chk("AT-C01 CURE_SHIFT", (fu[m].First_Fail_Reason_Code == "CURE_SHIFT").sum(), E["C01_al03_wd6_10"]["cure_shift_fail_units"], 0)
    m = (fu.Align_Equipment_ID == "AL-03") & fu.Input_Day_Seq.between(14, 20) & (fu.Adhesive_Type == "ADH-A")
    cmp_bundle("AT-C02", bundle(m), E["C02_al03_wd14_20_adhA"])
    for e, v in E["C04_event_basis_adhA"].items():
        x = fu[(fu.Align_Equipment_ID == e) & (fu.First_Align_Start_Time >= "2026-07-20T08:00:00") &
               (fu.First_Test_Time <= "2026-07-28T17:00:00") & (fu.Adhesive_Type == "ADH-A")]
        chk(f"AT-C04 {e} 事件時點口徑分母", x.Entered_S07_Flag.sum(), v["denominator"], 0)
    return res


# ---------------------------------------------------------------- W2-1 明細層驗收（以輸出 JSON 對照 Excel）
def detail_checks(out, T):
    res = []

    def chk(cid, label, got, exp, tol=0):
        if isinstance(got, (bool, np.bool_)) or isinstance(exp, (bool, np.bool_)):
            ok = bool(got) == bool(exp)
        else:
            ok = got is not None and exp is not None and abs(float(got) - float(exp)) <= tol
        res.append(dict(id=cid, label=label, got=(bool(got) if isinstance(got, (bool, np.bool_)) else (None if got is None else float(got))),
                        exp=(bool(exp) if isinstance(exp, (bool, np.bool_)) else float(exp)), tol=tol, ok=bool(ok)))

    J = {k: rows(out[k]) for k in DETAIL_TABLES + ["fact_unit", "spc_points", "equip_daily", "equipment"]}
    rt, op, lp, cb, mt, hr, fu = (J[k] for k in ["fact_route", "fact_optical", "fact_loop", "cure_batches", "materials", "hold_review", "fact_unit"])
    src = {"fact_route": ("08", "route"), "fact_optical": ("09", "optical"), "fact_loop": ("23", "loop"),
           "cure_batches": ("24", "cure_batches"), "materials": ("06", "materials")}
    # D01 列數對帳、D02 主鍵唯一、D03 逐欄逐筆比對（JSON 值 ↔ Excel 原值）
    for t, (sh, wl) in src.items():
        x = J[t]
        pk = out[t]["primary_key"][0]
        chk("D01", f"{t} 列數 = Excel {sh} 列數", len(x), len(T[sh]))
        chk("D02", f"{t} 主鍵 {pk} 唯一且非空", x[pk].notna().all() and x[pk].is_unique, True)
        xs = T[sh][WL[wl]].sort_values(pk).reset_index(drop=True)
        types = {c["code"]: c["type"] for c in out[t]["columns"]}
        bad = 0
        for c in WL[wl]:
            a = [cell(v, types[c]) for v in xs[c]]
            b = x[c].tolist()
            for va, vb in zip(a, b):
                if va is None or vb is None or (isinstance(vb, float) and math.isnan(vb)):
                    bad += not ((va is None) and (vb is None or (isinstance(vb, float) and math.isnan(vb))))
                elif isinstance(va, float):
                    bad += abs(va - float(vb)) > 1e-12
                else:
                    bad += va != vb
        chk("D03", f"{t} 逐欄逐筆與 Excel 相同（{len(WL[wl])} 欄 × {len(x)} 列，不一致格數）", bad, 0)
    q = T["11"]
    chk("D01", "hold_review 列數 = Excel 11 Hold_Review_ZH 非空列數", len(hr), int(q.Hold_Review_ZH.notna().sum()))
    chk("D02", "hold_review 主鍵 Unit_ID 唯一", hr.Unit_ID.is_unique, True)
    # D04 外鍵完整性
    U, M, R, B = set(fu.Unit_ID), set(op.Meas_ID), set(rt.Process_Record_ID), set(cb.Cure_Batch_ID)
    E, L = set(J["equipment"].Equipment_ID), set(mt.Material_Lot_ID)
    fk = [("fact_route.Unit_ID → fact_unit", rt.Unit_ID, U), ("fact_optical.Unit_ID → fact_unit", op.Unit_ID, U),
          ("fact_optical.Process_Record_ID → fact_route", op.Process_Record_ID, R), ("fact_loop.Unit_ID → fact_unit", lp.Unit_ID, U),
          ("fact_route.Equipment_ID → equipment", rt.Equipment_ID, E), ("fact_optical.Test_Equipment_ID → equipment", op.Test_Equipment_ID, E),
          ("fact_route.Cure_Batch_ID → cure_batches", rt.Cure_Batch_ID.dropna(), B), ("fact_unit.Cure_Batch_ID → cure_batches", fu.Cure_Batch_ID.dropna(), B),
          ("fact_unit.PIC_Lot_ID → materials", fu.PIC_Lot_ID, L), ("fact_unit.FAU_Lot_ID → materials", fu.FAU_Lot_ID, L),
          ("fact_unit.ADH_Lot_ID → materials", fu.ADH_Lot_ID.dropna(), L), ("hold_review.Unit_ID → fact_unit", hr.Unit_ID, U),
          ("spc_points.Unit_ID → fact_unit", J["spc_points"].Unit_ID, U)]
    for c in ["Align_First_Meas_ID", "Align_Final_Meas_ID", "PostCure_Meas_ID", "Final_Meas_ID"]:
        fk.append((f"fact_loop.{c} → fact_optical", lp[c], M))
    for label, s, ref in fk:
        chk("D04", f"外鍵 {label}（缺漏筆數）", int((~s.isin(ref)).sum()), 0)
    # D05 量測階段與粒度
    g = op.groupby(["Unit_ID", "Stage_Code", "Test_Type_Code", "Attempt_No"]).Loop_ID.agg(["nunique", "size"])
    chk("D05", "每件 × 階段 × 量測類型 × 次數 剛好 4 條迴路各 1 筆（不符組數）", int(((g["nunique"] != 4) | (g["size"] != 4)).sum()), 0)
    for tt, flag, n in [("REALIGN", "Realign_Flag", 28), ("RETEST", "Retest_Flag", 27)]:
        x = op[op.Test_Type_Code == tt]
        chk("D05", f"{tt} 量測 {len(x)} 列 ＝ {x.Unit_ID.nunique()} 件 × 4 迴路（唯一產品數）", x.Unit_ID.nunique(), n)
        chk("D05", f"{tt} 量測的產品集合 = fact_unit.{flag} = 1 的產品集合", set(x.Unit_ID) == set(fu.Unit_ID[fu[flag] == 1]), True)
    chk("D05", "有光學量測的產品數（＝進入 S04 的產品）", op.Unit_ID.nunique(), int(fu.Entered_S04_Flag.sum()))
    chk("D05", "每件產品最後一次對準量測 = 4 筆", (op[(op.Stage_Code == "ALIGN") & (op.Last_Test_In_Stage_Flag == 1)].groupby("Unit_ID").size() != 4).sum(), 0)
    chk("D05", "XY 估計只存在於 ALIGN 階段（其他階段非空筆數）", int(op.loc[op.Stage_Code != "ALIGN", "Y_In_Est_um"].notna().sum()), 0)
    chk("D05", "ALIGN 階段 XY 估計空值筆數", int(op.loc[op.Stage_Code == "ALIGN", "Y_In_Est_um"].isna().sum()), 0)
    # D06 迴路固化配對
    om = op.set_index("Meas_ID")
    af, pc = om.loc[lp.Align_Final_Meas_ID], om.loc[lp.PostCure_Meas_ID]
    chk("D06", "配對量測：Align_Final 為 ALIGN 且是該階段最後一次", ((af.Stage_Code.values == "ALIGN") & (af.Last_Test_In_Stage_Flag.values == 1)).all(), True)
    chk("D06", "配對量測：PostCure 為 POST_CURE", (pc.Stage_Code.values == "POST_CURE").all(), True)
    chk("D06", "配對量測與迴路同件同迴路", ((af.Unit_ID.values == lp.Unit_ID.values) & (af.Loop_ID.values == lp.Loop_ID.values)
                                        & (pc.Unit_ID.values == lp.Unit_ID.values) & (pc.Loop_ID.values == lp.Loop_ID.values)).all(), True)
    chk("D06", "IL_Align_Final_dB = 配對量測 IL_dB（最大差）", float(np.abs(af.IL_dB.values - lp.IL_Align_Final_dB.values).max()), 0, 1e-9)
    chk("D06", "IL_PostCure_dB = 配對量測 IL_dB（最大差）", float(np.abs(pc.IL_dB.values - lp.IL_PostCure_dB.values).max()), 0, 1e-9)
    chk("D06", "ΔIL_cure = PostCure − Align_Final（最大差，Excel 3 位小數）",
        float(np.abs(lp.IL_PostCure_dB - lp.IL_Align_Final_dB - lp.Delta_IL_Cure_dB).max()), 0, 1.5e-3)
    fud = fu.set_index("Unit_ID")
    chk("D06", "fact_unit.U_DIL_Cure = 四迴路 ΔIL_cure 平均（最大差）",
        float((lp.groupby("Unit_ID").Delta_IL_Cure_dB.mean() - fud.U_DIL_Cure.dropna()).abs().max()), 0, 1e-9)
    la = op[(op.Stage_Code == "ALIGN") & (op.Last_Test_In_Stage_Flag == 1)].groupby("Unit_ID").IL_dB.mean()
    chk("D06", "fact_unit.U_IL_Align_Last = 最後一次對準四迴路平均（最大差）", float((la - fud.U_IL_Align_Last.dropna()).abs().max()), 0, 1e-9)
    # D07 固化批次與批次共用時間
    cnt = fu.dropna(subset=["Cure_Batch_ID"]).groupby("Cure_Batch_ID").size()
    cbi = cb.set_index("Cure_Batch_ID")
    chk("D07", "Batch_Units = fact_unit 該批產品數（不符批數）", int((cnt.reindex(cbi.index).fillna(0) != cbi.Batch_Units).sum()), 0)
    for a, col in [("ADH-A", "ADH_A_Units"), ("ADH-B", "ADH_B_Units")]:
        c2 = fu[fu.Adhesive_Type == a].dropna(subset=["Cure_Batch_ID"]).groupby("Cure_Batch_ID").size().reindex(cbi.index).fillna(0)
        chk("D07", f"{col} = 該批 {a} 產品數（不符批數）", int((c2 != cbi[col]).sum()), 0)
    th = rt[rt.Operation_Code == "THERMAL_CURE"]
    chk("D07", "THERMAL_CURE 全部標為 BATCH_SHARED 且不計入設備工時", ((th.Time_Basis_Code == "BATCH_SHARED") & (th.Equip_Busy_Count_Flag == 0)).all(), True)
    chk("D07", "BATCH_SHARED 只出現在 THERMAL_CURE", set(rt.Operation_Code[rt.Time_Basis_Code == "BATCH_SHARED"]) == {"THERMAL_CURE"}, True)
    tj = th.join(cbi[["Batch_Start_Time", "Batch_End_Time", "Cure_Oven_ID"]], on="Cure_Batch_ID")
    chk("D07", "THERMAL_CURE 開始／結束時間 = 所屬批次時間、設備 = 所屬烘烤爐（不符筆數）",
        int(((tj.Start_Time != tj.Batch_Start_Time) | (tj.End_Time != tj.Batch_End_Time) | (tj.Equipment_ID != tj.Cure_Oven_ID)).sum()), 0)
    ed = J["equip_daily"]
    chk("D07", "烘烤爐占用 = Σ批次 Oven_Occupied_min（一批算一次）", cb.Oven_Occupied_min.sum(), ed[ed.Equipment_ID.str.startswith("OV")].Busy_min.sum(), 0.1)
    chk("D07", "陷阱值：Σ產品在爐時間 = Σ批次 Unit_Process_min_Sum", th.Duration_min.sum(), cb.Unit_Process_min_Sum.sum(), 0.1)
    # D08 產品路徑
    chk("D08", "每件產品都有 S01 來料檢驗與 S08 品質處置（缺少件數）",
        len(U - set(rt.Unit_ID[rt.Operation_Code == "IQC"])) + len(U - set(rt.Unit_ID[rt.Operation_Code == "DISPOSITION"])), 0)
    rej = set(fu.Unit_ID[fu.Entered_S04_Flag == 0])
    chk("D08", "前段判退產品數（未進入 S04）", len(rej), 14)
    chk("D08", "前段判退產品沒有光學量測與 S04–S07 過站", len(rej & set(op.Unit_ID)) + len(rej & set(rt.Unit_ID[rt.Station_ID.isin(["S04", "S05", "S06", "S07"])])), 0)
    chk("D08", "前段判退產品 Entered_S07_Flag = 0 且 Final_Quality = NOT_TESTED（不符件數）",
        int(((fu.Entered_S04_Flag == 0) & ~((fu.Entered_S07_Flag == 0) & (fu.Final_Quality_Code == "NOT_TESTED"))).sum()), 0)
    chk("D08", "Retest_Count 對未進入 S07 的產品記為 0（網站須顯示「不適用」，不可顯示「0 次」）",
        int(((fu.Entered_S07_Flag == 0) & (fu.Retest_Count == 0)).sum()), 14)
    chk("D08", "FINAL_RETEST 過站的產品 = Retest_Flag 產品", set(rt.Unit_ID[rt.Operation_Code == "FINAL_RETEST"]) == set(fu.Unit_ID[fu.Retest_Flag == 1]), True)
    chk("D08", "REALIGN 過站的產品 = Realign_Flag 產品", set(rt.Unit_ID[rt.Operation_Code == "REALIGN"]) == set(fu.Unit_ID[fu.Realign_Flag == 1]), True)
    # D09 SPC 管制點 → 量測（推導規則；Excel 管制點沒有直接的 Meas_ID）
    sp = J["spc_points"]
    last = op[(op.Stage_Code == "ALIGN") & (op.Last_Test_In_Stage_Flag == 1)].groupby("Unit_ID").agg(v=("IL_dB", "mean"), t=("Meas_Time", "max"))
    pcm = op[op.Stage_Code == "POST_CURE"].groupby("Unit_ID").Meas_Time.max()
    dl = lp.groupby("Unit_ID").Delta_IL_Cure_dB.mean()
    a = sp[sp.Source_Stage_Code == "ALIGN"].join(last, on="Unit_ID")
    d = sp[sp.Source_Stage_Code == "POST_CURE"].join(dl.rename("v"), on="Unit_ID").join(pcm.rename("t"), on="Unit_ID")
    chk("D09", f"AL 管制點（{len(a)} 點）值 = 該件最後一次對準 4 迴路平均（最大差）", float((a.Value_dB - a.v).abs().max()), 0, 1e-4)
    chk("D09", "AL 管制點時間 = 最後一次對準量測時間（不符點數）", int((a.Point_Time != a.t).sum()), 0)
    chk("D09", f"DILCURE 管制點（{len(d)} 點）值 = 該件四迴路 ΔIL_cure 平均（最大差）", float((d.Value_dB - d.v).abs().max()), 0, 1e-4)
    chk("D09", "DILCURE 管制點時間 = 固化後量測時間（不符點數）", int((d.Point_Time != d.t).sum()), 0)
    chk("D09", "每件產品在每張管制圖最多 1 點", int(sp.groupby(["Chart_ID", "Unit_ID"]).size().max()), 1)
    return res


# ---------------------------------------------------------------- 主程式
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source-dir", default=str(DEFAULT_SRC))
    a = ap.parse_args()
    src = Path(a.source_dir)
    xlsx = src / XLSX_NAME
    if not xlsx.exists():
        sys.exit(f"找不到來源 Excel：{XLSX_NAME}（請以 --source-dir 指定工程資料夾）")
    h0 = md5(xlsx)
    if h0 != PINNED_MD5:
        sys.exit(f"來源 Excel MD5 {h0} 與定版值不同；請先完成改版流程再匯出。")
    expected = json.loads((src / EXPECTED_JSON).read_text(encoding="utf-8"))
    T = load_sheets(xlsx)
    out, hidden_codes, applied = build(T, expected)

    texts = {f"{k}.json": dumps(v) for k, v in out.items()}
    fails, review = scan(texts, hidden_codes, applied)
    acc = acceptance(out, expected["results"])
    bad = [x for x in acc if not x[3]]
    for c, got, exp, ok in bad:
        fails.append(f"驗收不符：{c} 計算 {got} ≠ 預期 {exp}")
    det = detail_checks(out, T)
    dbad = [x for x in det if not x["ok"]]
    for x in dbad:
        fails.append(f"明細驗收不符：{x['id']} {x['label']}：{x['got']} ≠ {x['exp']}")
    if md5(xlsx) != h0:
        fails.append("來源 Excel 在匯出期間被改變")

    print(f"驗收案例：{len(acc) - len(bad)} / {len(acc)} 通過")
    print(f"明細層驗收（W2-1）：{len(det) - len(dbad)} / {len(det)} 通過")
    for x in review:
        print("  [人工確認] " + x)
    if fails:
        print("匯出中止（未寫入任何檔案）：")
        for f in fails:
            print("  ✕ " + f)
        sys.exit(1)

    manifest = {
        "schema_version": SCHEMA_VERSION, "data_version": DATA_VERSION, "exporter_version": EXPORTER_VERSION,
        "generated_at": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
        "source": {"workbook": XLSX_NAME, "md5": h0},
        "files": [], "checks": {
            "forbidden_scan": "PASS", "redactions": [dict(event=x["event"], field=x["field"], reason=x["reason"]) for x in applied],
            # 人工確認清單只印在主控台，不寫入公開 manifest（避免把關鍵字與出現位置公開成「提示」）
            "acceptance": {"passed": len(acc) - len(bad), "total": len(acc)},
            "detail_acceptance": {"passed": len(det) - len(dbad), "total": len(det)}, "manual_review_items": len(review)}}
    tmp = Path(tempfile.mkdtemp(prefix="fau_export_"))
    try:
        for fn, t in sorted(texts.items()):
            b = t.encode("utf-8")
            (tmp / fn).write_bytes(b)
            obj = out[fn[:-5]]
            seq = next((obj[k] for k in ("rows", "events", "stations", "kpis") if k in obj), None)
            n = len(seq) if seq is not None else None  # meta、kpi_expected 不是資料表，列數記為 null
            manifest["files"].append(dict(name=fn, rows=n, bytes=len(b), sha256=hashlib.sha256(b).hexdigest()))
        (tmp / "manifest.json").write_bytes(json.dumps(manifest, ensure_ascii=False, indent=1).encode("utf-8"))
        OUT.mkdir(parents=True, exist_ok=True)
        for f in OUT.glob("*.json"):
            f.unlink()
        for f in tmp.iterdir():
            shutil.copy2(f, OUT / f.name)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    # 明細驗收逐項結果：本機紀錄（audit/ 不隨發布）
    (SITE / "audit").mkdir(exist_ok=True)
    (SITE / "audit" / "W2_1_DETAIL_EXPORT_CHECKS.json").write_text(json.dumps(
        {"generated_at": manifest["generated_at"], "exporter_version": EXPORTER_VERSION, "source_md5": h0,
         "passed": len(det) - len(dbad), "total": len(det), "results": det}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"已輸出 {len(texts) + 1} 個檔案到 assets/data/（總計 {sum(x['bytes'] for x in manifest['files']) / 1e6:.2f} MB）")
    print("遮蔽：" + "、".join(f"{x['event']}.{x['field']}" for x in applied))


if __name__ == "__main__":
    main()
