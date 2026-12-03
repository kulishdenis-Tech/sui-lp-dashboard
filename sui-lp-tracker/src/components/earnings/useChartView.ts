import { useState } from "react";

export type ChartView = "networth" | "earnings";
const KEY = "suilp.chartView";

/** Which overview chart is shown (Net worth history or Daily earnings); remembered per browser. */
export function useChartView(): [ChartView, (v: ChartView) => void] {
  const [view, setView] = useState<ChartView>(() => {
    try {
      return localStorage.getItem(KEY) === "earnings" ? "earnings" : "networth";
    } catch {
      return "networth";
    }
  });
  const set = (v: ChartView) => {
    setView(v);
    try {
      localStorage.setItem(KEY, v);
    } catch {
      /* private mode: keep in memory only */
    }
  };
  return [view, set];
}

