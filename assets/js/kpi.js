// KPI 計算（瀏覽器端）：逐條對應工程資料夾 docs/KPI_CONTRACT.md
// 規則：比率＝分子和 ÷ 分母和；分母 0 回傳 null（顯示「不適用」）；件數只用 fact_unit；
//       損耗用每件四迴路平均的推導欄（U_*），因每件剛好 4 迴路，平均與迴路平均相同（AT-A14）。

export const sum = (a, f) => a.reduce((s, x) => s + (f ? f(x) : x || 0), 0);
export const vals = (a, col) => a.map((x) => x[col]).filter((v) => v != null && isFinite(v));
export const mean = (v) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : null);
export function sd(v) {
  if (v.length < 2) return null;
  const m = mean(v);
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
}
// 與 pandas quantile（線性內插）相同
export function quantile(v, q) {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
export const median = (v) => quantile(v, 0.5);
export const ratio = (n, d) => ({ numerator: n, denominator: d, value: d ? n / d : null });

// K02 FPY
export const fpy = (u) => ratio(sum(u, (x) => x.First_Pass_Flag || 0), sum(u, (x) => x.Entered_S07_Flag || 0));
// K03 最終入庫良率（分母＝全部投入）
export const finalYield = (u) => ratio(sum(u, (x) => x.Store_Flag || 0), u.length);
// K04 確認重測率
export const retestRate = (u) => ratio(sum(u, (x) => x.Retest_Flag || 0), sum(u, (x) => x.Entered_S07_Flag || 0));
// K08 重新對準率（唯一產品）
export const realignRate = (u) => ratio(sum(u, (x) => x.Realign_Flag || 0), sum(u, (x) => x.Entered_S04_Flag || 0));
// K05/K06/K07/K09
export const meanOf = (u, col) => mean(vals(u, col));

export function bundle(u) {
  return {
    units: u.length, fpy: fpy(u), finalYield: finalYield(u), retest: retestRate(u), realign: realignRate(u),
    ilFirst: meanOf(u, "U_IL_Align_First"), ilLast: meanOf(u, "U_IL_Align_Last"),
    ilFinal: meanOf(u, "U_IL_Final_First"), dil: meanOf(u, "U_DIL_Cure"),
  };
}

// ---------- 篩選（產品中心；與 DATA_MODEL_SPEC §4.1 相同） ----------
// f = { basis: "INPUT_DATE" | "FIRST_TEST_DATE", from, to, aligner: "ALL"|"AL-01"|…|"NONE", adhesive: "ALL"|"ADH-A"|"ADH-B", days: [a,b] | null }
export function selectUnits(units, f) {
  const df = f.basis === "FIRST_TEST_DATE" ? "First_Test_Date" : "Input_Date";
  return units.filter((x) => {
    if (f.from || f.to) {
      const d = x[df];
      if (d == null) return false;
      if (f.from && d < f.from) return false;
      if (f.to && d > f.to) return false;
    }
    if (f.aligner && f.aligner !== "ALL") {
      if (f.aligner === "NONE" ? x.Align_Equipment_ID != null : x.Align_Equipment_ID !== f.aligner) return false;
    }
    if (f.adhesive && f.adhesive !== "ALL" && x.Adhesive_Type !== f.adhesive) return false;
    if (f.days && (x.Input_Day_Seq < f.days[0] || x.Input_Day_Seq > f.days[1])) return false;
    return true;
  });
}

export const byDays = (u, a, b) => u.filter((x) => x.Input_Day_Seq >= a && x.Input_Day_Seq <= b);
export const by = (u, col, v) => u.filter((x) => x[col] === v);

export function groupCount(u, col) {
  const m = new Map();
  for (const x of u) m.set(x[col], (m.get(x[col]) || 0) + 1);
  return m;
}
