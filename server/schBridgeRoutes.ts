import type { Express, Request, Response } from "express";
import { monthEnd, monthStart, previousMonths } from "@shared/hkTime";
import { reportSalesForDoor, reportSalesOnDates, workedDatesForShop } from "@shared/dutySales";
import { brandMatchesReportCode, channelKey } from "@shared/scheme";
import { commissionRepo, type SchemeCounter } from "./commissionRepo";
import { monthFigures, shopsForCounterMonth } from "./commissionCompute";
import {
  attachStaff,
  combineUploads,
  DOOR_FALLBACK,
  doorsInReport,
  listUploads,
  siteKey,
  type Channel,
  type ReportDoor,
  type StoredUpload,
} from "./channelImport";
import { storage } from "./storage";
import { promoResultsPayload } from "./schPromoResults";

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

const CHANNEL_SORT: Record<string, number> = { AEON: 0, "LOG-ON": 1, SOGO: 2 };

function summaryRow(input: {
  month: string;
  counterName: string;
  channel: string;
  storeCode: string;
  netSalesHkd: number;
  prevMonthSalesHkd: number;
  targetHkd: number;
  posFigureHkd: number;
  hasBa: boolean;
  notes?: string;
}) {
  return {
    month: input.month,
    counterName: input.counterName,
    counter_name: input.counterName,
    channel: input.channel,
    storeCode: input.storeCode,
    netSalesHkd: input.netSalesHkd,
    net_sales_hkd: input.netSalesHkd,
    prevMonthSalesHkd: input.prevMonthSalesHkd,
    prev_month_sales_hkd: input.prevMonthSalesHkd,
    targetHkd: input.targetHkd,
    target_hkd: input.targetHkd,
    posFigureHkd: input.posFigureHkd,
    pos_figure_hkd: input.posFigureHkd,
    hasBa: input.hasBa,
    has_ba: input.hasBa,
    source: "tracker_bridge",
    notes: input.notes ?? "",
  };
}

function reportDoorLabel(door: ReportDoor): string {
  if (door.counterName) return door.counterName;
  const place = [door.initials, door.name].filter(Boolean).join(" ").trim();
  if (place) return `${schChannel(door.channel)} ${place}`.trim();
  return `${schChannel(door.channel)} ${door.siteCode}`.trim();
}

function withNoBaLabel(name: string): string {
  return /\(no BA\)\s*$/i.test(name) ? name : `${name} (no BA)`;
}

function coveredByBaCounter(door: ReportDoor, counters: SchemeCounter[]): boolean {
  if (door.counterId && counters.some((counter) => counter.id === door.counterId)) return true;
  return counters.some((counter) => {
    if (channelKey(counter.channel) !== door.channel) return false;
    return counter.members.some((member) => {
      if (door.posId && member.posId === door.posId) return true;
      const shop = (member.shopCode || member.storeCode || "").toUpperCase();
      return Boolean(shop) && shop === door.initials.toUpperCase();
    });
  });
}

function aeonSiteCode(shopCode: string, loc?: { siteCode?: string | null; storeCode?: string | null }): string {
  if (loc?.siteCode && loc.siteCode.trim()) return siteKey(loc.siteCode);
  const code = shopCode.trim().toUpperCase();
  const fallback = Object.entries(DOOR_FALLBACK).find(([, info]) => info.initials.toUpperCase() === code);
  if (fallback) return siteKey(fallback[0]);
  return siteKey(loc?.storeCode || code);
}

function aeonShopLabel(shopCode: string, loc?: { storeName?: string | null; storeCode?: string | null }): string {
  const code = (loc?.storeCode || shopCode).trim().toUpperCase();
  const fallback = Object.values(DOOR_FALLBACK).find((info) => info.initials.toUpperCase() === code);
  const rawName = (loc?.storeName || "").trim();
  const cleanName = rawName && !/\(auto-created\)/i.test(rawName) ? rawName : (fallback?.name || "");
  if (cleanName) {
    const upper = cleanName.toUpperCase();
    if (upper.startsWith("AEON ")) return cleanName;
    if (upper.startsWith(`${code} `)) return `AEON ${cleanName}`;
    return `AEON ${code} ${cleanName}`.trim();
  }
  return `AEON ${code}`.trim();
}

function aeonRowRank(row: { channel: string; counterName: string; hasBa: boolean }): number {
  if (row.channel !== "AEON") return 0;
  if (/^AEON\s+KH\b/i.test(row.counterName)) return 0;
  if (/^AEON\s+SK\b/i.test(row.counterName)) return 1;
  if (/^AEON\s+BA\s*\(on-duty\)/i.test(row.counterName)) return 2;
  return row.hasBa ? 3 : 4;
}

async function counterSummaryRows(month: string) {
  const repo = commissionRepo();
  const [countersAll, locations, users, assignments, brands] = await Promise.all([
    repo.listCounters(),
    storage.getPosLocations(),
    storage.getUsers(),
    storage.getUserPosAssignments(),
    storage.getBrands(),
  ]);
  const counters = countersAll.filter((counter) => counter.isActive);
  const prevMonth = previousMonths(month, 1)[0];

  const uploadsByKey = new Map<string, StoredUpload[]>();
  const loadUploads = async (channel: Channel, oneMonth: string) => {
    const key = `${channel}|${oneMonth}`;
    const cached = uploadsByKey.get(key);
    if (cached) return cached;
    const uploads = await listUploads(channel, oneMonth);
    uploadsByKey.set(key, uploads);
    return uploads;
  };
  const reportTotal = async (channel: Channel, oneMonth: string | undefined, siteCode: string) => {
    if (!oneMonth) return 0;
    const uploads = await loadUploads(channel, oneMonth);
    const combined = combineUploads(channel, oneMonth, uploads);
    const brandRows = reportSalesForDoor(combined.brandDoors, siteCode, brands, brandMatchesReportCode);
    return round2(brandRows.reduce((sum, row) => sum + row.amount, 0));
  };

  const aeonSplitSummary = async (counter: SchemeCounter, oneMonth: string) => {
    const ids = await shopsForCounterMonth(counter, oneMonth);
    const fig = await monthFigures(counter, oneMonth, ids);
    const uploads = await loadUploads("AEON", oneMonth);
    const combined = combineUploads("AEON", oneMonth, uploads);
    const published = (await repo.listBrandTargets(counter.id, oneMonth)).filter((row) => row.status === "published");
    const brandTargetSum = published.reduce((sum, row) => sum + row.finalTarget, 0);
    const counterTarget = await repo.getCounterTarget(counter.id, oneMonth);
    const targetHkd = round2(
      counterTarget?.finalCounterTarget
      || brandTargetSum
      || counter.minTarget
      || 0,
    );

    const shops = counter.members.map((member) => {
      const shopCode = (member.shopCode || member.storeCode || "").trim().toUpperCase();
      const loc = locations.find((item) => member.posId && item.id === member.posId)
        ?? locations.find(
          (item) =>
            item.isActive !== false
            && channelKey(item.salesChannel) === "AEON"
            && item.storeCode.toUpperCase() === shopCode,
        );
      const posId = member.posId || loc?.id || null;
      const siteCode = aeonSiteCode(shopCode, loc);
      const label = aeonShopLabel(shopCode, loc);

      // Full-month store sales: prefer uploaded AEON report, fall back to saved shop actuals or typed daily sales.
      const reportRows = reportSalesForDoor(combined.brandDoors, siteCode, brands, brandMatchesReportCode);
      let monthlySalesHkd = round2(reportRows.reduce((sum, row) => sum + row.amount, 0));
      if (reportRows.length === 0 && posId) {
        if (fig.shopActual.has(posId)) {
          monthlySalesHkd = round2(fig.shopActual.get(posId) ?? 0);
        } else {
          let typedTotal = 0;
          Array.from(fig.daily.entries()).forEach(([key, amount]) => {
            if (key.startsWith(`${posId}|`)) typedTotal += amount;
          });
          monthlySalesHkd = round2(typedTotal);
        }
      }

      // BA on-duty sales: daily sales report on WORKED days for this shop, or typed BA sales on those days.
      const dates = posId ? workedDatesForShop(fig.duty, posId) : new Set<string>();
      const workedDays = dates.size;
      let onDutySalesHkd = 0;
      if (workedDays > 0) {
        if ((combined.dailyLines?.length ?? 0) > 0) {
          onDutySalesHkd = reportSalesOnDates(combined.dailyLines, siteCode, dates, () => true);
        } else if (posId) {
          let typedDuty = 0;
          dates.forEach((date) => {
            typedDuty += fig.daily.get(`${posId}|${date}`) ?? 0;
          });
          onDutySalesHkd = round2(typedDuty);
        }
      }

      return { shopCode, label, siteCode, monthlySalesHkd, workedDays, onDutySalesHkd };
    });

    const baOnDutyTotalHkd = round2(shops.reduce((sum, s) => sum + s.onDutySalesHkd, 0));
    const totalWorkedDays = shops.reduce((sum, s) => sum + s.workedDays, 0);
    const dutySummary = totalWorkedDays > 0
      ? shops.filter((s) => s.workedDays > 0).map((s) => `${s.workedDays}d ${s.shopCode}`).join(" + ")
      : "duty record pending";

    return { shops, baOnDutyTotalHkd, dutySummary, targetHkd };
  };

  const rows = [];
  for (const counter of counters) {
    if (channelKey(counter.channel) === "AEON" && counter.members.length > 1) {
      const current = await aeonSplitSummary(counter, month);
      const previous = prevMonth ? await aeonSplitSummary(counter, prevMonth) : null;
      for (const shop of current.shops) {
        const prevShop = previous?.shops.find((s) => s.shopCode === shop.shopCode);
        rows.push(summaryRow({
          month,
          counterName: shop.label,
          channel: "AEON",
          storeCode: shop.shopCode,
          netSalesHkd: shop.monthlySalesHkd,
          prevMonthSalesHkd: prevShop?.monthlySalesHkd ?? 0,
          targetHkd: 0,
          posFigureHkd: shop.monthlySalesHkd,
          hasBa: true,
          notes: shop.workedDays > 0
            ? `Full-month store sales (BA stationed ${shop.workedDays}d)`
            : "Full-month store sales",
        }));
      }
      rows.push(summaryRow({
        month,
        counterName: "AEON BA (on-duty)",
        channel: "AEON",
        storeCode: "AEON_BA",
        netSalesHkd: current.baOnDutyTotalHkd,
        prevMonthSalesHkd: previous?.baOnDutyTotalHkd ?? 0,
        targetHkd: current.targetHkd,
        posFigureHkd: current.baOnDutyTotalHkd,
        hasBa: true,
        notes: `BA on-duty combined (${current.dutySummary}); subset of KH + SK`,
      }));
      continue;
    }

    const current = await storeSales(counter.id, month);
    const previous = prevMonth ? await storeSales(counter.id, prevMonth) : { netSalesHkd: 0, posFigureHkd: 0, targetHkd: 0 };
    rows.push(summaryRow({
      month,
      counterName: counter.name,
      channel: schChannel(counter.channel),
      storeCode: counter.code,
      netSalesHkd: current.netSalesHkd,
      prevMonthSalesHkd: previous.netSalesHkd,
      targetHkd: current.targetHkd,
      posFigureHkd: current.posFigureHkd,
      hasBa: true,
    }));
  }

  const seenDoors = new Set<string>();
  const monthsToScan = prevMonth ? [month, prevMonth] : [month];
  for (const channel of CHANNELS) {
    const found: ReportDoor[] = [];
    for (const oneMonth of monthsToScan) {
      const uploads = await loadUploads(channel, oneMonth);
      for (const door of doorsInReport(channel, oneMonth, uploads)) {
        const key = `${door.channel}|${door.siteCode}`;
        if (seenDoors.has(key)) continue;
        seenDoors.add(key);
        found.push(door);
      }
    }
    const doors = attachStaff(found, locations, users, assignments, counters, null);
    for (const door of doors) {
      if (coveredByBaCounter(door, counters)) continue;
      const currentSales = await reportTotal(channel, month, door.siteCode);
      const previousSales = await reportTotal(channel, prevMonth, door.siteCode);
      const hasBa = door.hasBa && !/\(auto-created\)/i.test(door.name);
      const baseName = reportDoorLabel(door);
      const counterName = hasBa ? baseName : withNoBaLabel(baseName);
      rows.push(summaryRow({
        month,
        counterName,
        channel: schChannel(channel),
        storeCode: door.initials || door.siteCode,
        netSalesHkd: currentSales,
        prevMonthSalesHkd: previousSales,
        targetHkd: 0,
        posFigureHkd: currentSales,
        hasBa,
        notes: hasBa ? "" : "No BA stationed at this door",
      }));
    }
  }

  return rows.sort((a, b) => {
    const channelDelta = (CHANNEL_SORT[a.channel] ?? 99) - (CHANNEL_SORT[b.channel] ?? 99);
    const baDelta = (a.hasBa ? 0 : 1) - (b.hasBa ? 0 : 1);
    const aeonDelta = aeonRowRank(a) - aeonRowRank(b);
    return channelDelta || baDelta || aeonDelta || a.counterName.localeCompare(b.counterName);
  });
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

  const activeCounters = counters.filter((counter) => counter.isActive);
  for (const channel of CHANNELS) {
    const uploads = await listUploads(channel, month);
    const combined = combineUploads(channel, month, uploads);
    const doors = attachStaff(doorsInReport(channel, month, uploads), locations, users, assignments, activeCounters, null);
    for (const line of combined.skuLines) {
      const door = doors.find((item) => item.siteCode === siteKey(line.siteCode));
      // Only include stores with a BA stationed (active commission counters) in SKU cadence.
      if (!door || !coveredByBaCounter(door, activeCounters)) continue;
      const brand = brands.find((item) => brandMatchesReportCode(item, line.brandCode));
      const skuCode = String(line.sku || "").trim();
      const loc = door.posId ? locations.find((item) => item.id === door.posId) : undefined;
      const counterName = channel === "AEON"
        ? aeonShopLabel(door.initials || line.siteCode, loc)
        : (door.counterName || door.name || line.siteCode);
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

  app.get("/api/internal/promo-results", async (req, res) => {
    if (!authorizeInternal(req, res)) return;
    const month = parseMonth(req, res);
    if (!month) return;
    try {
      res.json(await promoResultsPayload(month));
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to load promo results" });
    }
  });
}
