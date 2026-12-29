import type { Express, Request, Response } from "express";
import { storage } from "./storage";
import { MonthLockedError, commissionRepo } from "./commissionRepo";
import {
  activeCounters,
  brandDoorTargets,
  calculateCounter,
  shopsForCounterMonth,
  salesOnDuty,
  projectionFor,
  referenceMonths,
  saveBrandDoorTargets,
  targetPreview,
  targetsOverview,
} from "./commissionCompute";
import {
  canChangeUserRole,
  canEditActuals,
  canEditCommissionSettings,
  canEditRoster,
  canSetDoorMix,
  canLockMonth,
  canReopenMonth,
  canSeePay,
  canSetTargets,
  monthEditDecision,
  payRouteDecision,
} from "@shared/access";
import { coverCommissionWeight, partTimerDayParts } from "@shared/commission";
import { usualDoorIds } from "@shared/doorMix";
import { posIdsForCounter } from "@shared/scheme";
import { overviewMonthError } from "@shared/commission";
import { previousMonths } from "@shared/hkTime";

async function actor(req: Request) {
  const id = req.session?.userId;
  if (!id) return undefined;
  return storage.getUser(id);
}

async function payMonthEditable(subject: string, month: string, actorRole: string) {
  const assigns = await storage.getUserPosAssignments(subject);
  const mine = new Set(assigns.map(a => a.posId));
  const counters = (await activeCounters()).filter(c => c.members.some(m => m.posId && mine.has(m.posId)));
  for (const counter of counters) {
    const status = await commissionRepo().monthStatus(counter.id, month);
    if (monthEditDecision(status, actorRole, "edit") !== "ok") return false;
  }
  return true;
}

function isTestAccount(user: { name?: string | null; username?: string | null }) {
  const name = (user.name || "").trim().toLowerCase();
  const username = (user.username || "").trim().toLowerCase();
  return name === "batest" || username === "batest";
}

function realFullTimeOnShop(users: { id: string; name: string; username: string; isActive: boolean; role: string; canViewHistory: boolean }[], assignments: { userId: string; posId: string }[], shopIds: Set<string>) {
  return users.filter(u =>
    u.isActive && u.role === "ba" && u.canViewHistory && !isTestAccount(u) &&
    assignments.some(a => a.userId === u.id && shopIds.has(a.posId)),
  );
}

function historyMonthsFrom(month: string, source: { months?: unknown; from?: unknown; to?: unknown }) {
  const from = String(source.from || "");
  const to = String(source.to || "");
  if (/^\d{4}-\d{2}$/.test(from) && /^\d{4}-\d{2}$/.test(to) && from <= to) {
    const historyMonths: string[] = [];
    let cursor = from;
    while (cursor <= to && historyMonths.length < 24) {
      historyMonths.push(cursor);
      const [y, m] = cursor.split("-").map(Number);
      const next = new Date(Date.UTC(y, m, 1));
      cursor = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
    }
    return historyMonths;
  }
  const count = Math.min(24, Math.max(1, Number(source.months || 3) || 3));
  return previousMonths(month, count);
}

function deny(res: Response) {
  return res.status(403).json({ error: "You do not have access to this" });
}

function fail(res: Response, err: unknown) {
  if (err instanceof MonthLockedError) return res.status(403).json({ error: "This month is locked" });
  if (err instanceof Error && err.message === "REASON_REQUIRED") {
    return res.status(400).json({ error: "A reason is required when changing a published target" });
  }
  console.error("[commission] request failed");
  return res.status(500).json({ error: "Could not save" });
}

export function registerCommissionRoutes(app: Express) {
  app.get("/api/commission/counters", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    const [counters, users, assignments, locations] = await Promise.all([
      activeCounters(),
      storage.getUsers(),
      storage.getUserPosAssignments(),
      storage.getPosLocations(),
    ]);
    const withBa = counters.map(counter => {
      const shopIds = new Set(posIdsForCounter(counter, locations));
      const stationed = realFullTimeOnShop(users, assignments, shopIds);
      return {
        ...counter,
        stationedUserId: stationed.length === 1 ? stationed[0].id : null,
        stationedName: stationed.length === 1 ? stationed[0].name : null,
      };
    });
    if (user.role === "ba" || user.role === "part_time") {
      const assigns = await storage.getUserPosAssignments(user.id);
      const mine = new Set(assigns.map(a => a.posId));
      return res.json(withBa.filter(c => c.members.some(m => m.posId && mine.has(m.posId)) || posIdsForCounter(c, locations).some(id => mine.has(id))));
    }
    if (user.role === "management") return res.json([]);
    return res.json(withBa);
  });

  app.get("/api/commission/settings", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canEditCommissionSettings(user.role)) return deny(res);
    const repo = commissionRepo();
    const [settings, tiers, counters, steps] = await Promise.all([
      repo.getSettings(), repo.listTiers(), repo.listCounters(), repo.listStepPlans(),
    ]);
    res.json({ settings, tiers, counters, steps });
  });

  app.put("/api/commission/settings", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canEditCommissionSettings(user.role)) return deny(res);
    try {
      await commissionRepo().saveSettings(req.body ?? {}, user.id);
      res.json(await commissionRepo().getSettings());
    } catch (err) { fail(res, err); }
  });

  app.put("/api/commission/tiers", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canEditCommissionSettings(user.role)) return deny(res);
    const tierTable = req.body?.tierTable;
    const rows = req.body?.rows;
    if (tierTable !== "L" && tierTable !== "S" || !Array.isArray(rows)) {
      return res.status(400).json({ error: "Choose a tier table and its bands" });
    }
    try {
      await commissionRepo().saveTiers(tierTable, rows, user.id);
      res.json(await commissionRepo().listTiers());
    } catch (err) { fail(res, err); }
  });

  app.patch("/api/commission/counters/:id", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canEditCommissionSettings(user.role)) return deny(res);
    await commissionRepo().updateCounter(req.params.id as string, {
      name: req.body?.name,
      minTarget: req.body?.minTarget != null ? Number(req.body.minTarget) : undefined,
      tradeMargin: req.body?.tradeMargin != null ? Number(req.body.tradeMargin) : undefined,
      isActive: req.body?.isActive,
    }, user.id);
    res.json({ ok: true });
  });

  app.post("/api/commission/counters/:id/link", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canEditCommissionSettings(user.role)) return deny(res);
    await commissionRepo().linkMember(req.params.id as string, req.body.shopCode, req.body.posId, user.id);
    res.json({ ok: true });
  });

  app.put("/api/commission/priority", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canSetTargets(user.role)) return deny(res);
    await commissionRepo().setPriority(req.body.brandId, req.body.posId, !!req.body.isPriority, user.id);
    res.json({ ok: true });
  });

  app.put("/api/commission/step-plan", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canEditCommissionSettings(user.role)) return deny(res);
    const counter = (await activeCounters()).find(c => c.id === req.body.counterId);
    if (!counter) return res.status(404).json({ error: "Counter not found" });
    let medianAtStart = req.body.medianAtStart ?? null;
    if (req.body.enabled && medianAtStart == null) {
      const ref = await referenceMonths(counter, req.body.startMonth);
      medianAtStart = ref.counterMedian;
    }
    await commissionRepo().saveStepPlan({
      counterId: counter.id,
      startMonth: req.body.startMonth,
      enabled: !!req.body.enabled,
      medianAtStart,
    }, user.id);
    res.json({ ok: true });
  });

  app.get("/api/commission/roster-users", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canEditRoster(user.role)) return deny(res);
    const [users, assignments] = await Promise.all([
      storage.getUsers(),
      storage.getUserPosAssignments(),
    ]);
    res.json(users
      .filter(u => u.isActive && (u.role === "ba" || u.role === "part_time"))
      .map(u => ({
        id: u.id,
        name: u.name,
        role: u.role,
        canViewHistory: !!u.canViewHistory,
        username: u.username,
        posIds: assignments.filter(a => a.userId === u.id).map(a => a.posId),
      })));
  });

  app.get("/api/commission/door-mix", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canSetDoorMix(user.role)) return deny(res);
    const month = String(req.query.month || "");
    if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: "Choose a month." });
    const [users, assignments, locations, mixes] = await Promise.all([
      storage.getUsers(),
      storage.getUserPosAssignments(),
      storage.getPosLocations(),
      commissionRepo().listDoorMix(month),
    ]);
    const shops = locations
      .filter(shop => shop.isActive !== false)
      .map(shop => ({ id: shop.id, salesChannel: shop.salesChannel, storeCode: shop.storeCode, storeName: shop.storeName || "" }))
      .sort((a, b) => a.salesChannel.localeCompare(b.salesChannel) || a.storeCode.localeCompare(b.storeCode));
    const bas = users
      .filter(person => person.isActive && person.role === "ba" && person.canViewHistory && !isTestAccount(person))
      .map(person => {
        const assigned = assignments.filter(link => link.userId === person.id).map(link => link.posId);
        const usual = usualDoorIds(assigned, shops.map(shop => shop.id));
        const selected = mixes.filter(row => row.userId === person.id).map(row => row.posId);
        return {
          id: person.id,
          name: person.name,
          usualPosIds: usual,
          selectedPosIds: mixes.some(row => row.userId === person.id) ? selected : null,
          assignedPosIds: usual,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    res.json({ month, bas, shops });
  });

  app.put("/api/commission/door-mix", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canSetDoorMix(user.role)) return deny(res);
    const month = String(req.body?.month || "");
    const userId = String(req.body?.userId || "");
    const raw = Array.isArray(req.body?.posIds) ? req.body.posIds.map((id: unknown) => String(id)) : null;
    if (!/^\d{4}-\d{2}$/.test(month) || !userId || !raw) return res.status(400).json({ error: "Choose the BA, the month, and the doors." });
    const [locations, assignments, counters] = await Promise.all([
      storage.getPosLocations(),
      storage.getUserPosAssignments(),
      activeCounters(),
    ]);
    const known = new Set(locations.map(shop => shop.id));
    const posIds: string[] = [];
    for (const id of raw) if (known.has(id) && !posIds.includes(id)) posIds.push(id);
    if (raw.length > 0 && posIds.length === 0) return res.status(400).json({ error: "Choose a door that exists." });
    const touched = new Set<string>(assignments.filter(link => link.userId === userId).map(link => link.posId));
    for (const id of posIds) touched.add(id);
    for (const counter of counters) {
      const memberIds = posIdsForCounter(counter, locations);
      if (!memberIds.some(id => touched.has(id))) continue;
      if (await commissionRepo().monthStatus(counter.id, month) === "locked") {
        return res.status(403).json({ error: "This month is locked" });
      }
    }
    try {
      await commissionRepo().saveDoorMix(userId, month, posIds, user.id);
      if (posIds.length > 0) {
        const current = assignments.filter(link => link.userId === userId).map(link => link.posId);
        for (const id of posIds) {
          if (!current.includes(id)) await storage.setUserPosAssignment(userId, id, true);
        }
        for (const id of current) {
          if (!posIds.includes(id)) await storage.setUserPosAssignment(userId, id, false);
        }
      }
      res.json({ ok: true });
    } catch (err) { fail(res, err); }
  });

  app.get("/api/commission/duty", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canEditRoster(user.role)) return deny(res);
    const month = String(req.query.month || "");
    const counterId = String(req.query.counterId || "");
    const [saved, status, counters, users, assignments, locations] = await Promise.all([
      commissionRepo().listDuty(counterId, month),
      commissionRepo().monthStatus(counterId, month),
      activeCounters(),
      storage.getUsers(),
      storage.getUserPosAssignments(),
      storage.getPosLocations(),
    ]);
    const counter = counters.find(c => c.id === counterId);
    const homeIds = new Set(counter ? posIdsForCounter(counter, locations) : []);
    const monthIds = counter ? await shopsForCounterMonth(counter, month) : [];
    const fullTime = realFullTimeOnShop(users, assignments, homeIds);
    const stationed = fullTime.length === 1 ? fullTime[0] : null;
    const mix = await commissionRepo().listDoorMix(month);
    const shopLabels = locations
      .filter(p => homeIds.has(p.id))
      .map(p => `${p.salesChannel}/${p.storeCode}`);
    const shops = monthIds.map(posId => {
      const loc = locations.find(item => item.id === posId);
      return { posId, shopCode: loc?.storeCode || posId, storeName: loc?.storeName || "" };
    });
    res.json({
      days: saved,
      status,
      stationedUserId: stationed?.id ?? null,
      stationedName: stationed?.name ?? null,
      shopLabels,
      fullTimeOnShop: fullTime.map(u => u.name),
      shops,
      mixSet: !!counter && mix.some(row => fullTime.some(person => person.id === row.userId)),
    });
  });

  app.put("/api/commission/duty", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canEditRoster(user.role)) return deny(res);
    const status = await commissionRepo().monthStatus(req.body.counterId, req.body.month);
    if (monthEditDecision(status, user.role, "edit") !== "ok") return res.status(403).json({ error: "This month is locked" });
    try {
      await commissionRepo().saveDuty(req.body.counterId, req.body.month, req.body.days ?? [], user.id);
      res.json({ ok: true });
    } catch (err) { fail(res, err); }
  });

  app.get("/api/commission/actuals", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canEditActuals(user.role)) return deny(res);
    const month = String(req.query.month || "");
    const counterId = String(req.query.counterId || "");
    const counter = (await activeCounters()).find(c => c.id === counterId);
    if (!counter) return res.json({ rows: [], reconciliation: null });
    const calc = await calculateCounter(counter, month, false);
    const brands = await storage.getBrands();
    const ids = await shopsForCounterMonth(counter, month);
    const locations = await storage.getPosLocations();
    const avail = await storage.getBrandPosAvailability();
    const availableByBrand = new Map<string, Set<string>>();
    for (const row of avail) {
      if (!ids.includes(row.posId)) continue;
      const shops = availableByBrand.get(row.brandId) ?? new Set<string>();
      shops.add(row.posId);
      availableByBrand.set(row.brandId, shops);
    }
    const dutySales = await salesOnDuty(counter, month, ids);
    res.json({
      dutyReady: dutySales.dutyReady,
      dutySource: dutySales.source,
      rows: Array.from(availableByBrand.entries()).map(([brandId, shops]) => ({
        brandId,
        name: brands.find(b => b.id === brandId)?.name ?? brandId,
        provisional: calc.fig.brands.get(brandId) ?? 0,
        byShop: ids.map(posId => ({
          posId,
          available: shops.has(posId),
          actual: calc.fig.actuals.find(a => a.brandId === brandId && a.posId === posId)?.actualAmount ?? null,
          onDuty: dutySales.dutyReady ? (dutySales.byBrandShop.get(`${brandId}|${posId}`) ?? 0) : null,
        })),
      })).sort((a, b) => a.name.localeCompare(b.name)),
      reconciliation: {
        provisional: calc.provisional,
        actual: calc.actualTotal,
        gap: calc.gap.gap,
        gapPct: calc.gap.gapPct,
        flagged: calc.gap.flagged,
        posTill: calc.posTill,
        threshold: calc.settings.reconciliationGapThreshold,
      },
      status: await commissionRepo().monthStatus(counterId, month),
      shops: ids.map(posId => {
        const loc = locations.find(item => item.id === posId);
        return { posId, shopCode: loc?.storeCode || posId, storeName: loc?.storeName || "" };
      }),
    });
  });

  app.put("/api/commission/actuals", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canEditActuals(user.role)) return deny(res);
    const status = await commissionRepo().monthStatus(req.body.counterId, req.body.month);
    if (monthEditDecision(status, user.role, "edit") !== "ok") return res.status(403).json({ error: "This month is locked" });
    try {
      await commissionRepo().saveActuals(req.body.counterId, req.body.month, req.body.rows ?? [], user.id);
      res.json({ ok: true });
    } catch (err) { fail(res, err); }
  });

  app.get("/api/commission/targets", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    const month = String(req.query.month || "");
    const counterId = String(req.query.counterId || "");
    const counter = (await activeCounters()).find(c => c.id === counterId);
    if (!counter) return res.status(404).json({ error: "Counter not found" });
    if (user.role === "ba") {
      const assigns = await storage.getUserPosAssignments(user.id);
      const mine = new Set(assigns.map(a => a.posId));
      if (!counter.members.some(m => m.posId && mine.has(m.posId))) return deny(res);
      const rows = (await commissionRepo().listBrandTargets(counter.id, month)).filter(t => t.status === "published");
      const head = await commissionRepo().getCounterTarget(counter.id, month);
      if (head && head.status !== "published") return res.json({ published: false, rows: [] });
      return res.json({ published: true, rows, counter: head });
    }
    if (!canSetTargets(user.role)) return deny(res);
    const count = Math.min(24, Math.max(1, Number(req.query.months || 3) || 3));
    const from = String(req.query.from || "");
    const to = String(req.query.to || "");
    let historyMonths: string[] | undefined;
    if (/^\d{4}-\d{2}$/.test(from) && /^\d{4}-\d{2}$/.test(to) && from <= to) {
      historyMonths = [];
      let cursor = from;
      while (cursor <= to && historyMonths.length < 24) {
        historyMonths.push(cursor);
        const [y, m] = cursor.split("-").map(Number);
        const next = new Date(Date.UTC(y, m, 1));
        cursor = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
      }
    } else {
      historyMonths = undefined;
    }
    const preview = await targetPreview(counter, month, {
      historyMonths: historyMonths ?? previousMonths(month, count),
    });
    res.json({
      ...preview,
      status: await commissionRepo().monthStatus(counterId, month),
      isAdmin: canEditCommissionSettings(user.role),
    });
  });

  app.put("/api/commission/targets", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canSetTargets(user.role)) return deny(res);
    const counter = (await activeCounters()).find(c => c.id === req.body.counterId);
    if (!counter) return res.status(404).json({ error: "Counter not found" });
    const status = await commissionRepo().monthStatus(counter.id, req.body.month);
    if (monthEditDecision(status, user.role, "edit") !== "ok") return res.status(403).json({ error: "This month is locked" });
    try {
      const history = Array.isArray(req.body.historyMonths) ? req.body.historyMonths : undefined;
      const preview = await targetPreview(counter, req.body.month, {
        allBrandsAdjustment: Number(req.body.allBrandsAdjustment ?? 1),
        brandAdjustments: req.body.brandAdjustments ?? {},
        historyMonths: history,
      });
      const allAdj = Number(req.body.allBrandsAdjustment ?? 1) || 1;
      const manuals = req.body.manualAmounts ?? {};
      const adjustments = req.body.brandAdjustments ?? {};
      const brandRows = preview.ref.rows.map(row => {
        const built = preview.built.brands.find(b => b.brandId === row.brandId);
        const starting = row.priority ? (built?.startingTarget ?? 0) : row.median;
        const typed = manuals[row.brandId];
        const hasAmount = typed !== undefined && typed !== null && String(typed) !== "" && !Number.isNaN(Number(typed));
        const multiplier = Number(adjustments[row.brandId] ?? 1);
        const finalTarget = hasAmount ? Number(typed) : starting * allAdj * (Number.isFinite(multiplier) ? multiplier : 1);
        return {
          brandId: row.brandId,
          priority: row.priority,
          startingTarget: starting,
          brandAdjustment: Number.isFinite(multiplier) ? multiplier : 1,
          finalTarget,
          manualAmount: hasAmount ? Number(typed) : null,
        };
      });
      const nonPriorityExpected = brandRows.filter(b => !b.priority).reduce((s, b) => s + b.finalTarget, 0);
      const finalCounterTarget = brandRows.reduce((s, b) => s + b.finalTarget, 0);
      const belowMinimum = finalCounterTarget < counter.minTarget;
      if (req.body.publish && preview.built.poolNegative) {
        return res.status(400).json({ error: "The priority pool is negative. Adjust the figures before publishing." });
      }
      await commissionRepo().saveTargets({
        counterId: counter.id,
        month: req.body.month,
        status: req.body.publish ? "published" : "draft",
        reason: null,
        counter: {
          startingTarget: preview.starting,
          allBrandsAdjustment: allAdj,
          nonPriorityExpected,
          finalCounterTarget,
          belowMinimumWarning: belowMinimum,
          status: req.body.publish ? "published" : "draft",
        },
        brands: brandRows,
      }, user.id);
      res.json({ ok: true, belowMinimum, poolNegative: preview.built.poolNegative });
    } catch (err) { fail(res, err); }
  });

  app.get("/api/commission/targets/overview", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ status: 401, error: "Not authenticated" });
    if (!canSetTargets(user.role)) return deny(res);
    const month = String(req.query.month || "");
    const monthError = overviewMonthError(month);
    if (monthError) return res.status(400).json({ status: 400, error: monthError });
    try {
      res.json(await targetsOverview(month, historyMonthsFrom(month, req.query)));
    } catch (err) { fail(res, err); }
  });

  app.get("/api/commission/targets/by-brand", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canSetTargets(user.role)) return deny(res);
    const month = String(req.query.month || "");
    const brandId = String(req.query.brandId || "");
    if (!/^\d{4}-\d{2}$/.test(month) || !brandId) return res.status(400).json({ error: "Choose a month and a brand." });
    try {
      const view = await brandDoorTargets(brandId, month, historyMonthsFrom(month, req.query));
      if (!view) return res.status(404).json({ error: "Brand not found" });
      res.json(view);
    } catch (err) { fail(res, err); }
  });

  app.put("/api/commission/targets/by-brand", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canSetTargets(user.role)) return deny(res);
    const month = String(req.body.month || "");
    const brandId = String(req.body.brandId || "");
    if (!/^\d{4}-\d{2}$/.test(month) || !brandId) return res.status(400).json({ error: "Choose a month and a brand." });
    const stores = Array.isArray(req.body.stores) ? req.body.stores : [];
    const parsed: { counterId: string; amount: number }[] = [];
    for (const store of stores) {
      const counterId = String(store?.counterId || "");
      const amount = Number(store?.amount);
      if (!counterId || !Number.isFinite(amount) || amount < 0) {
        return res.status(400).json({ error: "Each amount must be a number that is zero or more." });
      }
      parsed.push({ counterId, amount });
    }
    if (parsed.length === 0) return res.status(400).json({ error: "Type an amount for at least one store." });
    try {
      const result = await saveBrandDoorTargets({
        brandId,
        month,
        historyMonths: Array.isArray(req.body.historyMonths) ? req.body.historyMonths : historyMonthsFrom(month, req.body),
        stores: parsed,
      }, user.id);
      res.json({ ok: true, ...result });
    } catch (err) { fail(res, err); }
  });

  app.get("/api/pay/overview", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canSeePay(user.role)) return deny(res);
    const month = String(req.query.month || "");
    const counters = await activeCounters();
    const users = await storage.getUsers();
    const nameOf = (id: string | null) => users.find(person => person.id === id)?.name ?? "Unknown";
    const fullTime = [];
    const partTime = [];
    for (const counter of counters) {
      const calc = await calculateCounter(counter, month, false);
      const duty = calc.fig.duty;
      const regularCounts = new Map<string, number>();
      for (const day of duty) {
        if (!day.regularUserId) continue;
        regularCounts.set(day.regularUserId, (regularCounts.get(day.regularUserId) ?? 0) + 1);
      }
      const scheduled = Array.from(regularCounts.entries()).sort((a, b) => b[1] - a[1] || nameOf(a[0]).localeCompare(nameOf(b[0])));
      const primaryId = scheduled[0]?.[0] ?? null;
      const salary = primaryId ? (await commissionRepo().salaryFor(primaryId, month)) ?? calc.settings.defaultBasicSalary : null;
      const status = await commissionRepo().monthStatus(counter.id, month);
      fullTime.push({
        counterId: counter.id,
        code: counter.code,
        name: counter.name,
        baName: scheduled.map(([id]) => nameOf(id)).join(", ") || "No one scheduled",
        baId: primaryId,
        basis: calc.result.basis,
        dutyIncomplete: calc.result.dutyIncomplete,
        countedSales: calc.result.countedSales,
        achievement: calc.result.achievement,
        commission: calc.result.commission,
        salary,
        income: salary == null ? null : salary + calc.result.commission,
        status,
        targetsPublished: calc.targets.length > 0,
      });
      const salesByDate = new Map(calc.result.days.map(day => [day.date, day.sales]));
      const rateByUser = new Map<string, number | null>();
      for (const duty of calc.fig.duty) {
        for (const id of [duty.partTimeUserId, duty.partTimeUserId2]) {
          if (!id || rateByUser.has(id)) continue;
          rateByUser.set(id, await commissionRepo().hourlyRateFor(id, month));
        }
      }
      const byPerson = new Map<string, { days: number; hours: number; wage: number; commission: number; pay: number; gaps: string[] }>();
      for (const duty of calc.fig.duty) {
        if (duty.status === "WORKED" || !duty.substitutionType) continue;
        const covers = [
          { userId: duty.partTimeUserId, hours: duty.coverHours ?? null },
          ...(duty.partTimeUserId2 || duty.coverHours2 != null
            ? [{ userId: duty.partTimeUserId2 ?? null, hours: duty.coverHours2 ?? null }]
            : []),
        ];
        const split = covers.length === 2;
        for (let index = 0; index < covers.length; index++) {
          const cover = covers[index];
          const otherHours = split ? covers[1 - index].hours : null;
          const key = cover.userId || "unnamed";
          const current = byPerson.get(key) ?? { days: 0, hours: 0, wage: 0, commission: 0, pay: 0, gaps: [] };
          const hourly = cover.userId ? rateByUser.get(cover.userId) ?? null : null;
          const parts = partTimerDayParts(
            salesByDate.get(duty.date) ?? 0,
            duty.substitutionType,
            cover.hours,
            hourly,
            calc.settings.partTimePlannedRate,
            calc.settings.partTimeUnexpectedRate,
            coverCommissionWeight(cover.hours, otherHours, split),
          );
          current.days += 1;
          if (!parts.missingHours && cover.hours) current.hours += cover.hours;
          current.wage += parts.wage;
          current.commission += parts.commission;
          current.pay += parts.pay;
          const dayLabel = duty.date.slice(8);
          if (parts.missingHours) current.gaps.push(`${dayLabel}: hours not set`);
          if (parts.missingRate) current.gaps.push(`${dayLabel}: hourly rate not set`);
          byPerson.set(key, current);
        }
      }
      for (const [personId, pay] of Array.from(byPerson.entries())) {
        partTime.push({
          counterId: counter.id,
          counterName: counter.name,
          baId: personId === "unnamed" ? null : personId,
          baName: personId === "unnamed" ? "No name chosen" : nameOf(personId),
          days: pay.days,
          hours: pay.hours,
          wage: pay.wage,
          commission: pay.commission,
          pay: pay.pay,
          gaps: pay.gaps,
        });
      }
    }
    res.json({ fullTime, partTime, canReopen: canReopenMonth(user.role) });
  });

  app.get("/api/pay/me", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (payRouteDecision(user.role, user.id, user.id) !== "ok" || user.role !== "ba") return deny(res);
    const month = String(req.query.month || "");
    const assigns = await storage.getUserPosAssignments(user.id);
    const mine = new Set(assigns.map(a => a.posId));
    const counters = (await activeCounters()).filter(c => c.members.some(m => m.posId && mine.has(m.posId)));
    const counterId = String(req.query.counterId || counters[0]?.id || "");
    const counter = counters.find(c => c.id === counterId);
    if (!counter) return res.json({ counter: null });
    const projected = req.query.projected != null && req.query.projected !== "" ? Number(req.query.projected) : null;
    const restDays = req.query.restDays != null && req.query.restDays !== "" ? Number(req.query.restDays) : null;
    const achievement = req.query.achievement != null && req.query.achievement !== "" ? Number(req.query.achievement) : null;
    const view = await projectionFor({
      counter,
      month,
      projectedCounterSales: projected,
      restDays,
      achievementOverride: achievement,
    });
    const personalSalary = await commissionRepo().salaryFor(user.id, month);
    const salary = user.canViewHistory ? (personalSalary ?? view.calc.settings.defaultBasicSalary) : null;
    const hourlyRate = user.canViewHistory ? null : await commissionRepo().hourlyRateFor(user.id, month);
    const brands = await storage.getBrands();
    const memberPos = new Set(counter.members.map(m => m.posId).filter((id): id is string => !!id));
    const priorityIds = new Set(
      (await commissionRepo().priorities())
        .filter(p => p.isPriority && memberPos.has(p.posId))
        .map(p => p.brandId),
    );
    res.json({
      counter: { id: counter.id, code: counter.code, name: counter.name, aeon: counter.code === "AEON", members: counter.members },
      counters: counters.map(c => ({ id: c.id, name: c.name, code: c.code })),
      basis: view.calc.result.basis,
      dutyIncomplete: view.calc.result.dutyIncomplete,
      hasDuty: view.hasDuty,
      countedSoFar: view.calc.result.countedSales,
      achievementSoFar: view.calc.result.achievement,
      achievement: view.counted.achievement,
      suggested: view.suggested,
      dutyAware: view.dutyAware,
      projected: view.projected,
      counted: view.counted.counted,
      G: view.counted.G,
      T: view.counted.T,
      E: view.counted.E,
      commission: view.counted.commission,
      salary,
      hourlyRate,
      income: (salary ?? 0) + view.counted.commission,
      next: view.next,
      salesSoFar: view.salesSoFar,
      defaultRestDays: view.calc.settings.defaultRestDays,
      days: view.calc.result.days.map(d => ({
        date: d.date,
        shop: counter.members.find(m => m.posId === d.posId)?.shopCode ?? null,
        status: d.status,
        share: d.share,
      })),
      brands: view.calc.targets.map(t => ({
        brandId: t.brandId,
        name: brands.find(b => b.id === t.brandId)?.name ?? t.brandId,
        target: t.finalTarget,
        actual: view.calc.fig.brandActual.get(t.brandId) ?? view.calc.fig.brandsToDate.get(t.brandId) ?? 0,
        priority: priorityIds.has(t.brandId),
      })),
      status: await commissionRepo().monthStatus(counter.id, month),
    });
  });

  app.get("/api/pay/rates", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canSeePay(user.role)) return deny(res);
    const month = String(req.query.month || "");
    if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: "Choose a month." });
    const users = await storage.getUsers();
    const people = [];
    for (const person of users) {
      if (person.role !== "ba" && person.role !== "part_time") continue;
      people.push({
        userId: person.id,
        salary: await commissionRepo().salaryFor(person.id, month),
        hourlyRate: await commissionRepo().hourlyRateFor(person.id, month),
      });
    }
    res.json({ month, people });
  });

  app.put("/api/pay/hourly", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    const subject = String(req.body.userId || "");
    if (payRouteDecision(user.role, user.id, subject) !== "ok") return deny(res);
    const month = String(req.body.month || "");
    if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: "Choose a month." });
    const amount = Number(req.body.hourlyRate);
    if (!(amount >= 0) || Number.isNaN(amount)) return res.status(400).json({ error: "Enter an hourly rate" });
    if (!(await payMonthEditable(subject, month, user.role))) return res.status(403).json({ error: "This month is locked" });
    try {
      await commissionRepo().setHourlyRate(subject, month, amount, user.id);
      res.json({ ok: true });
    } catch (err) { fail(res, err); }
  });

  app.put("/api/pay/salary", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    const subject = String(req.body.userId || "");
    if (payRouteDecision(user.role, user.id, subject) !== "ok") return deny(res);
    const month = String(req.body.month || "");
    if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: "Choose a month." });
    const amount = Number(req.body.basicSalary);
    if (!(amount >= 0) || Number.isNaN(amount)) return res.status(400).json({ error: "Enter a salary amount" });
    if (!(await payMonthEditable(subject, month, user.role))) return res.status(403).json({ error: "This month is locked" });
    try {
      await commissionRepo().setSalary(subject, month, amount, user.id);
      res.json({ ok: true });
    } catch (err) { fail(res, err); }
  });

  app.put("/api/pay/projection", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (user.role !== "ba") return deny(res);
    await commissionRepo().setProjection({
      userId: user.id,
      month: req.body.month,
      counterId: req.body.counterId,
      projectedCounterSales: req.body.projectedCounterSales == null ? null : Number(req.body.projectedCounterSales),
      expectedRestDays: req.body.expectedRestDays == null ? null : Number(req.body.expectedRestDays),
      achievementOverride: req.body.achievementOverride == null ? null : Number(req.body.achievementOverride),
    });
    res.json({ ok: true });
  });

  app.post("/api/pay/lock", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canLockMonth(user.role)) return deny(res);
    await commissionRepo().lockMonth(req.body.counterId, req.body.month, user.id);
    res.json({ ok: true });
  });

  app.post("/api/pay/reopen", async (req, res) => {
    const user = await actor(req);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if (!canReopenMonth(user.role)) return deny(res);
    if (monthEditDecision("locked", user.role, "reopen") !== "ok") return deny(res);
    await commissionRepo().reopenMonth(req.body.counterId, req.body.month, user.id);
    res.json({ ok: true });
  });
}

export function assertRoleChange(actorRole: string, nextRole: string | undefined, currentRole?: string): boolean {
  return canChangeUserRole(actorRole, currentRole, nextRole);
}
