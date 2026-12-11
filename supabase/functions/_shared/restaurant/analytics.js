const months = [
  { value: 1, label: "Jan" },
  { value: 2, label: "Feb" },
  { value: 3, label: "Mar" },
  { value: 4, label: "Apr" },
  { value: 5, label: "May" },
  { value: 6, label: "Jun" },
  { value: 7, label: "Jul" },
  { value: 8, label: "Aug" },
  { value: 9, label: "Sep" },
  { value: 10, label: "Oct" },
  { value: 11, label: "Nov" },
  { value: 12, label: "Dec" },
];

export function toCurrency(value) {
  return new Intl.NumberFormat("en-MY", {
    style: "currency",
    currency: "MYR",
    maximumFractionDigits: Math.abs(Number(value || 0)) < 100 ? 2 : 0,
  }).format(Number(value) || 0);
}

export function toSignedCurrency(value) {
  const amount = Number(value) || 0;
  if (amount < 0) return `(${toCurrency(Math.abs(amount))})`;
  return toCurrency(amount);
}

export function toPercent(value, digits = 1) {
  if (!Number.isFinite(value)) return "0.0%";
  return `${value.toFixed(digits)}%`;
}

export function monthLabel(month) {
  return months.find((item) => item.value === Number(month))?.label ?? "";
}

function toPeriodKey(month, year) {
  return `${Number(year)}-${String(Number(month)).padStart(2, "0")}`;
}

export function getOutletTaxConfig(configs = [], outletId, month, year, taxType = "SST") {
  const period = toPeriodKey(month, year);
  const matches = configs
    .filter((config) => config.outlet_id === outletId && config.tax_type === taxType)
    .filter((config) => config.effective_from <= period)
    .filter((config) => !config.effective_until || config.effective_until >= period)
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));

  const config = matches[0];
  if (!config) {
    return {
      enabled: false,
      rate: 0,
      effective_from: null,
      effective_until: null,
      tax_type: taxType,
      missing: true,
    };
  }

  return {
    ...config,
    enabled: Boolean(config.enabled),
    rate: Number(config.rate) || 0,
    missing: false,
  };
}

export function getPreviousPeriod(month, year) {
  if (Number(month) === 1) return { month: 12, year: Number(year) - 1 };
  return { month: Number(month) - 1, year: Number(year) };
}

export function sumAmount(records) {
  return records.reduce((total, record) => total + Number(record.amount || 0), 0);
}

export function sumAbsoluteAmount(records) {
  return records.reduce((total, record) => total + Math.abs(Number(record.amount || 0)), 0);
}

export function percentageChange(current, previous) {
  if (!previous) return current ? 100 : 0;
  return ((current - previous) / previous) * 100;
}

export function recordedPercentageChange(current, baseline) {
  return Number.isFinite(current) && Number.isFinite(baseline) && baseline > 0
    ? percentageChange(current, baseline)
    : null;
}

export function purchaseRatio(netSales, purchases) {
  return Number.isFinite(netSales) && netSales > 0 && Number.isFinite(purchases)
    ? (purchases / netSales) * 100
    : null;
}

export function getSalesRecords(records, outletId, month, year) {
  return records.filter(
    (record) =>
      record.outlet_id === outletId &&
      record.month === month &&
      record.year === year,
  );
}

export function getSalesBreakdown(records, channels, outletId, month, year) {
  const periodRecords = getSalesRecords(records, outletId, month, year);
  const getType = (channelId) => channels.find((channel) => channel.id === channelId)?.type ?? "channel";
  const grossSales = sumAmount(periodRecords.filter((record) => getType(record.channel_id) === "channel"));
  const adjustmentTotal = sumAbsoluteAmount(periodRecords.filter((record) => getType(record.channel_id) === "adjustment"));
  const netSales = grossSales - adjustmentTotal;

  return {
    grossSales,
    adjustmentTotal,
    totalDeduction: adjustmentTotal,
    netSales,
  };
}

export function getNetSales(records, outletId, month, year, channels = []) {
  return getSalesBreakdown(records, channels, outletId, month, year).netSales;
}

export function getPurchaseTotal(records, outletId, month, year) {
  return sumAmount(
    records.filter((record) => record.outlet_id === outletId && record.month === month && record.year === year),
  );
}

export function recordedMonthlyFinance({ salesRecords, salesChannels = [], purchaseRecords, outletId, month, year }) {
  const sales = getSalesRecords(salesRecords, outletId, month, year);
  const purchases = getSalesRecords(purchaseRecords, outletId, month, year);
  const netSales = sales.length ? getNetSales(sales, outletId, month, year, salesChannels) : null;
  const totalPurchase = purchases.length ? sumAmount(purchases) : null;
  return {
    netSales,
    totalPurchase,
    cogsMargin: purchaseRatio(netSales, totalPurchase),
    grossProfitEstimate: netSales !== null && totalPurchase !== null ? netSales - totalPurchase : null,
  };
}

export function getMonthlyPurchaseEfficiency(input) {
  const { month, year } = input;
  const current = recordedMonthlyFinance(input);
  const previous = recordedMonthlyFinance({ ...input, ...getPreviousPeriod(month, year) });
  return {
    month, year,
    ...current,
    previousNetSales: previous.netSales,
    previousPurchase: previous.totalPurchase,
    salesChange: recordedPercentageChange(current.netSales, previous.netSales),
    purchaseChange: recordedPercentageChange(current.totalPurchase, previous.totalPurchase),
  };
}

export function getCogsStatus(cogsMargin) {
  if (cogsMargin === null || cogsMargin === undefined || !Number.isFinite(cogsMargin)) {
    return { label: "-", tone: "neutral", severity: "empty", priority: "low" };
  }
  if (cogsMargin > 50) return { label: "Urgent Review", tone: "danger", severity: "critical", priority: "critical" };
  if (cogsMargin > 45) return { label: "Critical", tone: "danger", severity: "critical", priority: "critical" };
  if (cogsMargin > 40) return { label: "High Risk", tone: "danger", severity: "high", priority: "high" };
  if (cogsMargin > 35) return { label: "Watch", tone: "warning", severity: "medium", priority: "medium" };
  return { label: "Healthy", tone: "success", severity: "low", priority: "low" };
}

export function getSupplierPurchaseAmount(records, outletId, supplierId, month, year) {
  return sumAmount(
    records.filter(
      (record) =>
        record.outlet_id === outletId &&
        record.supplier_id === supplierId &&
        record.month === month &&
        record.year === year,
    ),
  );
}

function recordedSupplierPurchase(records, outletId, supplierId, { month, year }) {
  const entries = getSalesRecords(records, outletId, month, year).filter(({ supplier_id }) => supplier_id === supplierId);
  return entries.length ? sumAmount(entries) : null;
}

export function getPurchaseRowAnalysis({ row, purchaseRecords, salesRecords, salesChannels = [], outletId, month, year, salesChange }) {
  const currentAmount = row.amount === "" || row.amount == null ? null : Number(row.amount);
  let previous = { month, year };
  const amounts = Array.from({ length: 3 }, () => {
    previous = getPreviousPeriod(previous.month, previous.year);
    return recordedSupplierPurchase(purchaseRecords, outletId, row.supplier_id, previous);
  });
  const previousAmount = amounts[0];
  const threeMonthAverage = amounts.every(Number.isFinite) ? amounts.reduce((sum, value) => sum + value, 0) / amounts.length : null;
  const changePercent = recordedPercentageChange(currentAmount, previousAmount);
  const averageChangePercent = recordedPercentageChange(currentAmount, threeMonthAverage);
  const salesDelta = salesChange === undefined
    ? getMonthlyPurchaseEfficiency({ salesRecords, salesChannels, purchaseRecords, outletId, month, year }).salesChange
    : salesChange;
  const evidence = { previousAmount, threeMonthAverage, changePercent, averageChangePercent };

  if (currentAmount === null) return { ...evidence, status: "Missing", severity: "missing", reason: "Amount is blank" };
  if (changePercent > 50) {
    const highRisk = salesDelta !== null && salesDelta < 5;
    return {
      ...evidence, status: highRisk ? "High Risk" : "Warning", severity: highRisk ? "danger" : "warning",
      reason: "More than 50% above previous month",
    };
  }
  if (changePercent > 30 || (salesDelta !== null && salesDelta <= 0 && changePercent > 20) || averageChangePercent > 25) {
    return {
      ...evidence, status: "Warning", severity: "warning",
      reason: changePercent > 20 ? "Above previous month" : "Above 3-month average",
    };
  }
  if (changePercent === null && averageChangePercent === null) {
    return { ...evidence, status: "Unavailable", severity: "info", reason: "No positive recorded comparison baseline" };
  }
  return { ...evidence, status: "Normal", severity: "success", reason: "Within normal range" };
}

export function buildMonthlySummary({ salesRecords, salesChannels = [], purchaseRecords, outletId, year }) {
  return months.map(({ value }) => {
    const { grossSales, adjustmentTotal, totalDeduction } = getSalesBreakdown(salesRecords, salesChannels, outletId, value, year);
    const efficiency = getMonthlyPurchaseEfficiency({
      salesRecords,
      salesChannels,
      purchaseRecords,
      outletId,
      month: value,
      year,
    });

    return {
      month: value,
      grossSales,
      adjustmentTotal,
      totalDeduction,
      netSales: efficiency.netSales,
      totalPurchase: efficiency.totalPurchase,
      cogsMargin: efficiency.cogsMargin,
      profitMargin: efficiency.cogsMargin === null ? null : 100 - efficiency.cogsMargin,
      grossProfitEstimate: efficiency.grossProfitEstimate,
      salesChange: efficiency.salesChange,
      purchaseChange: efficiency.purchaseChange,
    };
  });
}

export function getCategoryName(categories, id) {
  return categories.find((category) => category.id === id)?.name ?? "Others";
}

export function getSupplierName(suppliers, id) {
  return suppliers.find((supplier) => supplier.id === id)?.name ?? "Supplier";
}

const priorityRank = { critical: 4, high: 3, medium: 2, low: 1 };

function clampConfidence(value) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function getSalesAmountByChannelName(records, channels, outletId, month, year, names) {
  const channelIds = new Set(channels.filter((channel) => names.includes(channel.name)).map((channel) => channel.id));
  const matches = getSalesRecords(records, outletId, month, year).filter((record) => channelIds.has(record.channel_id));
  return matches.length ? sumAmount(matches) : null;
}

function createAlert({
  id,
  title,
  description,
  severity = "warning",
  priority = "medium",
  confidence_score = 60,
  outlet_id,
  month,
  year,
  alert_type,
  related_supplier_id,
  related_category_id,
  current_value = 0,
  comparison_value = 0,
  percentage_change = 0,
  suggested_action = "Review source records and compare against sales context before taking action.",
  status = "open",
  consecutive_months = 1,
}) {
  return {
    id,
    title,
    description,
    severity,
    priority,
    confidence_score: clampConfidence(confidence_score),
    outlet_id,
    month,
    year,
    alert_type,
    related_supplier_id,
    related_category_id,
    current_value,
    comparison_value,
    percentage_change,
    suggested_action,
    status,
    consecutive_months,
    created_at: new Date().toISOString(),
  };
}

export function sortAlerts(alerts) {
  return [...alerts].sort((a, b) => {
    const priorityDiff = (priorityRank[b.priority] ?? 0) - (priorityRank[a.priority] ?? 0);
    if (priorityDiff) return priorityDiff;
    return (b.confidence_score ?? 0) - (a.confidence_score ?? 0);
  });
}

function countConsecutiveMonths({ month, year, predicate }) {
  let count = 0;
  let cursorMonth = month;
  let cursorYear = year;
  for (let index = 0; index < 6; index += 1) {
    if (!predicate(cursorMonth, cursorYear)) break;
    count += 1;
    const previous = getPreviousPeriod(cursorMonth, cursorYear);
    cursorMonth = previous.month;
    cursorYear = previous.year;
  }
  return count;
}

export function buildAlerts({
  outletId,
  month,
  year,
  outletTaxConfigs = [],
  salesRecords,
  salesChannels = [],
  purchaseRecords,
  suppliers = [],
  specialMonths = [],
}) {
  const currentPurchases = getSalesRecords(purchaseRecords, outletId, month, year);
  const currentBreakdown = getSalesBreakdown(salesRecords, salesChannels, outletId, month, year);
  const sstConfig = getOutletTaxConfig(outletTaxConfigs, outletId, month, year, "SST");
  const { netSales: currentSales, previousNetSales: previousSales, previousPurchase: previousPurchaseTotal,
    totalPurchase: currentPurchaseTotal, salesChange, purchaseChange, cogsMargin } =
    getMonthlyPurchaseEfficiency({ salesRecords, salesChannels, purchaseRecords, outletId, month, year });
  const previous = getPreviousPeriod(month, year);
  const specialMonth = specialMonths.find((item) => item.outlet_id === outletId && item.month === month && item.year === year);
  const alerts = [];
  const bySupplier = new Map();
  const supplierIndex = new Map(suppliers.map((supplier) => [supplier.id, supplier]));
  for (const record of currentPurchases) {
    if (!record.supplier_id) continue;
    const group = bySupplier.get(record.supplier_id) ?? { ...record, amount: 0, categories: new Set() };
    group.amount += Number(record.amount);
    const category = record.category_id ?? supplierIndex.get(record.supplier_id)?.default_category_id;
    if (category) group.categories.add(category);
    bySupplier.set(record.supplier_id, group);
  }

  const previousPurchases = getSalesRecords(purchaseRecords, outletId, previous.month, previous.year);
  function categoryAmount(rows, categories) {
    const matches = rows.filter((row) => categories.has(row.category_id ?? supplierIndex.get(row.supplier_id)?.default_category_id));
    return matches.length ? sumAmount(matches) : null;
  }
  for (const record of bySupplier.values()) {
    const supplier = supplierIndex.get(record.supplier_id);
    const supplierName = supplier?.name || record.supplier_name || "Supplier";
    const analysis = getPurchaseRowAnalysis({ row: record, purchaseRecords, salesChange, outletId, month, year });
    const categoryChange = recordedPercentageChange(categoryAmount(currentPurchases, record.categories), categoryAmount(previousPurchases, record.categories));
    const spikeAgainstBoth = analysis.changePercent > 30 && analysis.averageChangePercent > 25;
    const salesBacked = salesChange >= 5;
    const categoryBacked = categoryChange >= 15;

    if (spikeAgainstBoth || analysis.changePercent > 50) {
      const severe = salesChange !== null && !salesBacked && !categoryBacked && analysis.changePercent > 50;
      alerts.push(createAlert({
        id: `alert-supplier-context-${record.id}`,
        alert_type: severe ? "supplier_purchase_high_risk" : "supplier_purchase_context_spike",
        severity: severe ? "danger" : salesBacked ? "info" : "warning",
        priority: severe ? "high" : salesBacked ? "low" : "medium",
        confidence_score: severe ? 82 : salesBacked ? 52 : 68,
        title: severe ? `${supplierName} High Risk Spike` : `${supplierName} Purchase Review`,
        description: salesBacked
          ? "Supplier purchase increased, but Net Sales also grew, so this is a lower-priority review."
          : categoryBacked
            ? "Supplier purchase increased while the category also moved up; review pricing and order quantity."
            : salesChange === null ? "Supplier purchase increased. Comparable Net Sales are unavailable."
              : "Supplier purchase increased without matching sales growth.",
        outlet_id: outletId,
        month,
        year,
        related_supplier_id: record.supplier_id,
        related_category_id: supplier?.default_category_id,
        current_value: Number(record.amount),
        comparison_value: analysis.previousAmount,
        percentage_change: analysis.changePercent,
        suggested_action: "Check invoice quantity, unit price, delivery timing, and whether the related category increased across other suppliers.",
      }));
    }
  }

  if (purchaseChange > 20 && salesChange !== null && salesChange < 5) {
    alerts.push(createAlert({
      id: `alert-sales-purchase-${outletId}-${year}-${month}`,
      alert_type: "sales_down_purchase_up",
      severity: "danger",
      priority: "high",
      confidence_score: purchaseChange > 35 && salesChange <= 0 ? 88 : 76,
      title: "Purchase Up, Sales Flat",
      description: "Total purchase increased by more than 20% while Net Sales grew less than 5%.",
      outlet_id: outletId,
      month,
      year,
      current_value: currentPurchaseTotal,
      comparison_value: previousPurchaseTotal,
      percentage_change: purchaseChange,
      suggested_action: "Review receiving, wastage, stock-up activity, supplier invoices, and sales mix before month lock.",
    }));
  }

  if (salesChange !== null && salesChange < -15) {
    alerts.push(createAlert({
      id: `alert-sales-drop-${outletId}-${year}-${month}`,
      alert_type: "sales_drop",
      severity: specialMonth ? "info" : "warning",
      priority: specialMonth ? "low" : "medium",
      confidence_score: specialMonth ? 45 : 70,
      title: specialMonth ? "Sales Drop Contextualized" : "Sales Drop >15%",
      description: specialMonth
        ? `Net sales dropped more than 15%, but this month is flagged as ${specialMonth.flag}.`
        : "Net sales dropped more than 15% against previous period.",
      outlet_id: outletId,
      month,
      year,
      current_value: currentSales,
      comparison_value: previousSales,
      percentage_change: salesChange,
      suggested_action: specialMonth ? "Check whether the special-month flag explains the drop before escalating." : "Review traffic, operating hours, campaign activity, and channel performance.",
    }));
  }

  const recordedSst = getSalesAmountByChannelName(salesRecords, salesChannels, outletId, month, year, ["SST Deduction", "SST", "SST (-)"]);
  if (sstConfig.enabled && currentBreakdown.grossSales > 0 && recordedSst !== null) {
    const expectedSst = currentBreakdown.grossSales * (Number(sstConfig.rate || 0) / 100);
    const actualSst = Math.abs(recordedSst);
    const variancePercent = expectedSst ? (Math.abs(actualSst - expectedSst) / expectedSst) * 100 : 0;
    const signedVariance = expectedSst ? ((actualSst - expectedSst) / expectedSst) * 100 : 0;
    const priority = variancePercent > 30 ? "high" : variancePercent > 15 ? "medium" : "low";
    const severity = variancePercent > 30 ? "danger" : variancePercent > 5 ? "warning" : "info";
    if (variancePercent > 5) {
      alerts.push(createAlert({
        id: `alert-sst-${outletId}-${year}-${month}`,
        alert_type: "sst_variance_unusual",
        severity,
        priority,
        confidence_score: variancePercent > 30 ? 82 : variancePercent > 15 ? 68 : 54,
        title: "SST Variance Unusual",
        description: `Actual SST differs from the expected ${Number(sstConfig.rate || 0)}% outlet SST setting effective from ${sstConfig.effective_from}.`,
        outlet_id: outletId,
        month,
        year,
        current_value: actualSst,
        comparison_value: expectedSst,
        percentage_change: signedVariance,
        suggested_action: "Confirm SST deduction amount against taxable sales and outlet SST settings before month lock.",
      }));
    }
  }

  const cogsStatus = getCogsStatus(cogsMargin);
  const consecutiveHighCogsMonths = countConsecutiveMonths({
    month,
    year,
    predicate: (cursorMonth, cursorYear) => {
      return recordedMonthlyFinance({
        salesRecords, salesChannels, purchaseRecords, outletId, month: cursorMonth, year: cursorYear,
      }).cogsMargin > 40;
    },
  });
  if (cogsMargin > 35) {
    const critical = cogsMargin > 45 || consecutiveHighCogsMonths >= 3;
    alerts.push(createAlert({
      id: `alert-cogs-${outletId}-${year}-${month}`,
      alert_type: critical ? "cogs_margin_critical" : cogsMargin > 40 ? "cogs_margin_high" : "cogs_margin_watch",
      severity: critical || cogsMargin > 40 ? "danger" : "warning",
      priority: cogsMargin > 45 || consecutiveHighCogsMonths >= 3 ? "critical" : cogsMargin > 40 ? "high" : "medium",
      confidence_score: cogsMargin > 50 ? 95 : cogsMargin > 45 ? 90 : consecutiveHighCogsMonths >= 3 ? 88 : cogsMargin > 40 ? 78 : 62,
      title: cogsMargin > 50 ? "Purchase Ratio Urgent Review" : cogsStatus.label === "Watch" ? "Purchase Ratio Watch" : "Purchase Ratio High",
      description: cogsMargin > 50
        ? "Purchase Ratio is above 50%; urgent review is required."
        : cogsMargin > 45
          ? "Purchase Ratio is above 45%; this is critical unless explained by a planned stock-up."
          : cogsMargin > 40
            ? "Purchase Ratio is above the normal control range."
            : "Purchase Ratio is between 35% and 40%; monitor cost efficiency.",
      outlet_id: outletId,
      month,
      year,
      current_value: cogsMargin,
      comparison_value: cogsMargin > 40 ? 40 : 35,
      percentage_change: cogsMargin - (cogsMargin > 40 ? 40 : 35),
      suggested_action: "Review supplier invoices, category spikes, wastage, stock-up activity, and menu pricing before month lock.",
      consecutive_months: Math.max(1, consecutiveHighCogsMonths),
    }));
  }

  const deliverySales = getSalesAmountByChannelName(salesRecords, salesChannels, outletId, month, year, ["GrabFood", "FoodPanda", "ShopeeFood"]);
  const deliveryRatio = currentBreakdown.grossSales ? (deliverySales / currentBreakdown.grossSales) * 100 : 0;
  if (deliveryRatio > 45) {
    alerts.push(createAlert({
      id: `alert-delivery-dependency-${outletId}-${year}-${month}`,
      alert_type: "delivery_platform_dependency_high",
      severity: "info",
      priority: "medium",
      confidence_score: 72,
      title: "Delivery Platform Dependency High",
      description: "Delivery sales contribution is high. Review commission impact and dine-in strategy.",
      outlet_id: outletId,
      month,
      year,
      current_value: deliveryRatio,
      comparison_value: 45,
      percentage_change: deliveryRatio - 45,
      suggested_action: "Review platform commissions, dine-in campaigns, menu pricing, and channel mix profitability.",
    }));
  }

  const prior = getPreviousPeriod(previous.month, previous.year);
  const periods = [prior, previous, { month, year }];
  const dineInValues = periods.map((period) => getSalesAmountByChannelName(salesRecords, salesChannels, outletId, period.month, period.year, ["Dine In"]));
  const deliveryValues = periods.map((period) => getSalesAmountByChannelName(salesRecords, salesChannels, outletId, period.month, period.year, ["GrabFood", "FoodPanda", "ShopeeFood"]));
  const dineInDeclining = dineInValues.every(Number.isFinite) && dineInValues[0] > 0 && dineInValues[0] > dineInValues[1] && dineInValues[1] > dineInValues[2];
  const deliveryRising = deliveryValues.every(Number.isFinite) && deliveryValues[0] < deliveryValues[1] && deliveryValues[1] < deliveryValues[2];
  if (dineInDeclining && deliveryRising) {
    alerts.push(createAlert({
      id: `alert-dine-in-decline-${outletId}-${year}-${month}`,
      alert_type: "dine_in_sales_declining",
      severity: "warning",
      priority: deliveryRatio > 45 ? "high" : "medium",
      confidence_score: deliveryRatio > 45 ? 84 : 74,
      title: "Dine-in Sales Declining",
      description: "Dine-in is declining while delivery grows. Review outlet traffic, service, location or promotion strategy.",
      outlet_id: outletId,
      month,
      year,
      current_value: dineInValues[2],
      comparison_value: dineInValues[0],
      percentage_change: percentageChange(dineInValues[2], dineInValues[0]),
      suggested_action: "Compare dine-in traffic, service speed, local promotions, and delivery commission impact.",
    }));
  }

  return sortAlerts(alerts);
}
