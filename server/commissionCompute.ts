import { storage } from "./storage";
import { commissionRepo, type SchemeCounter } from "./commissionRepo";
import {
  applyBrandAmount,
  buildTargets,
  storeTargetBoard,
  calculateMonth,
  dutyAwareProjection,
  median,
  monthlyCommission,
  nextTierInfo,
  projectCountedSales,
  provisionalAmount,
  reconciliationGap,
  resolveCounterStarting,
  runRateProjection,
  type BrandAmountRow,
  type DutyStatus,
  type TierSlice,
} from "@shared/commission";
import { daysInMonth, hkToday, monthEnd, monthStart, previousMonths } from "@shared/hkTime";
import { resolveCounterShops } from "@shared/doorMix";
import { brandInitialSlots, brandMatchesReportCode, channelKey, posIdsForCounter } from "@shared/scheme";
import { reportSalesForDoor, reportSalesOnDates, typedSalesOnDates, workedDatesForShop } from "@shared/dutySales";
import {
  attachStaff,
  combineUploads,
  doorsInReport,
  listUploads,
  siteKey,
  type Channel,
  type ReportDoor,
  type StoredUpload,
} from "./channelImport";

export async function activeCounters(): Promise<SchemeCounter[]> {
  return (await commissionRepo().listCounters()).filter(c => c.isActive);
}

export function posIdsOf(counter: SchemeCounter): string[] {
  return counter.members.map(m => m.posId).filter((id): id is string => !!id);
}

async function salesBetween(start: string, end: string) {
  return storage.getSalesEntries({ startDate: start, endDate: end });
}

export async function shopsByCounter(month: string): Promise<Map<string, string[]>> {
  const repo = commissionRepo();
  const [counters, mixes, users, assignments, locations] = await Promise.all([
    repo.listCounters(),
    repo.listDoorMix(month),
    storage.getUsers(),
    storage.getUserPosAssignments(),
    storage.getPosLocations(),
  ]);
  return resolveCounterShops({
    counters: counters.filter(counter => counter.isActive).map(counter => ({
      id: counter.id,
      posIds: posIdsForCounter(counter, locations),
    })),
    month,
    mixes,
    assignments,
    baIds: users.filter(user => user.isActive && user.role === "ba").map(user => user.id),
  });
}

export async function shopsForCounterMonth(counter: SchemeCounter, month: string): Promise<string[]> {
  const shops = await shopsByCounter(month);
  return shops.get(counter.id) ?? posIdsOf(counter);
}

/** Null when nobody has saved a mix, so door matching stays on the usual counter members. */
export async function monthDoorOwners(month: string): Promise<{ id: string; name: string; channel: string; posIds: string[] }[] | null> {
  const mixes = await commissionRepo().listDoorMix(month);
  if (mixes.length === 0) return null;
  const [counters, shops] = await Promise.all([activeCounters(), shopsByCounter(month)]);
  return counters.map(counter => ({
    id: counter.id,
    name: counter.name,
    channel: counter.channel,
    posIds: shops.get(counter.id) ?? [],
  }));
}

export async function monthFigures(counter: SchemeCounter, month: string, shopIds?: string[]) {
  const repo = commissionRepo();
  const ids = shopIds ?? await shopsForCounterMonth(counter, month);
  const entries = (await salesBetween(monthStart(month), monthEnd(month))).filter(e => ids.includes(e.counterId));
  const daily = new Map<string, number>();
  const brands = new Map<string, number>();
  const brandsToDate = new Map<string, number>();
  const today = hkToday();
  for (const e of entries) {
    const amount = provisionalAmount(e.amount);
    const key = `${e.counterId}|${e.date}`;
    daily.set(key, (daily.get(key) ?? 0) + amount);
    brands.set(e.brandId, (brands.get(e.brandId) ?? 0) + amount);
    if (e.date <= today) brandsToDate.set(e.brandId, (brandsToDate.get(e.brandId) ?? 0) + amount);
  }
  const allowedShops = new Set(ids);
  const actuals = (await repo.listActuals(counter.id, month)).filter(row => !row.posId || allowedShops.has(row.posId));
  const duty = await repo.listDuty(counter.id, month);
  const shopActual = new Map<string, number>();
  const brandActual = new Map<string, number>();
  for (const row of actuals) {
    if (row.posId) shopActual.set(row.posId, (shopActual.get(row.posId) ?? 0) + row.actualAmount);
    brandActual.set(row.brandId, (brandActual.get(row.brandId) ?? 0) + row.actualAmount);
  }
  let posTill = 0;
  for (const id of ids) {
    const figs = await storage.getPosDailyFigures({ counterId: id, startDate: monthStart(month), endDate: monthEnd(month) });
    posTill += figs.reduce((s, f) => s + f.posFigure, 0);
  }
  return { entries, daily, brands, brandsToDate, actuals, duty, shopActual, brandActual, posTill, ids };
}

export async function calculateCounter(counter: SchemeCounter, month: string, useToDateBrands: boolean) {
  const repo = commissionRepo();
  const settings = await repo.getSettings();
  const tiers = (await repo.listTiers()).filter(t => t.tierTable === counter.tierTable);
  const ids = await shopsForCounterMonth(counter, month);
  const fig = await monthFigures(counter, month, ids);
  const targets = (await repo.listBrandTargets(counter.id, month)).filter(t => t.status === "published");
  const brandSource = useToDateBrands && month >= hkToday().slice(0, 7) ? fig.brandsToDate : fig.brands;
  const shopsWithActual = Array.from(fig.shopActual.keys());
  const coverIds = Array.from(new Set(fig.duty.flatMap(d => [d.partTimeUserId, d.partTimeUserId2]).filter((id): id is string => !!id)));
  const hourlyByUser = new Map<string, number | null>();
  for (const id of coverIds) hourlyByUser.set(id, await repo.hourlyRateFor(id, month));
  const result = calculateMonth({
    month,
    aeon: ids.length > 1,
    shopIds: ids,
    dailySales: Array.from(fig.daily.entries()).map(([k, amount]) => {
      const [posId, date] = k.split("|");
      return { posId, date, amount };
    }),
    duty: fig.duty.length
      ? fig.duty.map(d => ({
          date: d.date,
          posId: d.posId,
          status: d.status as DutyStatus,
          substitutionType: d.substitutionType,
          coverHours: d.coverHours ?? null,
          hourlyRate: d.partTimeUserId ? hourlyByUser.get(d.partTimeUserId) ?? null : null,
          hasSecondCover: !!(d.partTimeUserId2 || d.coverHours2),
          secondCoverHours: d.coverHours2 ?? null,
          secondHourlyRate: d.partTimeUserId2 ? hourlyByUser.get(d.partTimeUserId2) ?? null : null,
        }))
      : null,
    shopActuals: shopsWithActual.length ? shopsWithActual.map(posId => ({ posId, amount: fig.shopActual.get(posId) ?? 0 })) : null,
    tiers: tiers.map(stripTier),
    guaranteedRate: settings.guaranteedRate,
    threshold: settings.consecutiveDaysThreshold,
    defaultRestDays: settings.defaultRestDays,
    partTimeDayRate: settings.partTimeDayRate,
    partTimePlannedRate: settings.partTimePlannedRate,
    partTimeUnexpectedRate: settings.partTimeUnexpectedRate,
    brandTargets: targets.map(t => ({ brandId: t.brandId, target: t.finalTarget })),
    brandSales: Array.from(brandSource.entries()).map(([brandId, amount]) => ({ brandId, amount })),
    brandActuals: fig.actuals.length ? Array.from(fig.brandActual.entries()).map(([brandId, amount]) => ({ brandId, amount })) : null,
  });
  const provisional = Array.from(fig.daily.values()).reduce((s, n) => s + n, 0);
  const actualTotal = fig.actuals.length ? fig.actuals.reduce((s, a) => s + a.actualAmount, 0) : null;
  const gap = reconciliationGap(provisional, actualTotal, settings.reconciliationGapThreshold);
  return { result, settings, tiers, fig, targets, provisional, actualTotal, gap, posTill: fig.posTill };
}

function stripTier(t: { lower: number; upper: number | null; rate: number }): TierSlice {
  return { lower: t.lower, upper: t.upper, rate: t.rate };
}

export async function baForCounter(counter: SchemeCounter) {
  const ids = new Set(posIdsOf(counter));
  const [users, assigns, duty] = await Promise.all([
    storage.getUsers(),
    storage.getUserPosAssignments(),
    Promise.resolve([] as { regularUserId: string | null }[]),
  ]);
  void duty;
  const bas = users.filter(u => u.role === "ba" && u.isActive && assigns.some(a => a.userId === u.id && ids.has(a.posId)));
  return bas.map(u => ({ id: u.id, name: u.name }));
}

export async function referenceMonths(counter: SchemeCounter, month: string, historyMonths?: string[]) {
  const months = historyMonths && historyMonths.length > 0 ? historyMonths : previousMonths(month, 3);
  const idsByMonth = new Map<string, Set<string>>();
  for (const oneMonth of months) idsByMonth.set(oneMonth, new Set(await shopsForCounterMonth(counter, oneMonth)));
  const ids = await shopsForCounterMonth(counter, month);
  const repo = commissionRepo();
  const priorities = await repo.priorities();
  const priorityBrandIds = new Set(
    priorities.filter(p => p.isPriority && ids.includes(p.posId)).map(p => p.brandId),
  );
  const brands = await storage.getBrands();
  const start = monthStart(months[0] ?? month);
  const end = monthEnd(months[months.length - 1] ?? month);
  const entries = (await salesBetween(start, end)).filter(e => idsByMonth.get(e.date.slice(0, 7))?.has(e.counterId));
  const byMonthBrand = new Map<string, number>();
  for (const e of entries) {
    const key = `${e.date.slice(0, 7)}|${e.brandId}`;
    byMonthBrand.set(key, (byMonthBrand.get(key) ?? 0) + provisionalAmount(e.amount));
  }
  const monthSources: ("actual" | "entered")[] = [];
  for (const m of months) {
    const actuals = await repo.listActuals(counter.id, m);
    const allowed = idsByMonth.get(m) ?? new Set<string>();
    const actualByBrand = new Map<string, number>();
    for (const a of actuals) {
      if (a.posId && !allowed.has(a.posId)) continue;
      actualByBrand.set(a.brandId, (actualByBrand.get(a.brandId) ?? 0) + a.actualAmount);
    }
    for (const pair of Array.from(actualByBrand.entries())) byMonthBrand.set(`${m}|${pair[0]}`, pair[1]);
    monthSources.push(actuals.length > 0 ? "actual" : "entered");
  }

  const availability = await storage.getBrandPosAvailability();
  const brandIds = new Set<string>();
  for (const row of availability) if (ids.includes(row.posId)) brandIds.add(row.brandId);

  const rows = Array.from(brandIds).map(brandId => {
    const values = months.map(m => byMonthBrand.get(`${m}|${brandId}`) ?? 0);
    return {
      brandId,
      name: brands.find(b => b.id === brandId)?.name ?? brandId,
      priority: priorityBrandIds.has(brandId),
      months: values,
      median: median(values),
    };
  }).sort((a, b) => Number(b.priority) - Number(a.priority) || a.name.localeCompare(b.name));

  const counterMonths = months.map((_, i) => rows.reduce((s, r) => s + r.months[i], 0));
  const nonPriorityMonths = months.map((_, i) => rows.filter(r => !r.priority).reduce((s, r) => s + r.months[i], 0));
  return {
    months,
    monthSources,
    rows,
    counterMedian: median(counterMonths),
    nonPriorityMedian: median(nonPriorityMonths),
  };
}

export async function targetPreview(counter: SchemeCounter, month: string, input?: {
  allBrandsAdjustment?: number;
  nonPriorityExpected?: number | null;
  brandAdjustments?: Record<string, number>;
  counterStartingOverride?: number | null;
  brandStartingOverrides?: Record<string, number>;
  historyMonths?: string[];
}) {
  const repo = commissionRepo();
  const ref = await referenceMonths(counter, month, input?.historyMonths);
  const steps = await repo.listStepPlans();
  const step = steps.find(s => s.counterId === counter.id);
  const saved = await repo.getCounterTarget(counter.id, month);
  const savedBrands = await repo.listBrandTargets(counter.id, month);
  const allAdj = input?.allBrandsAdjustment ?? saved?.allBrandsAdjustment ?? 1;
  const nonPriority = input?.nonPriorityExpected ?? saved?.nonPriorityExpected ?? ref.nonPriorityMedian;
  const starting = input?.counterStartingOverride ?? resolveCounterStarting({
    minTarget: counter.minTarget,
    recentMedian: ref.counterMedian,
    stepEnabled: !!step?.enabled,
    stepStartMonth: step?.startMonth ?? null,
    month,
    medianAtStepStart: step?.medianAtStart ?? null,
  });
  const priority = ref.rows.filter(r => r.priority);
  const built = buildTargets({
    counterStarting: starting,
    minTarget: counter.minTarget,
    nonPriorityExpected: nonPriority,
    allBrandsAdjustment: allAdj,
    priority: priority.map(r => ({
      brandId: r.brandId,
      median: r.median,
      brandAdjustment: input?.brandAdjustments?.[r.brandId] ?? savedBrands.find(b => b.brandId === r.brandId)?.brandAdjustment ?? 1,
    })),
  });
  if (input?.brandStartingOverrides) {
    for (const b of built.brands) {
      const override = input.brandStartingOverrides[b.brandId];
      if (override == null) continue;
      const adj = input?.brandAdjustments?.[b.brandId] ?? savedBrands.find(s => s.brandId === b.brandId)?.brandAdjustment ?? 1;
      b.startingTarget = override;
      b.finalTarget = override * allAdj * adj;
    }
    built.finalCounterTarget = built.brands.reduce((s, b) => s + b.finalTarget, 0) + nonPriority;
    built.belowMinimum = built.finalCounterTarget < counter.minTarget;
  }
  const prevMonth = previousMonths(month, 1)[0];
  const prev = prevMonth ? await repo.listBrandTargets(counter.id, prevMonth) : [];
  let lastMonthSales = 0;
  let lastMonthBasis: "actual" | "provisional" = "provisional";
  if (prevMonth) {
    const shopIds = await shopsForCounterMonth(counter, prevMonth);
    const allowed = new Set(shopIds);
    const actuals = await repo.listActuals(counter.id, prevMonth);
    const actualByBrand = new Map<string, number>();
    for (const row of actuals) {
      if (row.posId && !allowed.has(row.posId)) continue;
      actualByBrand.set(row.brandId, (actualByBrand.get(row.brandId) ?? 0) + row.actualAmount);
    }
    const entries = (await salesBetween(monthStart(prevMonth), monthEnd(prevMonth))).filter(e => shopIds.includes(e.counterId));
    const provisionalByBrand = new Map<string, number>();
    for (const entry of entries) provisionalByBrand.set(entry.brandId, (provisionalByBrand.get(entry.brandId) ?? 0) + provisionalAmount(entry.amount));
    const brandIds = new Set<string>([...Array.from(actualByBrand.keys()), ...Array.from(provisionalByBrand.keys())]);
    for (const brandId of Array.from(brandIds)) {
      lastMonthSales += actualByBrand.has(brandId) ? (actualByBrand.get(brandId) ?? 0) : (provisionalByBrand.get(brandId) ?? 0);
    }
    if (actuals.length > 0) lastMonthBasis = "actual";
  }
  const brandAdjustments: Record<string, number> = {};
  const manualAmounts: Record<string, number | null> = {};
  const savedFinals: Record<string, number> = {};
  for (const b of savedBrands) {
    brandAdjustments[b.brandId] = b.brandAdjustment;
    manualAmounts[b.brandId] = b.manualAmount;
    savedFinals[b.brandId] = b.finalTarget;
  }
  return { ref, starting, built, saved, prev, allAdj, nonPriority, step, brandAdjustments, manualAmounts, savedFinals, lastMonth: prevMonth ?? null, lastMonthSales, lastMonthBasis };
}

export async function targetsOverview(month: string, historyMonths: string[]) {
  const counters = (await activeCounters()).slice().sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code));
  const brands = await storage.getBrands();
  const initials = new Map(brands.map(brand => [brand.id, brandInitialSlots(brand.initials)[0] || brand.name]));
  const stores = new Array<Awaited<ReturnType<typeof oneStore>>>(counters.length);
  let next = 0;
  const worker = async () => {
    while (next < counters.length) {
      const index = next;
      next += 1;
      stores[index] = await oneStore(counters[index], month, historyMonths, initials);
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, counters.length) }, () => worker()));
  return { month, stores };
}

async function oneStore(counter: SchemeCounter, month: string, historyMonths: string[], initials: Map<string, string>) {
  const preview = await targetPreview(counter, month, { historyMonths });
  const board = storeTargetBoard({
    savedStatus: preview.saved?.status ?? null,
    counterMedian: preview.ref.counterMedian,
    counterStarting: preview.starting,
    allAdj: preview.allAdj,
    rows: preview.ref.rows.map(row => ({ ...row, initials: initials.get(row.brandId) || row.name })),
    builtBrands: preview.built.brands,
    brandAdjustments: preview.brandAdjustments,
    manualAmounts: preview.manualAmounts,
    savedFinals: preview.saved ? preview.savedFinals : undefined,
  });
  return { counterId: counter.id, code: counter.code, name: counter.name, channel: counter.channel, ...board };
}

export async function projectionFor(opts: {
  counter: SchemeCounter;
  month: string;
  projectedCounterSales: number | null;
  restDays: number | null;
  achievementOverride: number | null;
}) {
  const calc = await calculateCounter(opts.counter, opts.month, true);
  const today = hkToday();
  const days = calc.result.days;
  const elapsed = days.filter(d => d.date <= today);
  const future = days.filter(d => d.date > today);
  const salesSoFar = elapsed.reduce((s, d) => s + d.sales, 0);
  const worked = elapsed.filter(d => d.assigned && d.status === "WORKED");
  const workedSales = worked.reduce((s, d) => s + d.sales, 0);
  const remainingWorking = future.filter(d => d.assigned && d.status === "WORKED").length;
  const hasDuty = calc.fig.duty.length > 0;
  const suggested = runRateProjection(salesSoFar, elapsed.length, daysInMonth(opts.month));
  const dutyAware = dutyAwareProjection(workedSales, worked.length, salesSoFar, remainingWorking);
  const projected = opts.projectedCounterSales ?? suggested;
  const rest = opts.restDays ?? calc.settings.defaultRestDays;
  const counted = projectCountedSales({
    projectedCounterSales: projected,
    days: days.map(d => ({ date: d.date, sales: d.sales, share: d.share, future: d.date > today })),
    restDays: rest,
    daysInMonth: days.length,
    useDuty: hasDuty,
  });
  const achievement = opts.achievementOverride ?? calc.result.achievement;
  const pay = monthlyCommission(counted, achievement, calc.tiers.map(stripTier), calc.settings.guaranteedRate);
  const next = nextTierInfo(pay.counted, calc.tiers.map(stripTier), achievement, calc.settings.guaranteedRate);
  return { calc, suggested, dutyAware, projected, counted: pay, next, hasDuty, salesSoFar, rest };
}

/** Report totals for one door, including doors with no BA. */
export async function reportDoorSales(channel: Channel, month: string, siteCode: string) {
  const uploads = await listUploads(channel, month);
  const combined = combineUploads(channel, month, uploads);
  const brands = await storage.getBrands();
  const rows = reportSalesForDoor(combined.brandDoors, siteCode, brands, brandMatchesReportCode);
  const total = Math.round(rows.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
  return { rows, total, uploads: combined.uploads };
}

/** Typed BA sales on days the regular BA worked at each shop. Null when duty is not filled. */
export async function typedSalesOnDuty(
  counter: SchemeCounter,
  month: string,
  shopIds: string[],
): Promise<{ dutyReady: boolean; byBrandShop: Map<string, number> }> {
  const duty = await commissionRepo().listDuty(counter.id, month);
  const byBrandShop = new Map<string, number>();
  if (duty.length === 0) return { dutyReady: false, byBrandShop };
  const entries = (await salesBetween(monthStart(month), monthEnd(month))).filter(entry => shopIds.includes(entry.counterId));
  const brands = Array.from(new Set(entries.map(entry => entry.brandId)));
  for (const posId of shopIds) {
    const dates = workedDatesForShop(duty, posId);
    for (const brandId of brands) {
      byBrandShop.set(`${brandId}|${posId}`, typedSalesOnDates(entries, brandId, posId, dates));
    }
  }
  return { dutyReady: true, byBrandShop };
}

/** AEON on-duty sales from the daily sales report when it is uploaded; otherwise typed BA sales. */
export async function salesOnDuty(
  counter: SchemeCounter,
  month: string,
  shopIds: string[],
): Promise<{ dutyReady: boolean; byBrandShop: Map<string, number>; source: "report" | "typed" }> {
  const typed = await typedSalesOnDuty(counter, month, shopIds);
  if (channelKey(counter.channel) !== "AEON") return { ...typed, source: "typed" };
  const uploads = await listUploads("AEON", month);
  const combined = combineUploads("AEON", month, uploads);
  if ((combined.dailyLines?.length ?? 0) === 0) return { ...typed, source: "typed" };
  const duty = await commissionRepo().listDuty(counter.id, month);
  const byBrandShop = new Map<string, number>();
  if (duty.length === 0) return { dutyReady: false, byBrandShop, source: "report" };
  const [locations, brands] = await Promise.all([storage.getPosLocations(), storage.getBrands()]);
  for (const posId of shopIds) {
    const loc = locations.find(item => item.id === posId);
    const siteCode = loc?.siteCode || loc?.storeCode || "";
    const dates = workedDatesForShop(duty, posId);
    for (const brand of brands) {
      byBrandShop.set(
        `${brand.id}|${posId}`,
        reportSalesOnDates(combined.dailyLines, siteCode, dates, code => brandMatchesReportCode(brand, code)),
      );
    }
  }
  return { dutyReady: true, byBrandShop, source: "report" };
}

const REPORT_CHANNELS: Channel[] = ["AEON", "LOGON", "SOGO"];

function reportCodeMatchesBrand(code: string, brand: { name: string; initials?: string | null }): boolean {
  return brandMatchesReportCode(brand, code);
}

export async function brandDoorTargets(brandId: string, month: string, historyMonths: string[]) {
  const brands = await storage.getBrands();
  const brand = brands.find(item => item.id === brandId);
  if (!brand) return null;
  const months = historyMonths.length > 0 ? historyMonths : previousMonths(month, 3);
  const repo = commissionRepo();
  const [locations, users, assignments, counters, availability] = await Promise.all([
    storage.getPosLocations(),
    storage.getUsers(),
    storage.getUserPosAssignments(),
    repo.listCounters(),
    storage.getBrandPosAvailability(),
  ]);
  const uploadsByKey = new Map<string, StoredUpload[]>();
  const loadUploads = async (channel: Channel, oneMonth: string) => {
    const key = `${channel}|${oneMonth}`;
    const cached = uploadsByKey.get(key);
    if (cached) return cached;
    const uploads = await listUploads(channel, oneMonth);
    uploadsByKey.set(key, uploads);
    return uploads;
  };

  const seen = new Set<string>();
  const found: ReportDoor[] = [];
  for (const oneMonth of months) {
    for (const channel of REPORT_CHANNELS) {
      const uploads = await loadUploads(channel, oneMonth);
      for (const door of doorsInReport(channel, oneMonth, uploads)) {
        const key = `${door.channel}|${door.siteCode}`;
        if (seen.has(key)) continue;
        seen.add(key);
        found.push(door);
      }
    }
  }
  for (const pos of locations) {
    if (pos.isActive === false) continue;
    if (!availability.some(row => row.posId === pos.id && row.brandId === brandId)) continue;
    const channel = channelKey(pos.salesChannel);
    if (!REPORT_CHANNELS.includes(channel as Channel)) continue;
    const site = siteKey(pos.siteCode || pos.storeCode);
    const key = `${channel}|${site}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({
      channel: channel as Channel,
      siteCode: site,
      initials: pos.storeCode,
      name: (pos.storeName || "").trim(),
      hasBa: false,
      baNames: [],
      posId: null,
      counterId: null,
      counterName: null,
    });
  }

  const doors = attachStaff(found, locations, users, assignments, counters);
  const active = counters.filter(counter => counter.isActive);
  const onBrand = new Set(availability.filter(row => row.brandId === brandId).map(row => row.posId));
  const targetsByCounter = new Map<string, Awaited<ReturnType<typeof repo.listBrandTargets>>>();
  const statusByCounter = new Map<string, "open" | "locked">();
  const actualByCounterMonth = new Map<string, { brandId: string; posId: string | null; actualAmount: number }[]>();
  for (const counter of active) {
    targetsByCounter.set(counter.id, await repo.listBrandTargets(counter.id, month));
    statusByCounter.set(counter.id, await repo.monthStatus(counter.id, month));
    for (const oneMonth of months) {
      actualByCounterMonth.set(`${counter.id}|${oneMonth}`, await repo.listActuals(counter.id, oneMonth));
    }
  }

  const start = monthStart(months[0] ?? month);
  const end = monthEnd(months[months.length - 1] ?? month);
  const entries = (await salesBetween(start, end)).filter(entry => entry.brandId === brandId);
  const enteredByPosMonth = new Map<string, number>();
  for (const entry of entries) {
    const key = `${entry.counterId}|${entry.date.slice(0, 7)}`;
    enteredByPosMonth.set(key, (enteredByPosMonth.get(key) ?? 0) + provisionalAmount(entry.amount));
  }

  const reportByDoorMonth = new Map<string, number>();
  for (const oneMonth of months) {
    for (const channel of REPORT_CHANNELS) {
      const uploads = await loadUploads(channel, oneMonth);
      const combined = combineUploads(channel, oneMonth, uploads);
      for (const row of combined.brandDoors) {
        if (!reportCodeMatchesBrand(row.brandCode, brand)) continue;
        const key = `${channel}|${siteKey(row.siteCode)}|${oneMonth}`;
        reportByDoorMonth.set(key, (reportByDoorMonth.get(key) ?? 0) + row.amount);
      }
    }
  }

  const rows = doors.flatMap(door => {
    const counter = door.counterId ? active.find(item => item.id === door.counterId) : undefined;
    const assignedHere = !!door.posId && onBrand.has(door.posId);
    const values = months.map(oneMonth => {
      if (counter && door.posId) {
        const actuals = actualByCounterMonth.get(`${counter.id}|${oneMonth}`) ?? [];
        if (actuals.length > 0) {
          return actuals.filter(row => row.brandId === brandId && row.posId === door.posId).reduce((sum, row) => sum + row.actualAmount, 0);
        }
        return enteredByPosMonth.get(`${door.posId}|${oneMonth}`) ?? 0;
      }
      return reportByDoorMonth.get(`${door.channel}|${door.siteCode}|${oneMonth}`) ?? 0;
    });
    const sources = months.map(oneMonth => {
      if (counter) {
        const actuals = actualByCounterMonth.get(`${counter.id}|${oneMonth}`) ?? [];
        return actuals.length > 0 ? "actual" as const : "entered" as const;
      }
      return reportByDoorMonth.has(`${door.channel}|${door.siteCode}|${oneMonth}`) ? "actual" as const : "entered" as const;
    });
    const saved = counter ? targetsByCounter.get(counter.id)?.find(row => row.brandId === brandId) : undefined;
    const carries = assignedHere || values.some(value => value !== 0) || !!saved;
    if (!carries) return [];
    const locked = counter ? statusByCounter.get(counter.id) === "locked" : false;
    const canEdit = !!counter && !locked && (assignedHere || (!door.posId && counter.members.some(member => member.posId && onBrand.has(member.posId))));
    const reason = canEdit ? null : !counter ? "no-counter" : locked ? "locked" : "not-on-door";
    return [{
      channel: door.channel,
      siteCode: door.siteCode,
      initials: door.initials,
      name: door.name,
      counterId: counter?.id ?? null,
      counterName: counter?.name ?? null,
      canEdit,
      reason,
      locked,
      months: values,
      monthSources: sources,
      median: median(values),
      savedTarget: saved ? saved.finalTarget : null,
      savedAmount: saved ? saved.manualAmount : null,
    }];
  }).sort((a, b) => a.channel.localeCompare(b.channel) || a.initials.localeCompare(b.initials) || a.siteCode.localeCompare(b.siteCode));

  return { brandId: brand.id, brandName: brand.name, months, rows };
}

export async function saveBrandDoorTargets(input: {
  brandId: string;
  month: string;
  historyMonths: string[];
  stores: { counterId: string; amount: number }[];
}, userId: string) {
  const counters = await activeCounters();
  const saved: string[] = [];
  const skipped: { name: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const store of input.stores) {
    if (seen.has(store.counterId)) continue;
    seen.add(store.counterId);
    const counter = counters.find(item => item.id === store.counterId);
    if (!counter) {
      skipped.push({ name: store.counterId, reason: "This store is not linked to a commission counter" });
      continue;
    }
    if (await commissionRepo().monthStatus(counter.id, input.month) === "locked") {
      skipped.push({ name: counter.name, reason: "This month is locked" });
      continue;
    }
    const existing = await commissionRepo().listBrandTargets(counter.id, input.month);
    const head = await commissionRepo().getCounterTarget(counter.id, input.month);
    const preview = await targetPreview(counter, input.month, { historyMonths: input.historyMonths });
    const refRow = preview.ref.rows.find(row => row.brandId === input.brandId);
    const built = preview.built.brands.find(row => row.brandId === input.brandId);
    const startingIfNew = refRow ? (refRow.priority ? (built?.startingTarget ?? refRow.median) : refRow.median) : 0;
    const base: BrandAmountRow[] = existing.map(row => ({
      brandId: row.brandId,
      startingTarget: row.startingTarget,
      brandAdjustment: row.brandAdjustment,
      finalTarget: row.finalTarget,
      manualAmount: row.manualAmount,
    }));
    const brands = applyBrandAmount(base, input.brandId, store.amount, startingIfNew);
    const finalCounterTarget = brands.reduce((sum, row) => sum + row.finalTarget, 0);
    await commissionRepo().saveTargets({
      counterId: counter.id,
      month: input.month,
      status: head?.status ?? "draft",
      reason: null,
      counter: {
        startingTarget: head?.startingTarget ?? preview.starting,
        allBrandsAdjustment: head?.allBrandsAdjustment ?? preview.allAdj,
        nonPriorityExpected: head?.nonPriorityExpected ?? preview.nonPriority,
        finalCounterTarget,
        belowMinimumWarning: finalCounterTarget < counter.minTarget,
        status: head?.status ?? "draft",
      },
      brands,
    }, userId);
    saved.push(counter.id);
  }
  return { saved, skipped };
}
