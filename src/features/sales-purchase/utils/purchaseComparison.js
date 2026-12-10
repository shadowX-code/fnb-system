import { monthLabel, percentageChange } from "./analytics.js";

const periodKey = (year, month) => year * 12 + month - 1;
const sum = (values) => values.reduce((total, value) => total + value, 0);
const average = (values) => values.length ? sum(values) / values.length : null;
const change = (current, baseline) => current !== null && baseline > 0
  ? percentageChange(current, baseline)
  : null;

export const comparisonModes = ["Previous Month", "Previous Year", "3-Month Average"];

export function purchasePeriodLabel({ year, month }) {
  return `${monthLabel(month)} ${year}`;
}

function baselineFor(key, mode, getAmount, periods) {
  const offsets = mode === "Previous Year" ? [12] : mode === "Previous Month" ? [1] : [3, 2, 1];
  const keys = offsets.map((offset) => key - offset);
  const values = keys.map(getAmount).filter((value) => value !== null);
  const labels = keys.map((period) => purchasePeriodLabel(periods.get(period)));
  return {
    amount: values.length === keys.length ? average(values) : null,
    recorded: values.length,
    expected: keys.length,
    period: labels.length === 1 ? labels[0] : `${labels[0]} – ${labels.at(-1)}`,
  };
}

function comparisonStatus(amount, baseline, delta, salesChange, mode) {
  if (amount === null) return { status: "empty", label: "Purchase missing", reason: "No saved purchase record" };
  if (delta === null) return {
    status: "empty",
    label: "Comparison unavailable",
    reason: baseline.amount === null ? "The baseline is missing purchase records" : "The recorded baseline is non-positive",
  };
  const limit = mode === "3-Month Average" ? 25 : 50;
  if (delta > limit) {
    const salesBacked = salesChange !== null && salesChange >= 5;
    const highRisk = mode !== "3-Month Average" && salesChange !== null && !salesBacked;
    return {
      status: highRisk ? "danger" : "warning",
      label: highRisk ? "High Risk" : salesBacked ? "Moderate" : "Warning",
      className: highRisk ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700",
      reason: `More than ${limit}% above the ${mode.toLowerCase()} baseline`,
    };
  }
  return {
    status: "normal",
    label: delta < 0 && mode === "3-Month Average" ? "Below Avg" : "Normal",
    reason: "Within the purchase review threshold",
  };
}

export function buildPurchaseComparison(dataset, mode) {
  const periods = new Map();
  const suppliers = new Map();
  const categories = new Map();

  function addAmount(rows, key, row, monthKey, amount) {
    if (!rows.has(key)) rows.set(key, { ...row, id: key, amounts: new Map() });
    const entry = rows.get(key);
    entry.amounts.set(monthKey, (entry.amounts.get(monthKey) ?? 0) + amount);
    return entry;
  }

  for (const period of dataset.months) {
    const key = periodKey(period.year, period.month);
    periods.set(key, period);
    for (const item of period.purchases) {
      const supplierId = item.supplierId ?? "unknown-supplier";
      const categoryId = item.categoryId ?? `name:${item.categoryName}`;
      const supplier = { name: item.supplierName, type: "supplier" };
      const category = addAmount(categories, categoryId, {
        name: item.categoryName, type: "category", suppliers: new Map(),
      }, key, item.amount);
      const supplierTotal = addAmount(suppliers, supplierId, { ...supplier, categoryNames: new Set() }, key, item.amount);
      if (period.year === dataset.year) supplierTotal.categoryNames.add(item.categoryName);
      addAmount(category.suppliers, JSON.stringify([categoryId, supplierId]), {
        ...supplier, categoryName: item.categoryName,
      }, key, item.amount);
    }
  }

  const getSales = (key) => periods.get(key).netSales;
  const currentPeriods = dataset.months.filter((period) => period.year === dataset.year &&
    (period.netSales !== null || period.totalPurchase !== null));
  const purchasePeriods = currentPeriods.filter((period) => period.totalPurchase !== null);

  function analyze(period, getAmount) {
    const key = periodKey(period.year, period.month);
    const amount = getAmount(key);
    const baseline = baselineFor(key, mode, getAmount, periods);
    const salesBaseline = baselineFor(key, mode, getSales, periods);
    const delta = change(amount, baseline.amount);
    const salesChange = change(period.netSales, salesBaseline.amount);
    return {
      amount, baseline, change: delta, salesBaseline, salesChange,
      previousMonthSalesChange: change(period.netSales, getSales(key - 1)),
      currentNetSales: period.netSales,
      ...comparisonStatus(amount, baseline, delta, salesChange, mode),
    };
  }

  const months = currentPeriods.map((period) => {
    const matched = period.netSales !== null && period.totalPurchase !== null;
    return {
      ...period,
      matched,
      ratio: matched && period.netSales > 0 ? period.totalPurchase / period.netSales * 100 : null,
      grossProfit: matched ? period.netSales - period.totalPurchase : null,
      analysis: analyze(period, (key) => periods.get(key).totalPurchase),
    };
  });
  const matched = months.filter((period) => period.matched);
  const matchedSales = sum(matched.map((period) => period.netSales));
  const matchedPurchase = sum(matched.map((period) => period.totalPurchase));
  const visibleMonth = months.at(-1)?.month;
  const totalPurchase = purchasePeriods.length ? sum(purchasePeriods.map((period) => period.totalPurchase)) : null;
  const netSales = months.map((period) => period.netSales).filter((amount) => amount !== null);

  function decorate(row) {
    const getAmount = (key) => row.amounts.get(key) ?? null;
    const cells = months.map((period) => {
      const analysis = analyze(period, getAmount);
      const sharePercent = row.type === "supplier" && analysis.amount !== null && period.totalPurchase > 0
        ? analysis.amount / period.totalPurchase * 100 : null;
      return { period, analysis, sharePercent };
    });
    const recorded = cells.filter((cell) => cell.analysis.amount !== null);
    const comparable = recorded.filter((cell) => cell.analysis.change !== null);
    const baselineTotal = sum(comparable.map((cell) => cell.analysis.baseline.amount));
    const periodChange = change(sum(comparable.map((cell) => cell.analysis.amount)), baselineTotal);
    const amounts = recorded.map((cell) => cell.analysis.amount);
    const current = cells.at(-1);
    return {
      id: row.id, name: row.name, type: row.type, cells,
      categoryName: row.categoryName ?? [...(row.categoryNames ?? [])].sort().join(", "),
      total: amounts.length ? sum(amounts) : null,
      average: average(amounts),
      recorded: recorded.length,
      compared: comparable.length,
      baselineTotal: comparable.length ? baselineTotal : null,
      periodChange,
      hasWarning: cells.some(({ analysis }) => ["warning", "danger"].includes(analysis.status)),
      currentAmount: current?.analysis.amount ?? null,
      sharePercent: current?.sharePercent ?? null,
    };
  }

  const byName = (a, b) => a.name.localeCompare(b.name);
  const supplierRows = [...suppliers.values()].map(decorate).sort(byName);
  const categoryRows = [...categories.values()].map((category) => ({
    ...decorate(category),
    suppliers: [...category.suppliers.values()].map(decorate).sort(byName),
  })).sort(byName);

  const recordedSuppliers = supplierRows.filter((row) => row.recorded);
  const supplierCells = recordedSuppliers.flatMap((row) => row.cells.map((cell) => ({ ...cell, row })));
  const biggestIncrease = supplierCells.filter(({ analysis }) => analysis.change > 0)
    .sort((a, b) => b.analysis.change - a.analysis.change)[0];
  const stableScores = recordedSuppliers
    .filter((row) => purchasePeriods.length >= 2 && row.recorded === purchasePeriods.length && row.average > 0)
    .map((row) => ({
      row,
      score: average(row.cells.filter(({ analysis }) => analysis.amount !== null)
        .map(({ analysis }) => Math.abs(analysis.amount - row.average))) / row.average,
    }))
    .sort((a, b) => a.score - b.score);
  const stableSupplier = stableScores.length >= 2 ? stableScores[0].row : null;
  const topSuppliers = recordedSuppliers.filter((row) => row.total > 0)
    .sort((a, b) => b.total - a.total).slice(0, 5);
  const top3 = recordedSuppliers.filter((row) => row.currentAmount > 0)
    .sort((a, b) => b.currentAmount - a.currentAmount).slice(0, 3);
  const latestPurchase = months.at(-1)?.totalPurchase;
  const top3Share = top3.length === 3 && latestPurchase > 0
    ? sum(top3.map((row) => row.currentAmount)) / latestPurchase * 100 : null;

  return {
    months, supplierRows, categoryRows, biggestIncrease, stableSupplier, topSuppliers, top3Share,
    currentMonth: visibleMonth,
    period: currentPeriods.length
      ? `${purchasePeriodLabel(currentPeriods[0])}${currentPeriods.length > 1 ? ` – ${purchasePeriodLabel(currentPeriods.at(-1))}` : ""}`
      : String(dataset.year),
    purchaseCoverage: purchasePeriods.length,
    totalPurchase,
    averagePurchase: purchasePeriods.length ? totalPurchase / purchasePeriods.length : null,
    totalSales: netSales.length ? sum(netSales) : null,
    averageSales: average(netSales),
    matchedCount: matched.length,
    matchedSales,
    matchedPurchase,
    periodRatio: matchedSales > 0 ? matchedPurchase / matchedSales * 100 : null,
    grossProfit: matched.length ? matchedSales - matchedPurchase : null,
    categoryTrend: categoryRows.filter((row) => row.total > 0).sort((a, b) => b.total - a.total).slice(0, 5),
    warningCells: supplierCells.filter(({ analysis }) => ["warning", "danger"].includes(analysis.status))
      .sort((a, b) => b.analysis.change - a.analysis.change),
  };
}
