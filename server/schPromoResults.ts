import { monthEnd, monthStart, previousMonths } from "@shared/hkTime";
import { brandMatchesReportCode, channelKey } from "@shared/scheme";
import { commissionRepo } from "./commissionRepo";
import { combineUploads, DOOR_FALLBACK, listUploads, siteKey, type Channel } from "./channelImport";
import { storage } from "./storage";

const CHANNELS: Channel[] = ["SOGO", "LOGON", "AEON"];

function schChannel(channel: string): string {
  const key = channelKey(channel);
  if (key === "LOGON") return "LOG-ON";
  if (key === "SOGO") return "SOGO";
  if (key === "AEON") return "AEON";
  return channel;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function daysInMonth(month: string): number {
  return Number(monthEnd(month).slice(8, 10)) || 30;
}

function doorDisplayName(channelLabel: string, siteCode: string): string {
  const key = siteKey(siteCode);
  const fb = DOOR_FALLBACK[key] || DOOR_FALLBACK[siteCode.trim().toUpperCase()];
  if (fb) return `${channelLabel} ${fb.initials} ${fb.name}`;
  return `${channelLabel} ${siteCode.trim() || "Unknown"}`;
}

function primaryBrandCode(brand: { initials?: string | null; name: string } | undefined, fallback: string): string {
  const fromInitials = (brand?.initials || "").split(",")[0].trim().toUpperCase();
  if (fromInitials) return fromInitials;
  const clean = fallback.trim().toUpperCase();
  if (clean) return clean;
  return (brand?.name || "").trim().slice(0, 4).toUpperCase();
}

export async function promoResultsPayload(month: string) {
  const prevMonth = previousMonths(month, 1)[0];
  const start = monthStart(month);
  const end = monthEnd(month);
  const prevStart = monthStart(prevMonth);
  const prevEnd = monthEnd(prevMonth);
  const prevDays = daysInMonth(prevMonth);

  const [
    brands, locations, legacyCounters, commissionCounters,
    monthSalesEntries, prevSalesEntries, promotions, allPromoResults, monthPromoDeductions,
  ] = await Promise.all([
    storage.getBrands(),
    storage.getPosLocations(),
    storage.getCounters(),
    commissionRepo().listCounters(),
    storage.getSalesEntries({ startDate: start, endDate: end }),
    storage.getSalesEntries({ startDate: prevStart, endDate: prevEnd }),
    storage.getPromotions(),
    storage.getPromotionResults(),
    storage.getPromotionDeductions({ startDate: start, endDate: end }),
  ]);

  const brandById = new Map(brands.map((b) => [b.id, b]));
  const channelByCounterId = new Map<string, Channel>();
  const registerChannel = (id: string, raw: string | null | undefined) => {
    const key = channelKey(raw || "");
    if (key === "AEON" || key === "LOGON" || key === "SOGO") channelByCounterId.set(id, key);
  };
  for (const loc of locations) registerChannel(loc.id, loc.salesChannel);
  for (const c of commissionCounters) {
    registerChannel(c.id, c.channel);
    for (const m of c.members) if (m.posId) registerChannel(m.posId, c.channel);
  }
  for (const c of legacyCounters) {
    if (!channelByCounterId.has(c.id)) registerChannel(c.id, c.name);
  }

  const channelBrandDaily: Array<{
    channel: string;
    brandCode: string;
    source: "aeon_daily_report" | "logon_daily_report" | "sogo_daily_report" | "ba_daily_scaled" | "ba_daily_raw";
    monthlyReportTotalHkd: number;
    prevMonthAvgDailyHkd: number;
    daily: Array<{ date: string; salesHkd: number; units: number }>;
    doorDaily: Array<{ siteCode: string; doorName: string; prevMonthAvgDailyHkd: number; daily: Array<{ date: string; salesHkd: number; units: number }> }>;
  }> = [];

  const channelSkuMap = new Map<string, {
    channel: string; brandCode: string; siteCode: string; doorName: string; skuCode: string; skuName: string; date: string; salesHkd: number; units: number;
  }>();

  for (const channel of CHANNELS) {
    const [uploads, prevUploads] = await Promise.all([
      listUploads(channel, month),
      listUploads(channel, prevMonth),
    ]);
    const combined = combineUploads(channel, month, uploads);
    const prevCombined = combineUploads(channel, prevMonth, prevUploads);
    const outChannel = schChannel(channel);

    const reportTotals = new Map<string, number>();
    for (const row of combined.brandDoors) {
      const brand = brands.find((b) => brandMatchesReportCode(b, row.brandCode));
      const code = primaryBrandCode(brand, row.brandCode);
      reportTotals.set(code, round2((reportTotals.get(code) || 0) + (Number(row.amount) || 0)));
    }
    const prevReportTotals = new Map<string, number>();
    const prevDoorTotals = new Map<string, number>();
    for (const row of prevCombined.brandDoors) {
      const brand = brands.find((b) => brandMatchesReportCode(b, row.brandCode));
      const code = primaryBrandCode(brand, row.brandCode);
      const amt = Number(row.amount) || 0;
      prevReportTotals.set(code, round2((prevReportTotals.get(code) || 0) + amt));
      const dk = `${code}|${siteKey(row.siteCode)}`;
      prevDoorTotals.set(dk, round2((prevDoorTotals.get(dk) || 0) + amt));
    }

    if (combined.dailyLines.length > 0) {
      const reportSource = channel === "AEON" ? "aeon_daily_report" : channel === "LOGON" ? "logon_daily_report" : "sogo_daily_report";
      const byBrandDate = new Map<string, Map<string, { salesHkd: number; units: number }>>();
      const byBrandDoorDate = new Map<string, Map<string, Map<string, { salesHkd: number; units: number }>>>();
      for (const line of combined.dailyLines) {
        const brand = brands.find((b) => brandMatchesReportCode(b, line.brandCode));
        const code = primaryBrandCode(brand, line.brandCode);
        const amt = Number(line.amount) || 0;
        const qty = Number(line.qty) || 0;
        const dateMap = byBrandDate.get(code) ?? new Map<string, { salesHkd: number; units: number }>();
        const prev = dateMap.get(line.date) ?? { salesHkd: 0, units: 0 };
        prev.salesHkd = round2(prev.salesHkd + amt);
        prev.units += qty;
        dateMap.set(line.date, prev);
        byBrandDate.set(code, dateMap);

        const sCode = siteKey(line.siteCode);
        const doorMap = byBrandDoorDate.get(code) ?? new Map<string, Map<string, { salesHkd: number; units: number }>>();
        const dDateMap = doorMap.get(sCode) ?? new Map<string, { salesHkd: number; units: number }>();
        const dPrev = dDateMap.get(line.date) ?? { salesHkd: 0, units: 0 };
        dPrev.salesHkd = round2(dPrev.salesHkd + amt);
        dPrev.units += qty;
        dDateMap.set(line.date, dPrev);
        doorMap.set(sCode, dDateMap);
        byBrandDoorDate.set(code, doorMap);

        const skuCode = String(line.sku || "").trim();
        if (skuCode) {
          const skuKey = [outChannel, code, sCode, skuCode, line.date].join("|");
          const existing = channelSkuMap.get(skuKey);
          if (existing) {
            existing.salesHkd = round2(existing.salesHkd + amt);
            existing.units += qty;
          } else {
            channelSkuMap.set(skuKey, {
              channel: outChannel, brandCode: code, siteCode: sCode,
              doorName: doorDisplayName(outChannel, sCode),
              skuCode, skuName: String(line.name || skuCode).trim() || skuCode,
              date: line.date, salesHkd: round2(amt), units: qty,
            });
          }
        }
      }
      for (const [brandCode, dateMap] of Array.from(byBrandDate.entries())) {
        const daily = Array.from(dateMap.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([date, val]) => ({ date, salesHkd: val.salesHkd, units: val.units }));
        const total = reportTotals.get(brandCode) ?? round2(daily.reduce((acc, d) => acc + d.salesHkd, 0));
        const prevTotal = prevReportTotals.get(brandCode) ?? 0;
        const doorMap = byBrandDoorDate.get(brandCode) ?? new Map();
        const doorDaily = Array.from(doorMap.entries()).map(([sCode, dMap]) => {
          const dPrevTotal = prevDoorTotals.get(`${brandCode}|${sCode}`) ?? 0;
          return {
            siteCode: sCode,
            doorName: doorDisplayName(outChannel, sCode),
            prevMonthAvgDailyHkd: dPrevTotal > 0 ? round2(dPrevTotal / prevDays) : 0,
            daily: Array.from(dMap.entries())
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([date, val]) => ({ date, salesHkd: val.salesHkd, units: val.units })),
          };
        });
        channelBrandDaily.push({
          channel: outChannel, brandCode, source: reportSource,
          monthlyReportTotalHkd: total,
          prevMonthAvgDailyHkd: prevTotal > 0 ? round2(prevTotal / prevDays) : 0,
          daily,
          doorDaily,
        });
      }
      continue;
    }

    const byBrandDate = new Map<string, Map<string, { salesHkd: number; units: number }>>();
    for (const entry of monthSalesEntries) {
      if (channelByCounterId.get(entry.counterId) !== channel) continue;
      const brand = brandById.get(entry.brandId);
      if (!brand) continue;
      const code = primaryBrandCode(brand, brand.name);
      const dateMap = byBrandDate.get(code) ?? new Map<string, { salesHkd: number; units: number }>();
      const prev = dateMap.get(entry.date) ?? { salesHkd: 0, units: 0 };
      prev.salesHkd = round2(prev.salesHkd + (Number(entry.amount) || 0));
      prev.units += Number(entry.units) || 0;
      dateMap.set(entry.date, prev);
      byBrandDate.set(code, dateMap);
    }

    const prevBaTotals = new Map<string, number>();
    for (const entry of prevSalesEntries) {
      if (channelByCounterId.get(entry.counterId) !== channel) continue;
      const brand = brandById.get(entry.brandId);
      if (!brand) continue;
      const code = primaryBrandCode(brand, brand.name);
      prevBaTotals.set(code, round2((prevBaTotals.get(code) || 0) + (Number(entry.amount) || 0)));
    }

    for (const [brandCode, dateMap] of Array.from(byBrandDate.entries())) {
      const rawDaily = Array.from(dateMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, val]) => ({ date, salesHkd: val.salesHkd, units: val.units }));
      const rawSum = rawDaily.reduce((s, d) => s + d.salesHkd, 0);
      const reportTotal = reportTotals.get(brandCode) || 0;
      const canScale = reportTotal > 0 && rawSum > 0;
      const scale = canScale ? reportTotal / rawSum : 1;
      const daily = canScale
        ? rawDaily.map((d) => ({ ...d, salesHkd: round2(d.salesHkd * scale) }))
        : rawDaily;
      const prevTotal = prevReportTotals.get(brandCode) || prevBaTotals.get(brandCode) || 0;
      channelBrandDaily.push({
        channel: outChannel, brandCode,
        source: canScale ? "ba_daily_scaled" : "ba_daily_raw",
        monthlyReportTotalHkd: reportTotal > 0 ? reportTotal : round2(rawSum),
        prevMonthAvgDailyHkd: prevTotal > 0 ? round2(prevTotal / prevDays) : 0,
        daily,
        doorDaily: [],
      });
    }
  }

  const gwpByPromo = new Map<string, number>();
  for (const r of allPromoResults) {
    if (r.date < start || r.date > end) continue;
    gwpByPromo.set(r.promotionId, (gwpByPromo.get(r.promotionId) || 0) + (Number(r.gwpGiven) || 0));
  }
  const dedByPromo = new Map<string, { count: number; totalHkd: number }>();
  for (const d of monthPromoDeductions) {
    const prev = dedByPromo.get(d.promotionId) ?? { count: 0, totalHkd: 0 };
    prev.count += Number(d.redemptionCount) || 0;
    prev.totalHkd = round2(prev.totalHkd + (Number(d.totalDeduction) || 0));
    dedByPromo.set(d.promotionId, prev);
  }

  const promoRedemptions = promotions
    .filter((p) => p.startDate <= end && p.endDate >= start)
    .map((p) => {
      const brand = p.brandId ? brandById.get(p.brandId) : undefined;
      const gwpGiven = gwpByPromo.get(p.id) || 0;
      const ded = dedByPromo.get(p.id) ?? { count: 0, totalHkd: 0 };
      const chKey = channelKey(p.shopLocation || "");
      return {
        promotionId: p.id, promoName: p.name,
        brandCode: brand ? primaryBrandCode(brand, brand.name) : "",
        channel: chKey ? schChannel(chKey) : (p.shopLocation || ""),
        startDate: p.startDate, endDate: p.endDate,
        gwpGiven, redemptionCount: ded.count, totalDeductionHkd: ded.totalHkd,
      };
    })
    .filter((row) => row.gwpGiven > 0 || row.redemptionCount > 0);

  return {
    month,
    channelBrandDaily: channelBrandDaily.sort(
      (a, b) => a.channel.localeCompare(b.channel) || a.brandCode.localeCompare(b.brandCode)
    ),
    channelDailySku: Array.from(channelSkuMap.values()).sort(
      (a, b) => a.channel.localeCompare(b.channel) || a.brandCode.localeCompare(b.brandCode) || a.skuCode.localeCompare(b.skuCode) || a.date.localeCompare(b.date)
    ),
    aeonDailySku: Array.from(channelSkuMap.values())
      .filter((r) => r.channel === "AEON")
      .sort((a, b) => a.brandCode.localeCompare(b.brandCode) || a.skuCode.localeCompare(b.skuCode) || a.date.localeCompare(b.date)),
    promoRedemptions,
  };
}
