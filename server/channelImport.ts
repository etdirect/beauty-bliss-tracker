import * as XLSX from "xlsx";
import { randomUUID } from "crypto";
import { canonicalBrandCode, channelKey, type PosLike } from "@shared/scheme";
import { isPostgres, storage, PgStorage } from "./storage";

export type Channel = "AEON" | "LOGON" | "SOGO";
export type UploadKind = "aeon" | "cashier" | "split";

export interface SkuLine {
  siteCode: string;
  brandCode: string;
  sku: string;
  name: string;
  qty: number;
  amount: number;
  /** net = till amount. before-invoice-discount = product line before the invoice discount is shared. */
  amountBasis: "net" | "before-invoice-discount";
  source: "aeon" | "cashier" | "split";
  /** AEON item code from the channel, used to match the sales report to the adjusted workbook. */
  itemCode?: string;
}

export interface DailySkuLine {
  date: string;
  siteCode: string;
  brandCode: string;
  sku: string;
  name: string;
  qty: number;
  amount: number;
}

export interface BrandDoor {
  siteCode: string;
  brandCode: string;
  qty: number;
  amount: number;
}

export interface MotherDoor {
  siteCode: string;
  qty: number;
  amount: number;
  label: string;
}

export interface ParsedUpload {
  channel: Channel;
  kind: UploadKind;
  skuLines: SkuLine[];
  brandDoors: BrandDoor[];
  motherDoors: MotherDoor[];
  warnings: string[];
  dailyLines?: DailySkuLine[];
}

export interface StoredUpload extends ParsedUpload {
  id: string;
  month: string;
  filename: string;
  uploadedAt: string;
}

export const BRAND_NAMES: Record<string, string> = {
  AD: "Adopt",
  ASD: "ASDceuticals",
  AT: "Athe",
  EM: "Embryolisse",
  LA: "Lador",
  NE: "Neutraderm",
  NOVE: "Novexpert",
  PH: "Phyto",
  PE: "Pestlo",
  FN: "Fleurance Nature",
  TA: "Talika",
  GD: "GD11",
  GE: "Geske",
  RF: "Rene Furterer",
  SAM: "SAMPAR",
  BG: "BG",
  BH: "BH",
  BS: "BS",
  CP: "CP",
  KL: "Klorane",
  BB: "Beauty Bliss",
  XP: "Xposome",
  EE: "elvis+elvin",
  A18: "Addmino18",
};

/** Site code in the file -> initials and name, when Settings has not matched it yet. */
export const DOOR_FALLBACK: Record<string, { initials: string; name: string }> = {
  "001": { initials: "KH", name: "Kornhill" },
  "002": { initials: "SK", name: "Skyline" },
  "006": { initials: "KB", name: "Kowloon Bay" },
  "007": { initials: "WP", name: "Whampoa" },
  "210": { initials: "YT", name: "Yau Tong" },
  "1106": { initials: "TS", name: "Times Square" },
  "1108": { initials: "FW", name: "Festival Walk" },
  "1112": { initials: "LP", name: "Langham Place" },
  "1128": { initials: "HC", name: "Harbour City" },
  "1131": { initials: "NTP", name: "New Town Plaza" },
  CWB: { initials: "CWB", name: "Causeway Bay" },
  KTK: { initials: "KTK", name: "Kai Tak" },
};

const ACCOUNT_SITE: Record<string, string> = {
  A256: "1112",
  A259: "1106",
  A260: "1128",
  A261: "1131",
  A284: "1108",
  A577: "CWB",
  A578: "KTK",
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function text(value: unknown): string {
  if (value == null) return "";
  return String(value).trim();
}

function num(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const n = Number(text(value).replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function normHeader(value: unknown): string {
  return text(value).toLowerCase().replace(/\s+/g, " ");
}

function findHeaderRow(rows: unknown[][], required: string[]): number {
  const limit = Math.min(rows.length, 15);
  for (let i = 0; i < limit; i++) {
    const headers = (rows[i] ?? []).map(normHeader);
    if (required.every(name => headers.some(h => h.includes(name)))) return i;
  }
  return -1;
}

function col(header: unknown[], ...names: string[]): number {
  const headers = header.map(normHeader);
  for (const name of names) {
    const exact = headers.findIndex(h => h === name);
    if (exact >= 0) return exact;
  }
  for (const name of names) {
    const loose = headers.findIndex(h => h.includes(name));
    if (loose >= 0) return loose;
  }
  return -1;
}

export function brandCodeOf(value: unknown): string {
  return canonicalBrandCode(text(value));
}

export function isMotherCode(brand: unknown, description: unknown): boolean {
  const b = text(brand).toUpperCase();
  const d = text(description).toUpperCase();
  if (b === "HA" || b === "0") return true;
  if (d.includes("HAIR CARE PROMOTION")) return true;
  if (d.includes("BEAUTY BLISS-N1")) return true;
  return false;
}

export function motherLabel(description: unknown): string {
  const d = text(description).toUpperCase();
  if (d.includes("BEAUTY BLISS-N1")) return "BEAUTY BLISS-N1";
  if (d.includes("HAIR CARE PROMOTION")) return "HAIR CARE PROMOTION";
  return "Mother code";
}

function siteCodeOf(value: unknown): string {
  const raw = text(value).toUpperCase();
  if (!raw || raw === "#N/A") return "";
  if (/^\d+$/.test(raw)) {
    if (raw.length <= 3) return raw.padStart(3, "0");
    return raw;
  }
  return raw;
}

function aeonItemCode(value: unknown): string {
  const raw = text(value).replace(/\.0$/, "");
  if (/^\d+$/.test(raw)) return raw.padStart(9, "0");
  return raw;
}

function isoDate(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  const raw = text(value);
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  if (typeof value === "number" && Number.isFinite(value) && value > 20000) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) {
      return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    }
  }
  return "";
}

/** Brand on a raw AEON line. The channel Brand column is often blank, so the item name is used too. */
export function aeonBrandFromReport(brandCol: unknown, description: unknown): string {
  const brand = text(brandCol).toUpperCase();
  const desc = text(description).toUpperCase();
  const both = `${brand} ${desc}`;
  if (both.includes("ADOPT")) return "AD";
  if (brand.includes("EMBRY") || desc.includes("EMBRYOLISSE") || desc.includes("全能奇蹟")) return "EM";
  if (both.includes("LADOR") || desc.includes("LPP") || desc.includes("香水髮油") || desc.includes("角蛋白")) return "LA";
  if (both.includes("PHYTO") || desc.startsWith("PH ") || desc.startsWith("PH-")) return "PH";
  if (desc.includes("NEUTRADERM")) return "NE";
  if (desc.includes("NOVEXPERT")) return "NOVE";
  if (desc.includes("ASD")) return "ASD";
  if (brand.includes("RENE") || desc.includes("FURTERER") || desc.includes("CONSIGN RF")) return "RF";
  if (brand.includes("FLUE") || desc.includes("FLEURANCE") || desc.includes("FLUENATURE")) return "FN";
  if (brand.includes("BIOLANE") || desc.includes("BIOLANE") || desc.includes("法國貝兒")) return "BIOLANE";
  return canonicalBrandCode(text(brandCol));
}

function sheetRows(wb: XLSX.WorkBook, name: string): unknown[][] {
  const sheet = wb.Sheets[name];
  if (!sheet) return [];
  return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true }) as unknown[][];
}

function pickSheet(wb: XLSX.WorkBook, preferred: string[], headerNeedles: string[]): { name: string; rows: unknown[][] } | null {
  const names = [...preferred.filter(n => wb.SheetNames.includes(n)), ...wb.SheetNames];
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) continue;
    seen.add(name);
    const rows = sheetRows(wb, name);
    if (findHeaderRow(rows, headerNeedles) >= 0) return { name, rows };
  }
  return null;
}

function addBrand(map: Map<string, BrandDoor>, siteCode: string, brandCode: string, qty: number, amount: number) {
  if (!siteCode || !brandCode) return;
  if (qty === 0 && amount === 0) return;
  const key = `${siteCode}|${brandCode}`;
  const row = map.get(key) ?? { siteCode, brandCode, qty: 0, amount: 0 };
  row.qty += qty;
  row.amount += amount;
  map.set(key, row);
}

function finishBrands(map: Map<string, BrandDoor>): BrandDoor[] {
  return Array.from(map.values()).map(row => ({ ...row, qty: round2(row.qty), amount: round2(row.amount) }));
}

export function parseAeon(buffer: Buffer): ParsedUpload {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const found = pickSheet(wb, ["工作表1"], ["store", "brand", "sales quantity"]);
  if (!found) throw new Error("This does not look like an AEON sales report. The sheet needs Store, Brand, and Sales Quantity columns.");
  const headerAt = findHeaderRow(found.rows, ["store", "brand", "sales quantity"]);
  const header = found.rows[headerAt] ?? [];
  const iStore = col(header, "store");
  const iItem = col(header, "item");
  const iName = col(header, "item name");
  const iQty = col(header, "sales quantity");
  const iAmt = col(header, "sales amount(w/o vat)", "sales amount");
  const iBrand = col(header, "brand");
  const iSg = col(header, "sg_code", "sg code");
  const iDesc = col(header, "sg desc");
  const brands = new Map<string, BrandDoor>();
  const skuLines: SkuLine[] = [];
  for (const row of found.rows.slice(headerAt + 1)) {
    const siteCode = siteCodeOf(row[iStore]);
    const brandCode = brandCodeOf(row[iBrand]);
    if (!siteCode || !brandCode) continue;
    const qty = num(row[iQty]);
    const amount = num(row[iAmt]);
    if (qty === 0 && amount === 0) continue;
    const name = text(row[iName]) || text(row[iDesc]);
    skuLines.push({
      siteCode, brandCode, sku: text(row[iSg]) || text(row[iItem]), name,
      qty, amount: round2(amount), amountBasis: "net", source: "aeon",
      itemCode: aeonItemCode(row[iItem]),
    });
    addBrand(brands, siteCode, brandCode, qty, amount);
  }
  if (skuLines.length === 0) throw new Error("No product lines were found in the AEON report.");
  return { channel: "AEON", kind: "split", skuLines, brandDoors: finishBrands(brands), motherDoors: [], warnings: [] };
}

function addDaily(map: Map<string, DailySkuLine>, line: DailySkuLine) {
  const key = `${line.date}|${line.siteCode}|${line.brandCode}|${line.sku}`;
  const row = map.get(key) ?? { ...line, qty: 0, amount: 0 };
  row.qty += line.qty;
  row.amount += line.amount;
  map.set(key, row);
}

function finishDaily(map: Map<string, DailySkuLine>): DailySkuLine[] {
  return Array.from(map.values()).map(row => ({ ...row, qty: round2(row.qty), amount: round2(row.amount) }));
}

function skuLinesFromDaily(lines: DailySkuLine[]): SkuLine[] {
  const map = new Map<string, SkuLine>();
  for (const line of lines) {
    const key = `${line.siteCode}|${line.brandCode}|${line.sku}`;
    const row = map.get(key) ?? {
      siteCode: line.siteCode, brandCode: line.brandCode, sku: line.sku, name: line.name,
      qty: 0, amount: 0, amountBasis: "net" as const, source: "cashier" as const, itemCode: line.sku,
    };
    row.qty += line.qty;
    row.amount += line.amount;
    map.set(key, row);
  }
  return Array.from(map.values()).map(row => ({ ...row, qty: round2(row.qty), amount: round2(row.amount) }));
}

function brandDoorsFromDaily(lines: DailySkuLine[]): BrandDoor[] {
  const brands = new Map<string, BrandDoor>();
  for (const line of lines) addBrand(brands, line.siteCode, line.brandCode, line.qty, line.amount);
  return finishBrands(brands);
}

export function parseAeonSales(buffer: Buffer, month?: string): ParsedUpload {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const found = pickSheet(wb, ["SP_SlsPromoRpt(SUMM)"], ["transaction date", "store", "net sales"]);
  if (!found) throw new Error("This does not look like an AEON sales report. The sheet needs Transaction Date, Store, and Net Sales columns.");
  const headerAt = findHeaderRow(found.rows, ["transaction date", "store", "net sales"]);
  const header = found.rows[headerAt] ?? [];
  const iDate = col(header, "transaction date");
  const iStore = col(header, "store");
  const iSku = col(header, "short sku");
  const iName = col(header, "item desc");
  const iBrand = col(header, "brand");
  const iQty = col(header, "total quantity");
  const iAmt = col(header, "net sales");
  const daily = new Map<string, DailySkuLine>();
  let unmatched = 0;
  let outsideMonth = 0;
  for (const row of found.rows.slice(headerAt + 1)) {
    const date = isoDate(row[iDate]);
    const siteCode = siteCodeOf(row[iStore]);
    if (!date || !siteCode) continue;
    if (month && !date.startsWith(month)) {
      outsideMonth += 1;
      continue;
    }
    const qty = num(row[iQty]);
    const amount = num(row[iAmt]);
    if (qty === 0 && amount === 0) continue;
    const name = text(row[iName]);
    const sku = aeonItemCode(row[iSku]);
    const brandCode = aeonBrandFromReport(row[iBrand], name) || "UNMAPPED";
    if (brandCode === "UNMAPPED") unmatched += 1;
    addDaily(daily, {
      date, siteCode, brandCode, sku, name,
      qty, amount: round2(amount),
    });
  }
  const dailyLines = finishDaily(daily);
  if (dailyLines.length === 0) throw new Error("No daily sales lines were found in the AEON sales report.");
  const warnings: string[] = [];
  if (unmatched > 0) warnings.push(`${unmatched} sales-report lines have no brand yet. Upload the adjusted workbook so those items can be matched.`);
  if (outsideMonth > 0) warnings.push(`${outsideMonth} sales-report lines are outside ${month} and were left out.`);
  return {
    channel: "AEON",
    kind: "cashier",
    skuLines: skuLinesFromDaily(dailyLines),
    brandDoors: brandDoorsFromDaily(dailyLines),
    motherDoors: [],
    warnings,
    dailyLines,
  };
}

export function parseCashier(buffer: Buffer, channel: "LOGON" | "SOGO"): ParsedUpload {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const found = pickSheet(wb, ["Sheet1"], ["site", "sales qty", "sales amt", "brand"]);
  if (!found) throw new Error(`This does not look like a ${channel} sales report. It needs Site, Sales Qty, Sales Amt, and Brand columns.`);
  const headerAt = findHeaderRow(found.rows, ["site", "sales qty", "brand"]);
  const header = found.rows[headerAt] ?? [];
  const iSite = col(header, "site");
  const iDesc = col(header, "article description");
  const iQty = col(header, "sales qty");
  const iAmt = col(header, "sales amt");
  const iBrand = col(header, "brand");
  const iSg = col(header, "sg code");
  const brands = new Map<string, BrandDoor>();
  const mothers = new Map<string, MotherDoor>();
  const skuLines: SkuLine[] = [];
  for (const row of found.rows.slice(headerAt + 1)) {
    const siteCode = siteCodeOf(row[iSite]);
    if (!siteCode) continue;
    const description = text(row[iDesc]);
    const qty = num(row[iQty]);
    const amount = num(row[iAmt]);
    if (qty === 0 && amount === 0 && !description) continue;
    if (isMotherCode(row[iBrand], description)) {
      const label = motherLabel(description);
      const existing = mothers.get(siteCode) ?? { siteCode, qty: 0, amount: 0, label };
      existing.qty += qty;
      existing.amount += amount;
      mothers.set(siteCode, existing);
      continue;
    }
    const brandCode = brandCodeOf(row[iBrand]);
    if (!brandCode) continue;
    skuLines.push({
      siteCode, brandCode, sku: text(row[iSg]), name: description,
      qty, amount: round2(amount), amountBasis: "net", source: "cashier",
    });
    addBrand(brands, siteCode, brandCode, qty, amount);
  }
  const motherDoors = Array.from(mothers.values()).map(row => ({ ...row, qty: round2(row.qty), amount: round2(row.amount) }));
  if (skuLines.length === 0 && motherDoors.length === 0) throw new Error("No sales lines were found in the sales report.");
  return { channel, kind: "cashier", skuLines, brandDoors: finishBrands(brands), motherDoors, warnings: [] };
}

function doorFromResultName(account: string, name: string): string {
  const accountCode = text(account).toUpperCase();
  if (ACCOUNT_SITE[accountCode]) return ACCOUNT_SITE[accountCode];
  const four = name.match(/\b(\d{4})\b/);
  if (four) return four[1];
  const letters = name.toUpperCase().match(/\b(CWB|KTK)\b/);
  if (letters) return letters[1];
  return accountCode;
}

export function parseSplit(buffer: Buffer, channel: "LOGON" | "SOGO"): ParsedUpload {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: true });
  if (!wb.SheetNames.includes("Sales") || !wb.SheetNames.includes("result")) {
    throw new Error("This does not look like the adjusted brand workbook. It needs a Sales sheet and a result sheet.");
  }
  const sales = sheetRows(wb, "Sales");
  const salesHeaderAt = findHeaderRow(sales, ["inv num", "brand", "sales amount"]);
  if (salesHeaderAt < 0) throw new Error("The Sales sheet is missing Inv Num, Brand, or Sales Amount.");
  const header = sales[salesHeaderAt] ?? [];
  const iDate = col(header, "date");
  const iAccount = col(header, "account num");
  const iName = col(header, "name of company/individual");
  const iBrand = col(header, "brand");
  const iSku = col(header, "item code");
  const iItem = col(header, "item name for internal reference");
  const iQty = col(header, "qty");
  const iAmt = col(header, "sales amount");
  const skuLines: SkuLine[] = [];
  const daily = new Map<string, DailySkuLine>();
  for (const row of sales.slice(salesHeaderAt + 1)) {
    if (!text(row[1]) && !text(row[iBrand])) continue;
    if (!text(row[iBrand])) continue;
    const brandCode = brandCodeOf(row[iBrand]);
    if (!brandCode) continue;
    const siteCode = doorFromResultName(text(row[iAccount]), text(row[iName]));
    const qty = num(row[iQty]);
    const amount = num(row[iAmt]);
    if (qty === 0 && amount === 0) continue;
    const sku = text(row[iSku]);
    const itemName = text(row[iItem]);
    skuLines.push({
      siteCode, brandCode, sku, name: itemName,
      qty, amount: round2(amount), amountBasis: "before-invoice-discount", source: "split",
    });
    const date = iDate >= 0 ? isoDate(row[iDate]) : null;
    if (date) {
      addDaily(daily, { date, siteCode, brandCode, sku, name: itemName, qty, amount: round2(amount) });
    }
  }

  const result = sheetRows(wb, "result");
  const resultHeaderAt = findHeaderRow(result, ["account num"]);
  if (resultHeaderAt < 0) throw new Error("The result sheet has no Account Num column.");
  const resultHeader = result[resultHeaderAt] ?? [];
  const brandCols: { index: number; code: string }[] = [];
  resultHeader.forEach((cell, index) => {
    if (index < 2) return;
    const code = brandCodeOf(cell);
    if (code) brandCols.push({ index, code });
  });
  const brands = new Map<string, BrandDoor>();
  for (const row of result.slice(resultHeaderAt + 1)) {
    const account = text(row[0]);
    const name = text(row[1]);
    if (!account && !name) continue;
    const siteCode = doorFromResultName(account, name);
    for (const { index, code } of brandCols) {
      const amount = num(row[index]);
      addBrand(brands, siteCode, code, 0, amount);
    }
  }
  const warnings: string[] = [];
  if (skuLines.length === 0) warnings.push("No product lines were read from the Sales sheet.");
  if (brands.size === 0) throw new Error("The result sheet has no brand totals.");
  return { channel, kind: "split", skuLines, brandDoors: finishBrands(brands), motherDoors: [], warnings, dailyLines: finishDaily(daily) };
}

export function parseUpload(buffer: Buffer, channel: Channel, kind: UploadKind, month?: string): ParsedUpload {
  if (channel === "AEON") {
    if (kind === "cashier") return parseAeonSales(buffer, month);
    if (kind === "split" || kind === "aeon") return parseAeon(buffer);
    throw new Error("Choose the AEON sales report or the AEON adjusted workbook.");
  }
  if (kind === "cashier") return parseCashier(buffer, channel);
  if (kind === "split") return parseSplit(buffer, channel);
  throw new Error("Choose the sales report or the adjusted brand workbook.");
}

const memory: StoredUpload[] = [];
let tableReady = false;

async function query(sql: string, params: unknown[] = []): Promise<{ rows: any[] }> {
  if (isPostgres && storage instanceof PgStorage) {
    const result = await storage.query(sql, params as any[]);
    return { rows: result.rows };
  }
  return { rows: [] };
}

async function ensureTable() {
  if (!isPostgres || tableReady) return;
  await query(`
    CREATE TABLE IF NOT EXISTS channel_uploads (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL,
      month TEXT NOT NULL,
      kind TEXT NOT NULL,
      filename TEXT,
      uploaded_at TEXT NOT NULL,
      payload TEXT NOT NULL,
      UNIQUE (channel, month, kind)
    )
  `);
  tableReady = true;
}

function payloadOf(row: StoredUpload): ParsedUpload {
  return {
    channel: row.channel,
    kind: row.kind,
    skuLines: row.skuLines,
    brandDoors: row.brandDoors,
    motherDoors: row.motherDoors,
    warnings: row.warnings,
    dailyLines: row.dailyLines ?? [],
  };
}

export async function saveUpload(month: string, filename: string, parsed: ParsedUpload): Promise<StoredUpload> {
  const stored: StoredUpload = {
    ...parsed,
    id: randomUUID(),
    month,
    filename,
    uploadedAt: new Date().toISOString(),
  };
  const idx = memory.findIndex(row => row.channel === parsed.channel && row.month === month && row.kind === parsed.kind);
  if (idx >= 0) memory[idx] = stored;
  else memory.push(stored);
  if (isPostgres) {
    await ensureTable();
    await query(
      `INSERT INTO channel_uploads (id, channel, month, kind, filename, uploaded_at, payload)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (channel, month, kind)
       DO UPDATE SET id = EXCLUDED.id, filename = EXCLUDED.filename, uploaded_at = EXCLUDED.uploaded_at, payload = EXCLUDED.payload`,
      [stored.id, stored.channel, stored.month, stored.kind, stored.filename, stored.uploadedAt, JSON.stringify(payloadOf(stored))],
    );
  }
  return stored;
}

export async function listUploads(channel: Channel, month: string): Promise<StoredUpload[]> {
  if (isPostgres) {
    await ensureTable();
    const { rows } = await query(
      `SELECT id, channel, month, kind, filename, uploaded_at, payload FROM channel_uploads WHERE channel = $1 AND month = $2`,
      [channel, month],
    );
    return rows.map((row: any) => {
      const payload = JSON.parse(row.payload) as ParsedUpload;
      return {
        ...payload,
        id: row.id,
        month: row.month,
        filename: row.filename ?? "",
        uploadedAt: row.uploaded_at,
      };
    });
  }
  return memory.filter(row => row.channel === channel && row.month === month);
}

export async function deleteUpload(channel: Channel, month: string, kind: UploadKind): Promise<boolean> {
  const idx = memory.findIndex(row => row.channel === channel && row.month === month && row.kind === kind);
  const hadMemory = idx >= 0;
  if (hadMemory) memory.splice(idx, 1);
  if (!isPostgres) return hadMemory;
  await ensureTable();
  const { rows } = await query(
    `DELETE FROM channel_uploads WHERE channel = $1 AND month = $2 AND kind = $3 RETURNING id`,
    [channel, month, kind],
  );
  return hadMemory || rows.length > 0;
}

export interface UploadFileRecord {
  channel: Channel;
  kind: UploadKind;
  filename: string;
  uploadedAt: string;
  productLines: number;
  amountRead: number;
}

export async function listUploadFiles(month: string): Promise<UploadFileRecord[]> {
  const channels: Channel[] = ["AEON", "LOGON", "SOGO"];
  const found: UploadFileRecord[] = [];
  for (const channel of channels) {
    const rows = await listUploads(channel, month);
    for (const row of rows) {
      const amount = row.brandDoors.reduce((sum, item) => sum + item.amount, 0)
        + row.motherDoors.reduce((sum, item) => sum + item.amount, 0);
      found.push({
        channel,
        kind: row.kind,
        filename: row.filename,
        uploadedAt: row.uploadedAt,
        productLines: row.skuLines.length,
        amountRead: round2(amount),
      });
    }
  }
  return found;
}

export interface CombinedReport {
  channel: Channel;
  month: string;
  uploads: { kind: UploadKind; filename: string; uploadedAt: string }[];
  brandDoors: BrandDoor[];
  skuLines: SkuLine[];
  motherDoors: MotherDoor[];
  splitDoors: { siteCode: string; amount: number }[];
  warnings: string[];
  dailyLines: DailySkuLine[];
}

function aeonAdjustedUpload(uploads: StoredUpload[]): StoredUpload | undefined {
  return uploads.find(row => row.kind === "split") ?? uploads.find(row => row.kind === "aeon");
}

function remapAeonDaily(dailyLines: DailySkuLine[], adjusted: StoredUpload | undefined): DailySkuLine[] {
  if (!adjusted) return dailyLines;
  const byItem = new Map<string, string>();
  for (const line of adjusted.skuLines) {
    const item = aeonItemCode(line.itemCode || "");
    if (item && line.brandCode) byItem.set(item, line.brandCode);
  }
  if (byItem.size === 0) return dailyLines;
  const remapped = new Map<string, DailySkuLine>();
  for (const line of dailyLines) {
    const brandCode = byItem.get(aeonItemCode(line.sku)) || line.brandCode;
    addDaily(remapped, { ...line, brandCode });
  }
  return finishDaily(remapped);
}

function combineAeon(month: string, uploads: StoredUpload[]): CombinedReport {
  const sales = uploads.find(row => row.kind === "cashier");
  const adjusted = aeonAdjustedUpload(uploads);
  const dailyLines = remapAeonDaily(sales?.dailyLines ?? [], adjusted);
  const brandDoors = adjusted?.brandDoors ?? (dailyLines.length ? brandDoorsFromDaily(dailyLines) : sales?.brandDoors ?? []);
  const skuLines = adjusted?.skuLines ?? (dailyLines.length ? skuLinesFromDaily(dailyLines) : sales?.skuLines ?? []);
  const warnings = uploads.flatMap(row => row.warnings).filter(warning => {
    if (adjusted && warning.includes("no brand yet")) return false;
    return true;
  });
  if (sales && !adjusted) {
    warnings.push("Upload the AEON adjusted workbook for the mapped brand totals. Daily sales can still be used with the duty record.");
  }
  if (adjusted && dailyLines.some(row => !row.brandCode || row.brandCode === "UNMAPPED")) {
    warnings.push("Some sales-report items are still not in the adjusted workbook.");
  }
  if (sales && adjusted) {
    const salesTotal = round2((sales.dailyLines ?? sales.brandDoors ?? []).reduce((sum, row) => sum + row.amount, 0));
    const adjustedTotal = round2(adjusted.brandDoors.reduce((sum, row) => sum + row.amount, 0));
    if (Math.abs(salesTotal - adjustedTotal) > 0.05) {
      warnings.push(`The AEON sales report total is HK$${salesTotal.toLocaleString("en-HK")} and the adjusted workbook is HK$${adjustedTotal.toLocaleString("en-HK")}.`);
    }
  }
  return {
    channel: "AEON",
    month,
    uploads: uploads.map(row => ({ kind: row.kind, filename: row.filename, uploadedAt: row.uploadedAt })),
    brandDoors,
    skuLines,
    motherDoors: [],
    splitDoors: [],
    warnings,
    dailyLines,
  };
}

export function combineUploads(channel: Channel, month: string, uploads: StoredUpload[]): CombinedReport {
  if (channel === "AEON") return combineAeon(month, uploads);
  const cashier = uploads.find(row => row.kind === "cashier" || row.kind === "aeon");
  const split = uploads.find(row => row.kind === "split");
  const brands = new Map<string, BrandDoor>();
  for (const row of cashier?.brandDoors ?? []) addBrand(brands, row.siteCode, row.brandCode, row.qty, row.amount);
  for (const row of split?.brandDoors ?? []) addBrand(brands, row.siteCode, row.brandCode, row.qty, row.amount);
  const skuLines = [...(cashier?.skuLines ?? []), ...(split?.skuLines ?? [])];
  const splitByDoor = new Map<string, number>();
  for (const row of split?.brandDoors ?? []) splitByDoor.set(row.siteCode, (splitByDoor.get(row.siteCode) ?? 0) + row.amount);
  const warnings = uploads.flatMap(row => row.warnings);
  if ((channel === "LOGON" || channel === "SOGO") && cashier && !split && (cashier.motherDoors?.length ?? 0) > 0) {
    warnings.push("A mother code is in the sales report. Upload the adjusted brand workbook before using these figures for brand targets.");
  }
  if (split) {
    for (const mother of cashier?.motherDoors ?? []) {
      if (!splitByDoor.has(mother.siteCode)) {
        warnings.push(`${mother.siteCode} has a mother code of HK$${mother.amount.toLocaleString("en-HK")} and that door is not in the adjusted file.`);
      }
    }
  }
  return {
    channel,
    month,
    uploads: uploads.map(row => ({ kind: row.kind, filename: row.filename, uploadedAt: row.uploadedAt })),
    brandDoors: finishBrands(brands),
    skuLines,
    motherDoors: cashier?.motherDoors ?? [],
    splitDoors: Array.from(splitByDoor.entries()).map(([siteCode, amount]) => ({ siteCode, amount: round2(amount) })),
    warnings,
    dailyLines: split?.dailyLines ?? [],
  };
}

export function siteKey(code: string): string {
  const trimmed = code.trim().toUpperCase();
  if (/^\d+$/.test(trimmed) && trimmed.length <= 3) return trimmed.padStart(3, "0");
  return trimmed;
}

export interface ReportDoor {
  channel: Channel;
  siteCode: string;
  initials: string;
  name: string;
  hasBa: boolean;
  baNames: string[];
  posId: string | null;
  counterId: string | null;
  counterName: string | null;
}

export function doorsInReport(channel: Channel, month: string, uploads: StoredUpload[]): ReportDoor[] {
  const combined = combineUploads(channel, month, uploads);
  const sites = new Set<string>();
  for (const row of combined.brandDoors) sites.add(siteKey(row.siteCode));
  for (const row of combined.motherDoors) sites.add(siteKey(row.siteCode));
  for (const row of combined.skuLines) sites.add(siteKey(row.siteCode));
  for (const row of combined.dailyLines) sites.add(siteKey(row.siteCode));
  return Array.from(sites).map(siteCode => {
    const known = DOOR_FALLBACK[siteCode];
    return {
      channel,
      siteCode,
      initials: known?.initials ?? siteCode,
      name: known?.name ?? "",
      hasBa: false,
      baNames: [],
      posId: null,
      counterId: null,
      counterName: null,
    };
  });
}

export function attachStaff(
  doors: ReportDoor[],
  locations: (PosLike & { siteCode?: string; isActive?: boolean })[],
  users: { id: string; name: string; role: string; isActive: boolean }[],
  assignments: { userId: string; posId: string }[],
  counters: { id: string; name: string; channel: string; members: { shopCode?: string | null; posId?: string | null }[] }[],
  owners?: { id: string; name: string; channel: string; posIds: string[] }[] | null,
): ReportDoor[] {
  return doors.map(door => {
    const inChannel = locations.filter(pos => channelKey(pos.salesChannel) === door.channel && pos.isActive !== false);
    const pos = inChannel.find(item => siteKey(item.siteCode || "") === door.siteCode)
      ?? inChannel.find(item => item.storeCode.toUpperCase() === door.initials.toUpperCase());
    const usual = counters.find(item =>
      channelKey(item.channel) === door.channel &&
      item.members.some(member => (pos && member.posId === pos.id) || (member.shopCode || "").toUpperCase() === door.initials.toUpperCase()),
    );
    const owner = owners && pos ? owners.find(item => item.posIds.includes(pos.id)) : undefined;
    const counter = owners
      ? (owner ? counters.find(item => item.id === owner.id) ?? { id: owner.id, name: owner.name, channel: owner.channel, members: [] } : undefined)
      : usual;
    const baNames = pos
      ? users.filter(user => user.isActive && user.role === "ba" && assignments.some(link => link.userId === user.id && link.posId === pos.id)).map(user => user.name)
      : [];
    return {
      ...door,
      initials: pos?.storeCode || door.initials,
      name: (pos?.storeName || "").trim() || door.name,
      hasBa: baNames.length > 0,
      baNames,
      posId: pos?.id ?? null,
      counterId: counter?.id ?? null,
      counterName: counter?.name ?? null,
    };
  });
}
