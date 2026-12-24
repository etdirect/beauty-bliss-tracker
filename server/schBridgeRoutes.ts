import type { Express, Request, Response } from "express";
import { monthEnd, monthStart, previousMonths } from "@shared/hkTime";
import { brandMatchesReportCode, channelKey } from "@shared/scheme";
import { commissionRepo } from "./commissionRepo";
import { monthFigures } from "./commissionCompute";
import {
  attachStaff,
  combineUploads,
  doorsInReport,
  listUploads,
  siteKey,
  type Channel,
} from "./channelImport";
import { storage } from "./storage";

const CHANNELS: Channel[] = ["SOGO", "LOGON", "AEON"];

function authorizeInternal(req: Request, res: Response): boolean {
  const secret = req.headers["x-internal-key"];
  if (!secret || secret !== process.env.INTERNAL_API_KEY) {
    res.status(401).json({ error: "Unauthorized" });
    return false;
  }
  return true;
}

function parseMonth(req: Request, res: Response): string | null {
  const month = String(req.query.month || "").trim();
  if (!/^\d{4}-\d{2}$/.test(month)) {
    res.status(400).json({ error: "month must be YYYY-MM" });
    return null;
  }
  const monthNumber = Number(month.slice(5, 7));
  if (monthNumber < 1 || monthNumber > 12) {
    res.status(400).json({ error: "month must be YYYY-MM" });
    return null;
  }
  return month;
}

function schChannel(channel: string): string {
  const key = channelKey(channel);
  if (key === "LOGON") return "LOG-ON";
  if (key === "SOGO") return "SOGO";
  if (key === "AEON") return "AEON";
  return channel;
}

function mapSkuCategory(category: string): string {
  const text = category.trim().toLowerCase();
  if (text.includes("hair")) return "Haircare";
  if (text.includes("body")) return "Bodycare";
  if (text.includes("skin")) return "Skincare";
  return category.trim() || "Skincare";
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

async function storeSales(counterId: string, month: string): Promise<{
  netSalesHkd: number;
  posFigureHkd: number;
  targetHkd: number;
}> {
  const repo = commissionRepo();
  const counters = await repo.listCounters();
  const counter = counters.find((row) => row.id === counterId);
  if (!counter) return { netSalesHkd: 0, posFigureHkd: 0, targetHkd: 0 };
  const fig = await monthFigures(counter, month);
  const actualTotal = fig.actuals.length ? fig.actuals.reduce((sum, row) => sum + row.actualAmount, 0) : null;
  const provisional = Array.from(fig.daily.values()).reduce((sum, amount) => sum + amount, 0);
  const published = (await repo.listBrandTargets(counter.id, month)).filter((row) => row.status === "published");
  const brandTargetSum = published.reduce((sum, row) => sum + row.finalTarget, 0);
  const counterTarget = await repo.getCounterTarget(counter.id, month);
  const targetHkd = counterTarget?.finalCounterTarget
    || brandTargetSum
    || counter.minTarget
    || 0;
  return {
    netSalesHkd: round2(actualTotal ?? provisional),
    posFigureHkd: round2(fig.posTill),
    targetHkd: round2(targetHkd),
  };
}

async function counterSummaryRows(month: string) {
  const repo = commissionRepo();
  const counters = (await repo.listCounters()).filter((counter) => counter.isActive);
  const prevMonth = previousMonths(month, 1)[0];
  const rows = [];
  for (const counter of counters) {
    const current = await storeSales(counter.id, month);
    const previous = prevMonth ? await storeSales(counter.id, prevMonth) : { netSalesHkd: 0, posFigureHkd: 0, targetHkd: 0 };
    rows.push({
      month,
      counterName: counter.name,
      counter_name: counter.name,
      channel: schChannel(counter.channel),
      storeCode: counter.code,
      netSalesHkd: current.netSalesHkd,
      net_sales_hkd: current.netSalesHkd,
      prevMonthSalesHkd: previous.netSalesHkd,
      prev_month_sales_hkd: previous.netSalesHkd,
      targetHkd: current.targetHkd,
      target_hkd: current.targetHkd,
      posFigureHkd: current.posFigureHkd,
      pos_figure_hkd: current.posFigureHkd,
      source: "tracker_bridge",
      notes: "",
    });
  }
  return rows.sort((a, b) => a.channel.localeCompare(b.channel) || a.counterName.localeCompare(b.counterName));
}

async function skuMatrixRows(month: string) {
  const repo = commissionRepo();
  const [locations, brands, users, assignments, counters] = await Promise.all([
    storage.getPosLocations(),
    storage.getBrands(),
    storage.getUsers(),
    storage.getUserPosAssignments(),
    repo.listCounters(),
  ]);
  const totals = new Map<string, {
    skuCode: string;
    skuName: string;
    counterName: string;
    brandCode: string;
    brandName: string;
    category: string;
    units: number;
    netSalesHkd: number;
    store: string;
    channel: string;
  }>();

  for (const channel of CHANNELS) {
    const uploads = await listUploads(channel, month);
    const combined = combineUploads(channel, month, uploads);
    const doors = attachStaff(doorsInReport(channel, month, uploads), locations, users, assignments, counters, null);
    for (const line of combined.skuLines) {
      const door = doors.find((item) => item.siteCode === siteKey(line.siteCode));
      const brand = brands.find((item) => brandMatchesReportCode(item, line.brandCode));
      const skuCode = String(line.sku || "").trim();
      const counterName = door?.counterName || door?.name || line.siteCode;
      if (!skuCode || !counterName) continue;
      const key = `${skuCode}|${counterName}`;
      const existing = totals.get(key);
      const brandCode = (brand?.initials || line.brandCode || "").split(",")[0].trim().toUpperCase() || line.brandCode;
      if (existing) {
        existing.units += Number(line.qty) || 0;
        existing.netSalesHkd = round2(existing.netSalesHkd + (Number(line.amount) || 0));
      } else {
        totals.set(key, {
          skuCode,
          skuName: String(line.name || skuCode).trim() || skuCode,
          counterName,
          brandCode,
          brandName: brand?.name || "",
          category: mapSkuCategory(brand?.category || ""),
          units: Number(line.qty) || 0,
          netSalesHkd: round2(Number(line.amount) || 0),
          store: door?.name || counterName,
          channel: schChannel(channel),
        });
      }
    }
  }

  return Array.from(totals.values())
    .map((row) => ({
      ...row,
      sku_code: row.skuCode,
      sku_name: row.skuName,
      counter_name: row.counterName,
      brand_code: row.brandCode,
      net_sales_hkd: row.netSalesHkd,
      source: "tracker_bridge",
    }))
    .sort((a, b) => a.counterName.localeCompare(b.counterName) || a.skuCode.localeCompare(b.skuCode));
}

function payoutStructure(scheme: {
  rewardBasis: string;
  rewardAmount: number;
  rewardPerAmountUnit: number | null;
  threshold: number;
}): string {
  if (scheme.rewardBasis === "per_unit") return `HK$${scheme.rewardAmount} per unit after ${scheme.threshold}`;
  if (scheme.rewardBasis === "per_amount") {
    return `HK$${scheme.rewardAmount} per HK$${scheme.rewardPerAmountUnit || 0}`;
  }
  if (scheme.rewardBasis === "per_transaction") return `HK$${scheme.rewardAmount} per qualifying transaction`;
  return `HK$${scheme.rewardAmount} fixed after ${scheme.threshold}`;
}

function nextMonth(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, monthNumber, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

async function incentiveRowsForMonth(month: string, part: "Last Month Result" | "Next Month Confirmed") {
  const [schemes, brands, locations, progress] = await Promise.all([
    storage.getIncentiveSchemesByMonth(month),
    storage.getBrands(),
    storage.getPosLocations(),
    storage.getIncentiveProgressByStoreBulk(month),
  ]);
  const counters = await commissionRepo().listCounters();
  const locationName = new Map(locations.map((row) => [row.id, row.storeName || row.storeCode]));
  const counterNameByPos = new Map<string, string>();
  for (const counter of counters) {
    for (const member of counter.members) {
      if (member.posId) counterNameByPos.set(member.posId, counter.name);
    }
  }

  const rows = [];
  for (const scheme of schemes.filter((row) => row.isActive)) {
    const brand = brands.find((item) => item.id === scheme.targetId)
      || brands.find((item) => item.name === scheme.targetName);
    const brandCode = (brand?.initials || "").split(",")[0].trim().toUpperCase()
      || (scheme.targetName || scheme.name).slice(0, 8).toUpperCase();
    const byStore = progress[scheme.id] || {};
    const storeTotals = Object.entries(byStore).map(([posOrCounterId, value]) => {
      const name = counterNameByPos.get(posOrCounterId) || locationName.get(posOrCounterId) || posOrCounterId;
      return { store: name, value: Number(value) || 0 };
    });
    const actual = storeTotals.reduce((sum, row) => sum + row.value, 0);
    const ranked = [...storeTotals].sort((a, b) => b.value - a.value);
    const strong = ranked.filter((row) => row.value >= scheme.threshold).map((row) => row.store);
    const weak = ranked.filter((row) => row.value < scheme.threshold).map((row) => row.store);
    const unitsMetric = scheme.category === "brand_units" || scheme.category === "product_units";
    rows.push({
      month,
      part,
      brandCode,
      brand_code: brandCode,
      skuOrPromoName: scheme.name,
      sku_or_promo_name: scheme.name,
      payoutStructure: payoutStructure(scheme),
      payout_structure: payoutStructure(scheme),
      minTarget: String(scheme.threshold ?? ""),
      min_target: String(scheme.threshold ?? ""),
      startDate: monthStart(month),
      start_date: monthStart(month),
      endDate: monthEnd(month),
      end_date: monthEnd(month),
      actualUnits: unitsMetric ? Math.round(actual) : 0,
      actual_units: unitsMetric ? Math.round(actual) : 0,
      baselineUnits: Math.round(scheme.threshold || 0),
      baseline_units: Math.round(scheme.threshold || 0),
      totalPayoutHkd: 0,
      total_payout_hkd: 0,
      incrementalSalesHkd: unitsMetric ? 0 : round2(actual),
      incremental_sales_hkd: unitsMetric ? 0 : round2(actual),
      strongCounters: strong.join(", "),
      strong_counters: strong.join(", "),
      weakCounters: weak.join(", "),
      weak_counters: weak.join(", "),
      notes: scheme.notes || "",
      owner: "",
      category: scheme.category,
      metric: scheme.metric,
      progressByStore: storeTotals,
      schemeId: scheme.id,
    });
  }
  return rows;
}

async function baIncentiveRows(month: string) {
  const lastMonth = await incentiveRowsForMonth(month, "Last Month Result");
  const confirmed = await incentiveRowsForMonth(nextMonth(month), "Next Month Confirmed");
  return [...lastMonth, ...confirmed];
}

export function registerSchBridgeRoutes(app: Express): void {
  app.get("/api/internal/counter-summary", async (req, res) => {
    if (!authorizeInternal(req, res)) return;
    const month = parseMonth(req, res);
    if (!month) return;
    try {
      res.json(await counterSummaryRows(month));
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to load counter summary" });
    }
  });

  app.get("/api/internal/sku-matrix", async (req, res) => {
    if (!authorizeInternal(req, res)) return;
    const month = parseMonth(req, res);
    if (!month) return;
    try {
      res.json(await skuMatrixRows(month));
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to load SKU matrix" });
    }
  });

  app.get("/api/internal/ba-incentives", async (req, res) => {
    if (!authorizeInternal(req, res)) return;
    const month = parseMonth(req, res);
    if (!month) return;
    try {
      res.json(await baIncentiveRows(month));
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to load BA incentives" });
    }
  });
}
