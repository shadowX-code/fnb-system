const productColumnAliases = {
  category: ["Category", "Cat", "Item Category", "Product Category", "Menu Category"],
  productName: ["Product Name", "Item Name", "Item", "Product", "Menu Item", "Name"],
  code: ["Code", "Item Code", "Product Code", "SKU Code"],
  variant: ["Variant", "Option", "Variation", "SKU", "Size", "Modifier", "Variant Name"],
  quantity: ["Quantity", "Qty", "Sold Qty", "Total Qty", "Qty Sold", "Count"],
  grossSales: ["Gross Sales", "Gross", "Sales", "Total Sales", "Gross Amount"],
  discount: ["Discount", "Discount Amount", "Disc"],
  billDiscount: ["Bill Discount", "Bill Disc"],
  itemDiscount: ["Item Discount", "Item Disc"],
  sst: ["SST", "Tax", "Tax Amount", "Service Tax"],
  serviceCharge: ["Service Charge", "Svc Charge", "Service", "SC"],
  nettSales: ["Nett Sales", "Net Sales", "Nett", "Net", "Amount", "Total Amount", "Sales Amount"],
};

const productColumnLabels = {
  category: "Category",
  productName: "Product Name",
  code: "Code",
  variant: "Variant",
  quantity: "Quantity",
  grossSales: "Gross Sales",
  discount: "Discount",
  billDiscount: "Bill Discount",
  itemDiscount: "Item Discount",
  sst: "SST",
  serviceCharge: "Service Charge",
  nettSales: "Nett Sales",
};

const requiredProductFields = ["productName", "quantity", "nettSales"];

function canonical(value) {
  return String(value ?? "").trim().toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "");
}

function normalizedHeader(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseAmount(value, { required = false, currency = true } = {}) {
  const text = String(value ?? "").trim();
  if (!text) return required ? null : 0;
  const amount = currency ? text.replace(/^([+-]?)RM\s*/i, "$1") : text;
  if (!/^[+-]?(?:\d{1,3}(?:,\d{3})+(?:\.\d*)?|\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(amount)) return null;
  const parsed = Number(amount.replaceAll(",", ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function parseCsv(text) {
  const rows = [];
  let cell = "";
  let row = [];
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (char === '"' && quoted && next === '"') {
      cell += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") index += 1;
      row.push(cell);
      if (row.some((item) => String(item).trim())) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  row.push(cell);
  if (row.some((item) => String(item).trim())) rows.push(row);
  return rows;
}

function readUInt16(view, offset) {
  return view.getUint16(offset, true);
}

function readUInt32(view, offset) {
  return view.getUint32(offset, true);
}

function columnIndex(cellRef = "") {
  const letters = String(cellRef).match(/[A-Z]+/i)?.[0] ?? "A";
  return [...letters.toUpperCase()].reduce((total, char) => total * 26 + char.charCodeAt(0) - 64, 0) - 1;
}

async function inflateRaw(bytes) {
  if (!("DecompressionStream" in window)) {
    throw new Error("XLSX parsing is not supported by this browser. Please export the report as CSV.");
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzipXlsx(buffer) {
  const view = new DataView(buffer);
  let eocdOffset = -1;
  for (let offset = view.byteLength - 22; offset >= Math.max(0, view.byteLength - 66000); offset -= 1) {
    if (readUInt32(view, offset) === 0x06054b50) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error("Unable to read XLSX workbook.");
  const entryCount = readUInt16(view, eocdOffset + 10);
  let centralOffset = readUInt32(view, eocdOffset + 16);
  const files = {};
  const decoder = new TextDecoder();

  for (let index = 0; index < entryCount; index += 1) {
    if (readUInt32(view, centralOffset) !== 0x02014b50) break;
    const method = readUInt16(view, centralOffset + 10);
    const compressedSize = readUInt32(view, centralOffset + 20);
    const fileNameLength = readUInt16(view, centralOffset + 28);
    const extraLength = readUInt16(view, centralOffset + 30);
    const commentLength = readUInt16(view, centralOffset + 32);
    const localOffset = readUInt32(view, centralOffset + 42);
    const name = decoder.decode(new Uint8Array(buffer, centralOffset + 46, fileNameLength));
    const localNameLength = readUInt16(view, localOffset + 26);
    const localExtraLength = readUInt16(view, localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = new Uint8Array(buffer, dataOffset, compressedSize);
    const bytes = method === 0 ? compressed : method === 8 ? await inflateRaw(compressed) : null;
    if (bytes) files[name] = decoder.decode(bytes);
    centralOffset += 46 + fileNameLength + extraLength + commentLength;
  }
  return files;
}

function textFromNode(node, sharedStrings) {
  const type = node.getAttribute("t");
  if (type === "s") {
    const index = Number(node.querySelector("v")?.textContent ?? -1);
    return sharedStrings[index] ?? "";
  }
  if (type === "inlineStr") return [...node.querySelectorAll("t")].map((item) => item.textContent ?? "").join("");
  return node.querySelector("v")?.textContent ?? "";
}

async function parseXlsx(file) {
  const files = await unzipXlsx(await file.arrayBuffer());
  const parser = new DOMParser();
  const sharedStringsXml = files["xl/sharedStrings.xml"];
  const sharedStrings = sharedStringsXml
    ? [...parser.parseFromString(sharedStringsXml, "application/xml").querySelectorAll("si")].map((node) => [...node.querySelectorAll("t")].map((item) => item.textContent ?? "").join(""))
    : [];
  const sheetName = Object.keys(files).find((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name));
  if (!sheetName) throw new Error("No worksheet found in XLSX file.");
  const sheet = parser.parseFromString(files[sheetName], "application/xml");
  const rows = [...sheet.querySelectorAll("sheetData row")].map((rowNode) => {
    const values = [];
    [...rowNode.querySelectorAll("c")].forEach((cell) => {
      values[columnIndex(cell.getAttribute("r"))] = textFromNode(cell, sharedStrings);
    });
    return values;
  }).filter((row) => row.some((cell) => String(cell ?? "").trim()));
  return rows;
}

function detectColumnMapping(rawRows) {
  const aliasLookup = Object.fromEntries(
    Object.entries(productColumnAliases).flatMap(([field, aliases]) => aliases.map((alias) => [canonical(alias), field])),
  );
  const candidates = rawRows.slice(0, 20).map((row, rowIndex) => {
    const mapping = {};
    row.forEach((header, columnIndexValue) => {
      const field = aliasLookup[canonical(normalizedHeader(header))];
      if (field && mapping[field] === undefined) {
        mapping[field] = { index: columnIndexValue, header: normalizedHeader(header) };
      }
    });
    return {
      rowIndex,
      mapping,
      requiredMatches: requiredProductFields.filter((field) => mapping[field]).length,
      totalMatches: Object.keys(mapping).length,
    };
  });
  return candidates
    .filter((candidate) => candidate.totalMatches)
    .sort((a, b) => b.requiredMatches - a.requiredMatches || b.totalMatches - a.totalMatches)[0] ?? { rowIndex: -1, mapping: {}, requiredMatches: 0, totalMatches: 0 };
}

function buildMissingFieldError(missingFields) {
  return `We could not detect these required fields:\n${missingFields.map((field) => `- ${productColumnLabels[field]}`).join("\n")}\n\nPlease check your POS export format.`;
}

function extractFeedMeMetadata(rawRows) {
  const metadata = {};
  rawRows.slice(0, 20).forEach((row) => {
    const cells = row.map((cell) => String(cell ?? "").trim()).filter(Boolean);
    const joined = cells.join(" ");
    const key = canonical(cells[0] ?? "");
    const value = cells.slice(1).join(" ").replace(/^[:\s]+/, "");
    if (!cells.length) return;
    if (key.includes("merchant")) metadata.merchant = value || joined.replace(/merchant/i, "").replace(/^[:\s]+/, "");
    if (/^(?:report|sales)?date(?:range)?$/.test(key)) metadata.report_date_range = value;
    const inlineDate = cells[0].match(/^(?:(?:report|sales)\s+)?date(?:\s+range)?\s*:\s*(.+)/i);
    if (inlineDate) metadata.report_date_range = [inlineDate[1], value].filter(Boolean).join(" ");
    if (key.includes("generated")) metadata.generated_at = value || joined.replace(/generated(?: by| at)?/i, "").replace(/^[:\s]+/, "");
    if (key.includes("time")) metadata.time_range = value || joined.replace(/time/i, "").replace(/^[:\s]+/, "");
    if (!metadata.report_title && /product|sales|report/i.test(joined)) metadata.report_title = joined;
  });
  return metadata;
}

export function hasReportMonthMismatch(dateRange, month, year) {
  const dates = String(dateRange ?? "").matchAll(/\b(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4}))\b/g);
  return [...dates].some(([, isoYear, isoMonth, isoDay, localDay, localMonth, localYear]) => {
    const detectedYear = Number(isoYear ?? localYear);
    const detectedMonth = Number(isoMonth ?? localMonth);
    const detectedDay = Number(isoDay ?? localDay);
    const date = new Date(Date.UTC(detectedYear, detectedMonth - 1, detectedDay));
    return date.getUTCFullYear() === detectedYear && date.getUTCMonth() + 1 === detectedMonth
      && date.getUTCDate() === detectedDay && (detectedYear !== Number(year) || detectedMonth !== Number(month));
  });
}

function isSummaryRow(row, detected, read) {
  const productName = String(read(row, "productName") ?? "").trim();
  const category = String(read(row, "category") ?? "").trim();
  const rowText = row.map((cell) => String(cell ?? "").trim()).filter(Boolean).join(" ").toLowerCase();
  if (!productName) return true;
  if (/^(total|grand total|subtotal|summary)$/i.test(productName)) return true;
  if (/^(total|grand total|subtotal|summary)$/i.test(category)) return true;
  if (detected.rowIndex >= 0 && rowText.includes("total") && !canonical(productName).replace(/total/g, "")) return true;
  return false;
}

function mapParsedRows(rawRows) {
  const detected = detectColumnMapping(rawRows);
  const missingFields = requiredProductFields.filter((field) => !detected.mapping[field]);
  if (missingFields.length) throw new Error(buildMissingFieldError(missingFields));
  const dataRows = rawRows.slice(detected.rowIndex + 1).filter((row) => row.some((cell) => String(cell ?? "").trim()));
  const read = (row, field) => {
    const column = detected.mapping[field];
    return column ? row[column.index] : "";
  };
  const items = dataRows.map((row, index) => {
    if (isSummaryRow(row, detected, read)) return null;
    const quantity = parseAmount(read(row, "quantity"), { required: true, currency: false });
    const nettSales = parseAmount(read(row, "nettSales"), { required: true });
    if (quantity === null || nettSales === null) {
      throw new Error("Row " + (detected.rowIndex + index + 2) + ": enter a valid " + (quantity === null ? "Quantity" : "Net Sales") + ". Use 0 for a recorded zero.");
    }
    const baseDiscount = detected.mapping.discount ? parseAmount(read(row, "discount")) : 0;
    const billDiscount = detected.mapping.billDiscount ? parseAmount(read(row, "billDiscount")) : 0;
    const itemDiscount = detected.mapping.itemDiscount ? parseAmount(read(row, "itemDiscount")) : 0;
    const discount = [baseDiscount, billDiscount, itemDiscount].some((value) => value === null) ? null : baseDiscount + billDiscount + itemDiscount;
    const sst = parseAmount(read(row, "sst"));
    const serviceCharge = parseAmount(read(row, "serviceCharge"));
    const explicitGrossSales = detected.mapping.grossSales ? parseAmount(read(row, "grossSales")) : null;
    const grossSales = explicitGrossSales ?? (nettSales !== null && discount !== null ? nettSales + discount : 0);
    const productName = String(read(row, "productName") ?? "").trim();
    if (!productName) return null;
    if ([quantity, grossSales, discount, sst, serviceCharge, nettSales].some((value) => value === null)) {
      throw new Error(`Row ${detected.rowIndex + index + 2}: invalid number found.`);
    }
    return {
      category_name: String(read(row, "category") ?? "Uncategorized").trim() || "Uncategorized",
      product_name: productName,
      variant_name: String(read(row, "variant") ?? "").trim(),
      quantity,
      gross_sales: grossSales,
      discount: discount ?? 0,
      sst: sst ?? 0,
      service_charge: serviceCharge ?? 0,
      nett_sales: nettSales,
      source_row: detected.rowIndex + index + 2,
    };
  }).filter(Boolean);
  return {
    items,
    metadata: {
      ...extractFeedMeMetadata(rawRows.slice(0, detected.rowIndex)),
      header_row: detected.rowIndex + 1,
    },
    mapping: Object.fromEntries(
      Object.entries(productColumnLabels).map(([field, label]) => [
        field,
        {
          label,
          detected: detected.mapping[field]?.header ?? "",
          required: requiredProductFields.includes(field),
        },
      ]),
    ),
  };
}

export async function parseProductReport(file) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension !== "csv" && extension !== "xlsx") throw new Error("Please upload a CSV or XLSX file.");
  const rows = extension === "xlsx" ? await parseXlsx(file) : parseCsv(await file.text());
  if (!rows.length) throw new Error("The report has no product rows.");
  return mapParsedRows(rows);
}
