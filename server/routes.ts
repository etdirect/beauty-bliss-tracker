import type { Express, Request, Response, NextFunction } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { batchSalesSubmissionSchema, insertCounterSchema, insertBrandSchema, insertPromotionSchema, insertCategorySchema, insertIncentiveSchemeSchema } from "@shared/schema";
import bcrypt from "bcryptjs";
import { registerCommissionRoutes, assertRoleChange } from "./commissionRoutes";
import { registerSchBridgeRoutes } from "./schBridgeRoutes";
import { commissionRepo } from "./commissionRepo";
import { monthDoorOwners, reportDoorSales } from "./commissionCompute";
import { canEditActuals, canOpenSettings, canUseOfficeScreens, deleteUserDecision } from "@shared/access";
import { brandMatchesReportCode } from "@shared/scheme";
import { doorSalesQuery } from "@shared/dutySales";
import { attachStaff, combineUploads, deleteUpload, doorsInReport, listUploadFiles, listUploads, parseUpload, saveUpload, siteKey, type Channel, type UploadKind } from "./channelImport";
import multer from "multer";
import * as XLSX from "xlsx";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Brand code mapping for daily report import
const BRAND_CODE_MAP: Record<string, string> = {
  A18: "Addmino18", AD: "Adopt", ASD: "ASDceuticals", BB: "Beauty Bliss",
  EE: "elvis+elvin", EM: "Embryolisse", GE: "Geske", KL: "Klorane",
  LA: "Lador", NE: "Neutraderm", NOVE: "Novexpert", PE: "Pestlo",
  PH: "Phyto", SAM: "SAMPAR", TA: "Talika", XP: "Xposome",
  RF: "Rene Furterer",
};

// Extend express-session types
declare module "express-session" {
  interface SessionData {
    userId: string;
    role: string;
  }
}

// ── Auth middleware ──
function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.session || !req.session.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  next();
}

async function requireManagement(req: Request, res: Response, next: NextFunction) {
  if (!req.session || !req.session.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const user = await storage.getUser(req.session.userId);
  if (user) req.session.role = user.role;
  if (req.session.role !== "management" && req.session.role !== "admin") {
    res.status(403).json({ error: "Management access required" });
    return;
  }
  next();
}

async function requireSettings(req: Request, res: Response, next: NextFunction) {
  if (!req.session || !req.session.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const user = await storage.getUser(req.session.userId);
  if (user) req.session.role = user.role;
  if (!canOpenSettings(req.session.role)) {
    res.status(403).json({ error: "Settings access required" });
    return;
  }
  next();
}

async function fillCommissionActuals(channel: Channel, month: string, userId: string, ignoreLock = false): Promise<number> {
  const uploads = await listUploads(channel, month);
  const combined = combineUploads(channel, month, uploads);
  const [locations, brands, users, assignments, counters] = await Promise.all([
    storage.getPosLocations(),
    storage.getBrands(),
    storage.getUsers(),
    storage.getUserPosAssignments(),
    commissionRepo().listCounters(),
  ]);
  const owners = await monthDoorOwners(month);
  const doors = attachStaff(doorsInReport(channel, month, uploads), locations, users, assignments, counters, owners);
  const byCounter = new Map<string, { brandId: string; posId: string; actualAmount: number }[]>();
  for (const row of combined.brandDoors) {
    const door = doors.find(item => item.siteCode === siteKey(row.siteCode));
    const posId = door?.posId ?? null;
    const covered = !!posId && !!owners?.some(owner => owner.posIds.includes(posId));
    if (!door?.posId || !door.counterId || (!door.hasBa && !covered)) continue;
    const brand = brands.find(item => brandMatchesReportCode(item, row.brandCode));
    if (!brand) continue;
    const list = byCounter.get(door.counterId) ?? [];
    const existing = list.find(item => item.brandId === brand.id && item.posId === door.posId);
    if (existing) existing.actualAmount = Math.round((existing.actualAmount + row.amount) * 100) / 100;
    else list.push({ brandId: brand.id, posId: door.posId, actualAmount: row.amount });
    byCounter.set(door.counterId, list);
  }
  let filled = 0;
  for (const entry of Array.from(byCounter.entries())) {
    const counterId = entry[0];
    const rows = entry[1];
    try {
      await commissionRepo().saveActuals(counterId, month, rows, userId, ignoreLock);
      filled += rows.length;
    } catch {
      // A locked month keeps the previous actuals.
    }
  }
  return filled;
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  registerCommissionRoutes(app);
  registerSchBridgeRoutes(app);

  // === PUBLIC ENDPOINTS (no auth — server-to-server) ===
  app.get("/api/public/pos-locations", async (_req, res) => {
    try {
      const locations = await storage.getPosLocations();
      // Return ALL locations including inactive — consuming apps can filter/collapse as needed
      res.json(locations.map((l: any) => ({ id: l.id, salesChannel: l.salesChannel, storeCode: l.storeCode, siteCode: l.siteCode, storeName: l.storeName, isActive: l.isActive })));
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

    // Internal: list all active users (server-to-server, protected by shared secret)
    app.get("/api/internal/users", async (req, res) => {
          const secret = req.headers["x-internal-key"];
          if (!secret || secret !== process.env.INTERNAL_API_KEY) {
                  return res.status(401).json({ error: "Unauthorized" });
          }
          try {
                  const users = await storage.getUsers();
                  const safe = users.map((u: any) => ({
                            id: u.id, username: u.username, name: u.name,
                            role: u.role, isActive: u.isActive, canViewHistory: u.canViewHistory
                  }));
                  res.json(safe);
          } catch (err: any) { res.status(500).json({ error: err.message }); }
    });

    // Internal: list all active brands (server-to-server)
    app.get("/api/internal/brands", async (req, res) => {
          const secret = req.headers["x-internal-key"];
          if (!secret || secret !== process.env.INTERNAL_API_KEY) {
                  return res.status(401).json({ error: "Unauthorized" });
          }
          try {
                  const brands = await storage.getBrands();
                  res.json(brands.filter((b: any) => b.isActive));
          } catch (err: any) { res.status(500).json({ error: err.message }); }
    });

  
  // === AUTH ROUTES ===
  app.post("/api/auth/login", async (req, res) => {
    try {
      const { username, pin } = req.body;
      if (!username || !pin) {
        return res.status(400).json({ error: "Username and PIN required" });
      }
      const user = await storage.getUserByUsername(username);
      if (!user || !user.isActive) {
        return res.status(401).json({ error: "Invalid credentials" });
      }
      const valid = await bcrypt.compare(pin, user.pin);
      if (!valid) {
        return res.status(401).json({ error: "Invalid credentials" });
      }
      // Set session
      req.session.userId = user.id;
      req.session.role = user.role;

      // Get assigned POS
      const assignments = await storage.getUserPosAssignments(user.id);
      const posLocations = await storage.getPosLocations();
      const assignedPos = assignments
        .map(a => posLocations.find(p => p.id === a.posId))
        .filter(Boolean);

      return res.json({
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
        canViewHistory: user.canViewHistory,
        assignedPos,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/auth/logout", (req, res) => {
    req.session.destroy((err) => {
      if (err) return res.status(500).json({ error: "Logout failed" });
      res.json({ success: true });
    });
  });

  // Change own PIN (any authenticated user)
  app.post("/api/auth/change-pin", requireAuth, async (req, res) => {
    try {
      const { currentPin, newPin } = req.body;
      if (!currentPin || !newPin) return res.status(400).json({ error: "Current PIN and new PIN required" });
      if (newPin.length < 4) return res.status(400).json({ error: "New PIN must be at least 4 characters" });
      const user = await storage.getUser(req.session.userId);
      if (!user) return res.status(404).json({ error: "User not found" });
      const valid = await bcrypt.compare(currentPin, user.pin);
      if (!valid) return res.status(400).json({ error: "Current PIN is incorrect" });
      const hashed = await bcrypt.hash(newPin, 10);
      await storage.updateUser(user.id, { pin: hashed });
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/auth/me", async (req, res) => {
    if (!req.session || !req.session.userId) {
      return res.status(401).json({ error: "Not authenticated" });
    }
    const user = await storage.getUser(req.session.userId);
    if (!user || !user.isActive) {
      return res.status(401).json({ error: "User not found or inactive" });
    }
    const assignments = await storage.getUserPosAssignments(user.id);
    const posLocations = await storage.getPosLocations();
    const assignedPos = assignments
      .map(a => posLocations.find(p => p.id === a.posId))
      .filter(Boolean);

    return res.json({
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      canViewHistory: user.canViewHistory,
      assignedPos,
    });
  });

  // === POS LOCATIONS ===
  app.get("/api/pos-locations", requireAuth, async (_req, res) => {
    const locations = await storage.getPosLocations();
    res.json(locations);
  });

  app.get("/api/channel-reports/files", requireAuth, async (req, res) => {
    const user = await storage.getUser(req.session.userId!);
    if (!user || !canUseOfficeScreens(user.role)) {
      return res.status(403).json({ error: "You do not have access to this" });
    }
    const month = String(req.query.month ?? "");
    if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: "Choose a month." });
    res.json(await listUploadFiles(month));
  });

  app.get("/api/channel-reports/doors", requireAuth, async (req, res) => {
    const user = await storage.getUser(req.session.userId!);
    if (!user || !canUseOfficeScreens(user.role)) {
      return res.status(403).json({ error: "You do not have access to this" });
    }
    const month = String(req.query.month ?? "");
    const extra = String(req.query.months ?? "");
    const months = Array.from(new Set([month, ...extra.split(",")].map(item => item.trim()).filter(item => /^\d{4}-\d{2}$/.test(item))));
    if (months.length === 0) return res.status(400).json({ error: "Choose a month." });
    const [locations, users, assignments, counters] = await Promise.all([
      storage.getPosLocations(),
      storage.getUsers(),
      storage.getUserPosAssignments(),
      commissionRepo().listCounters(),
    ]);
    const channels: Channel[] = ["AEON", "LOGON", "SOGO"];
    const seen = new Set<string>();
    const found = [];
    for (const oneMonth of months) {
      for (const channel of channels) {
        const uploads = await listUploads(channel, oneMonth);
        for (const door of doorsInReport(channel, oneMonth, uploads)) {
          const key = `${door.channel}|${door.siteCode}`;
          if (seen.has(key)) continue;
          seen.add(key);
          found.push(door);
        }
      }
    }
    const doors = attachStaff(found, locations, users, assignments, counters)
      .sort((a, b) => a.channel.localeCompare(b.channel) || a.initials.localeCompare(b.initials));
    res.json(doors);
  });

  app.get("/api/channel-reports/door-sales", requireAuth, async (req, res) => {
    const user = await storage.getUser(req.session.userId!);
    if (!user || !canEditActuals(user.role)) {
      return res.status(403).json({ error: "You do not have access to this" });
    }
    const parsed = doorSalesQuery(req.query);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    try {
      res.json(await reportDoorSales(parsed.channel, parsed.month, parsed.siteCode));
    } catch (err: any) {
      res.status(500).json({ error: err.message || "The door sales could not be read." });
    }
  });

  app.get("/api/channel-reports", requireAuth, async (req, res) => {
    const user = await storage.getUser(req.session.userId!);
    if (!user || !canUseOfficeScreens(user.role)) {
      return res.status(403).json({ error: "You do not have access to this" });
    }
    const channel = String(req.query.channel ?? "") as Channel;
    const month = String(req.query.month ?? "");
    if (!["AEON", "LOGON", "SOGO"].includes(channel) || !/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: "Choose a channel and a month." });
    }
    const uploads = await listUploads(channel, month);
    res.json(combineUploads(channel, month, uploads));
  });

  app.post("/api/channel-reports", requireAuth, upload.single("file"), async (req: any, res) => {
    const user = await storage.getUser(req.session.userId!);
    if (!user || !canUseOfficeScreens(user.role)) {
      return res.status(403).json({ error: "You do not have access to this" });
    }
    const channel = String(req.body.channel ?? "") as Channel;
    const kind = String(req.body.kind ?? "") as UploadKind;
    const month = String(req.body.month ?? "");
    if (!["AEON", "LOGON", "SOGO"].includes(channel)) {
      return res.status(400).json({ error: "Choose AEON, LOGON, or SOGO." });
    }
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: "Choose the month, for example 2026-10." });
    }
    if (!req.file) return res.status(400).json({ error: "Choose an Excel file." });
    try {
      const parsed = parseUpload(req.file.buffer, channel, kind, month);
      if (channel === "AEON" && parsed.kind === "split") {
        await deleteUpload("AEON", month, "aeon");
      }
      await saveUpload(month, req.file.originalname || "upload.xlsx", parsed);
      const filled = await fillCommissionActuals(channel, month, user.id);
      const uploads = await listUploads(channel, month);
      res.json({ ...combineUploads(channel, month, uploads), filledActuals: filled });
    } catch (err: any) {
      res.status(400).json({ error: err.message || "The file could not be read." });
    }
  });

  app.delete("/api/channel-reports", requireAuth, async (req, res) => {
    const user = await storage.getUser(req.session.userId!);
    if (!user || !canUseOfficeScreens(user.role)) {
      return res.status(403).json({ error: "You do not have access to this" });
    }
    const channel = String(req.query.channel ?? "") as Channel;
    const kind = String(req.query.kind ?? "") as UploadKind;
    const month = String(req.query.month ?? "");
    if (!["AEON", "LOGON", "SOGO"].includes(channel) || !["aeon", "cashier", "split"].includes(kind)) {
      return res.status(400).json({ error: "Choose the channel and the file type." });
    }
    if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: "Choose a month." });
    const existing = await listUploads(channel, month);
    if (!existing.some(row => row.kind === kind)) {
      return res.status(404).json({ error: "That file is not saved for this month." });
    }
    const [locations, users, assignments, counters] = await Promise.all([
      storage.getPosLocations(),
      storage.getUsers(),
      storage.getUserPosAssignments(),
      commissionRepo().listCounters(),
    ]);
    const owners = await monthDoorOwners(month);
    const affected = attachStaff(doorsInReport(channel, month, existing), locations, users, assignments, counters, owners);
    const posIds = Array.from(new Set(affected.map(door => door.posId).filter((id): id is string => !!id)));
    await deleteUpload(channel, month, kind);
    await commissionRepo().removeActualsForPos(month, posIds);
    await fillCommissionActuals(channel, month, user.id, true);
    res.json({ ok: true });
  });

  app.post("/api/pos-locations", requireSettings, async (req, res) => {
    const { salesChannel, storeCode, storeName } = req.body;
    if (!salesChannel || !storeCode || !storeName) {
      return res.status(400).json({ error: "salesChannel, storeCode, storeName required" });
    }
    const pos = await storage.createPosLocation({ salesChannel, storeCode, storeName, siteCode: req.body.siteCode ?? "", isActive: req.body.isActive ?? true });
    res.json(pos);
  });

  app.patch("/api/pos-locations/:id", requireSettings, async (req, res) => {
    const pos = await storage.updatePosLocation(req.params.id as string, req.body);
    if (!pos) return res.status(404).json({ error: "Not found" });
    res.json(pos);
  });

  // === USERS ===
  app.get("/api/users", requireSettings, async (_req, res) => {
    const users = await storage.getUsers();
    // Don't send PINs to client
    const safe = users.map(u => ({ id: u.id, username: u.username, name: u.name, role: u.role, isActive: u.isActive, canViewHistory: u.canViewHistory }));
    res.json(safe);
  });

  app.post("/api/users", requireSettings, async (req, res) => {
    try {
      const { username, pin, name, role } = req.body;
      if (!username || !pin || !name) {
        return res.status(400).json({ error: "username, pin, name required" });
      }
      const actor = await storage.getUser(req.session.userId!);
      if (!assertRoleChange(actor?.role ?? "", role || "ba")) {
        return res.status(403).json({ error: "You cannot assign that role" });
      }
      const hashed = await bcrypt.hash(pin, 10);
      const user = await storage.createUser({ username, pin: hashed, name, role: role || "ba", isActive: true });
      res.json({ id: user.id, username: user.username, name: user.name, role: user.role, isActive: user.isActive, canViewHistory: user.canViewHistory });
    } catch (err: any) {
      const msg = err.message?.includes("unique") || err.message?.includes("UNIQUE") ? "Username already exists" : err.message;
      res.status(400).json({ error: msg });
    }
  });

  app.patch("/api/users/:id", requireSettings, async (req, res) => {
    try {
      const updates: any = { ...req.body };
      if (updates.pin) {
        updates.pin = await bcrypt.hash(updates.pin, 10);
      }
      if (updates.role) {
        const [actor, existing] = await Promise.all([
          storage.getUser(req.session.userId!),
          storage.getUser(req.params.id as string),
        ]);
        if (!existing) return res.status(404).json({ error: "Not found" });
        if (!assertRoleChange(actor?.role ?? "", updates.role, existing.role)) {
          return res.status(403).json({ error: "You cannot assign that role" });
        }
      }
      const user = await storage.updateUser(req.params.id as string, updates);
      if (!user) return res.status(404).json({ error: "Not found" });
      res.json({ id: user.id, username: user.username, name: user.name, role: user.role, isActive: user.isActive, canViewHistory: user.canViewHistory });
    } catch (err: any) {
      const msg = err.message?.includes("unique") || err.message?.includes("UNIQUE") ? "Username already exists" : err.message;
      res.status(400).json({ error: msg });
    }
  });

  app.delete("/api/users/:id", requireSettings, async (req, res) => {
    try {
      const targetId = req.params.id as string;
      const [actor, existing] = await Promise.all([
        storage.getUser(req.session.userId!),
        storage.getUser(targetId),
      ]);
      const decision = deleteUserDecision(actor?.role, actor?.id ?? "", targetId, !!existing);
      if (decision === "forbidden") return res.status(403).json({ error: "Only an admin can delete a user" });
      if (decision === "self") return res.status(400).json({ error: "You cannot delete your own account" });
      if (decision === "not_found") return res.status(404).json({ error: "Not found" });
      const removed = await storage.deleteUser(targetId);
      if (!removed) return res.status(404).json({ error: "Not found" });
      res.json({ ok: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message || "Could not delete this user" });
    }
  });

  // === USER-POS ASSIGNMENTS ===
  app.get("/api/user-pos-assignments", requireAuth, async (req, res) => {
    const userId = (req.query.userId as string) || undefined;
    const assignments = await storage.getUserPosAssignments(userId);
    res.json(assignments);
  });

  app.post("/api/user-pos-assignments", requireSettings, async (req, res) => {
    const { userId, posId, enabled } = req.body;
    if (!userId || !posId || typeof enabled !== "boolean") {
      return res.status(400).json({ error: "userId, posId, enabled required" });
    }
    await storage.setUserPosAssignment(userId, posId, enabled);
    res.json({ success: true });
  });

  // === BRAND-POS AVAILABILITY ===
  app.get("/api/brand-pos-availability", requireAuth, async (req, res) => {
    const posId = (req.query.posId as string) || undefined;
    const availability = await storage.getBrandPosAvailability(posId);
    res.json(availability);
  });

  app.post("/api/brand-pos-availability", requireSettings, async (req, res) => {
    const { brandId, posId, enabled } = req.body;
    if (!brandId || !posId || typeof enabled !== "boolean") {
      return res.status(400).json({ error: "brandId, posId, enabled required" });
    }
    await storage.setBrandPosAvailability(brandId, posId, enabled);
    res.json({ success: true });
  });

  // === COUNTERS (legacy, protected) ===
  app.get("/api/counters", requireAuth, async (_req, res) => {
    const counters = await storage.getCounters();
    res.json(counters);
  });

  app.post("/api/counters", requireSettings, async (req, res) => {
    const parsed = insertCounterSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.message });
    const counter = await storage.createCounter(parsed.data);
    res.json(counter);
  });

  app.patch("/api/counters/:id", requireSettings, async (req, res) => {
    const counter = await storage.updateCounter(req.params.id as string, req.body);
    if (!counter) return res.status(404).json({ error: "Not found" });
    res.json(counter);
  });

  // === BRANDS ===
  // === CATEGORIES ===
  app.get("/api/categories", requireAuth, async (_req, res) => {
    const categories = await storage.getCategories();
    res.json(categories);
  });

  app.post("/api/categories", requireSettings, async (req, res) => {
    const parsed = insertCategorySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.message });
    const cat = await storage.createCategory(parsed.data);
    res.json(cat);
  });

  app.patch("/api/categories/:id", requireSettings, async (req, res) => {
    const cat = await storage.updateCategory(req.params.id as string, req.body);
    if (!cat) return res.status(404).json({ error: "Not found" });
    res.json(cat);
  });

  app.delete("/api/categories/:id", requireSettings, async (req, res) => {
    await storage.deleteCategory(req.params.id as string);
    res.json({ ok: true });
  });

  // === BRANDS ===
  app.get("/api/brands", requireAuth, async (_req, res) => {
    const brands = await storage.getBrands();
    res.json(brands);
  });

  app.post("/api/brands", requireSettings, async (req, res) => {
    const parsed = insertBrandSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.message });
    try {
      const brand = await storage.createBrand(parsed.data);
      res.json(brand);
    } catch (err: any) {
      res.status(400).json({ error: err.message || "Could not add the brand" });
    }
  });

  app.patch("/api/brands/:id", requireSettings, async (req, res) => {
    try {
      const brand = await storage.updateBrand(req.params.id as string, req.body);
      if (!brand) return res.status(404).json({ error: "Not found" });
      res.json(brand);
    } catch (err: any) {
      res.status(400).json({ error: err.message || "Could not update the brand" });
    }
  });

  // === COUNTER-BRAND ASSIGNMENTS (legacy, protected) ===
  app.get("/api/counter-brands", requireAuth, async (_req, res) => {
    const assignments = await storage.getCounterBrands();
    res.json(assignments);
  });

  app.get("/api/counter-brands/:counterId", requireAuth, async (req, res) => {
    const assignments = await storage.getCounterBrandsByCounter(req.params.counterId as string);
    res.json(assignments);
  });

  app.post("/api/counter-brands", requireSettings, async (req, res) => {
    const { counterId, brandId, enabled } = req.body;
    await storage.setCounterBrand(counterId, brandId, enabled);
    res.json({ success: true });
  });

  // === SALES ENTRIES ===
  app.get("/api/sales", requireAuth, async (req, res) => {
    const filters: any = {};
    if (req.query.counterId) filters.counterId = req.query.counterId as string;
    if (req.query.brandId) filters.brandId = req.query.brandId as string;
    if (req.query.date) filters.date = req.query.date as string;
    if (req.query.startDate) filters.startDate = req.query.startDate as string;
    if (req.query.endDate) filters.endDate = req.query.endDate as string;
    const entries = await storage.getSalesEntries(filters);
    res.json(entries);
  });

  app.post("/api/sales/batch", requireAuth, async (req, res) => {
    const parsed = batchSalesSubmissionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.message });
    const userId = req.session.userId;
    await storage.submitBatchSales(parsed.data, userId);
    res.json({ success: true });
  });

  // === PROMOTIONS ===
  app.get("/api/promotions", requireAuth, async (_req, res) => {
    const promotions = await storage.getPromotions();
    res.json(promotions);
  });

  app.get("/api/promotions/active", requireAuth, async (req, res) => {
    const date = (req.query.date as string) || new Date().toISOString().split("T")[0];
    const promos = await storage.getActivePromotions(date);
    res.json(promos);
  });

  app.post("/api/promotions", requireManagement, async (req, res) => {
    const parsed = insertPromotionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.message });
    const promo = await storage.createPromotion(parsed.data);
    res.json(promo);
  });

  app.patch("/api/promotions/:id", requireManagement, async (req, res) => {
    const promo = await storage.updatePromotion(req.params.id as string, req.body);
    if (!promo) return res.status(404).json({ error: "Not found" });
    res.json(promo);
  });

  // DELETE promotion (management or server-to-server)
  app.delete("/api/promotions/:id", requireManagement, async (req, res) => {
    try {
      // Fetch promo before deleting to get sourceScenarioId for Simulator notification
      const promo = await storage.getPromotion(req.params.id as string);
      await storage.deletePromotion(req.params.id as string);

      // Notify Simulator if this promo came from there
      if (promo?.sourceApp === "simulator" && promo?.sourceScenarioId) {
        const simulatorUrl = process.env.SIMULATOR_URL || "https://promo-pricing-simulator-v2-production.up.railway.app";
        try {
          await fetch(`${simulatorUrl}/api/promotion-history/notify-deleted`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sourceScenarioId: promo.sourceScenarioId }),
          });
        } catch { /* best-effort, don't fail the delete if Simulator is unreachable */ }
      }

      return res.json({ ok: true });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // DELETE promotion by source scenario ID (server-to-server from Simulator, no auth)
  app.delete("/api/promotions/by-source/:sourceId", async (req, res) => {
    try {
      const count = await storage.deletePromotionBySourceId(req.params.sourceId);
      return res.json({ ok: true, deleted: count });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // POST /api/promotions/link-simulator-number — Simulator calls this after creating its history row
  // so tracker can display the matching #N. Keyed by sourceScenarioId. Optionally also sets brand.
  app.post("/api/promotions/link-simulator-number", async (req, res) => {
    try {
      const { sourceScenarioId, simulatorPromoNumber, brand } = req.body;
      if (!sourceScenarioId) return res.status(400).json({ error: "sourceScenarioId required" });
      const all = await storage.getPromotions();
      const matches = (all as any[]).filter(p => p.sourceScenarioId === sourceScenarioId);
      const brands = brand ? await storage.getBrands() : [];
      const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
      const needle = brand ? normalize(brand as string) : "";
      const resolvedBrand = brand ? brands.find((b: any) => normalize(b.name) === needle) : null;
      let updated = 0;
      for (const m of matches) {
        const patch: any = {};
        if (typeof simulatorPromoNumber === "number") patch.simulatorPromoNumber = simulatorPromoNumber;
        if (resolvedBrand && !m.brandId) patch.brandId = resolvedBrand.id;
        if (Object.keys(patch).length > 0) {
          await storage.updatePromotion(m.id, patch);
          updated++;
        }
      }
      return res.json({ ok: true, updated, brandResolved: resolvedBrand?.name || null });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // GET /api/public/promotion-redemption-stats?sourceScenarioId=...
  // No-auth, server-to-server. Returns whether the linked tracker promotion has
  // any recorded redemptions (gwpGiven from results, redemptionCount from
  // deductions). Used by Simulator's edit-mode to warn before retroactive edits.
  app.get("/api/public/promotion-redemption-stats", async (req, res) => {
    try {
      const sourceScenarioId = req.query.sourceScenarioId as string | undefined;
      if (!sourceScenarioId) return res.status(400).json({ error: "sourceScenarioId required" });
      const all = await storage.getPromotions();
      const matches = (all as any[]).filter(p => p.sourceScenarioId === sourceScenarioId);
      if (matches.length === 0) {
        return res.json({ found: false, totalRedemptions: 0, totalGwpGiven: 0, totalDeductionAmount: 0, firstDate: null, lastDate: null, counterCount: 0 });
      }
      let totalRedemptions = 0;
      let totalGwpGiven = 0;
      let totalDeductionAmount = 0;
      const dates = new Set<string>();
      const counters = new Set<string>();
      for (const m of matches) {
        const results = await storage.getPromotionResults({ promotionId: m.id });
        for (const r of results) {
          if ((r.gwpGiven ?? 0) > 0) {
            totalGwpGiven += r.gwpGiven;
            dates.add(r.date);
            counters.add(r.counterId);
          }
        }
        const deductions = await storage.getPromotionDeductions({ promotionId: m.id });
        for (const d of deductions) {
          if ((d.redemptionCount ?? 0) > 0) {
            totalRedemptions += d.redemptionCount;
            totalDeductionAmount += d.totalDeduction ?? 0;
            dates.add(d.date);
            counters.add(d.counterId);
          }
        }
      }
      const sortedDates = Array.from(dates).sort();
      return res.json({
        found: true,
        totalRedemptions: totalRedemptions + totalGwpGiven,
        totalGwpGiven,
        totalDeductionAmount,
        firstDate: sortedDates[0] ?? null,
        lastDate: sortedDates[sortedDates.length - 1] ?? null,
        counterCount: counters.size,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // POST /api/promotions/push — receive promotion from Simulator (no auth — server-to-server)
  app.post("/api/promotions/push", async (req, res) => {
    try {
      const data = req.body;
      if (!data.name || !data.type || !data.startDate || !data.endDate) {
        return res.status(400).json({ error: "name, type, startDate, endDate are required" });
      }

      // Resolve brand name to brandId early (needed for both create and update)
      // Simulator sends "brand" field; older clients used "brandName". Accept both.
      // Match tolerates hyphens/spaces/punctuation (e.g. "Addmino-18" == "Addmino18").
      //
      // Defense-in-depth: a previous simulator version sent the brand NAME
      // in the brandId slot. Detect that case (brandId looks nothing like a
      // UUID) and re-resolve so we don't poison the brand filter.
      const incomingBrandName: string | undefined = data.brandName || data.brand;
      const looksLikeUuid = (v: any) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
      const needsResolve = !data.brandId || (typeof data.brandId === "string" && !looksLikeUuid(data.brandId));
      if (needsResolve) {
        const candidate: string | undefined = incomingBrandName || (typeof data.brandId === "string" ? data.brandId : undefined);
        if (candidate) {
          const allBrands = await storage.getBrands();
          const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
          const needle = normalize(candidate);
          const brandMatch = allBrands.find((b: any) => normalize(b.name) === needle);
          if (brandMatch) data.brandId = brandMatch.id;
          else if (!looksLikeUuid(data.brandId)) data.brandId = null; // strip the bad value
        }
      }

      const existing = await storage.getPromotions();

      // Check 1: re-push with the same sourceScenarioId. Treat this as a
      // CONSOLIDATING update — all matching tracker rows are collapsed into a
      // single canonical row built from the new payload. This is what makes
      // “untick SOGO and redeploy” actually remove SOGO from BAs’ view: the
      // SOGO row gets deleted along with the others, replaced by one row
      // whose shopLocation no longer contains SOGO.
      //
      // Why not a per-field update? Older pushes split into one row per
      // location, so there is no single row to update — we have to fold
      // them into one before applying the new state.
      // Legacy fallback: pre-link these rows by adopting the new
      // sourceScenarioId. Only applies when no rows match the incoming ID
      // exactly. We match on (sourceApp=simulator, name, promotionLayer) so
      // that older split-row pushes with no sourceScenarioId can still be
      // collapsed into a single canonical row by the consolidate path below.
      if (data.sourceScenarioId) {
        const exactMatches = existing.filter(p => p.sourceScenarioId === data.sourceScenarioId && p.promotionLayer === data.promotionLayer);
        if (exactMatches.length === 0 && data.name && data.promotionLayer) {
          const orphanCandidates = existing.filter(p =>
            (p.sourceApp || "") === "simulator" &&
            !p.sourceScenarioId &&
            p.promotionLayer === data.promotionLayer &&
            (p.name || "").trim().toLowerCase() === (data.name || "").trim().toLowerCase()
          );
          // Adopt the new sourceScenarioId on each orphan so the consolidate
          // step below picks them up uniformly.
          for (const orphan of orphanCandidates) {
            try { await storage.updatePromotion(orphan.id, { ...orphan, sourceScenarioId: data.sourceScenarioId }); } catch { /* best-effort */ }
          }
        }
      }

      if (data.sourceScenarioId) {
        const matches = existing.filter(p => p.sourceScenarioId === data.sourceScenarioId && p.promotionLayer === data.promotionLayer)
          .concat(
            // Also include rows we just adopted in the loop above. Re-fetching
            // would be cleaner but is more expensive; the in-memory `existing`
            // is stale for adopted rows so we add them by name match.
            existing.filter(p =>
              (p.sourceApp || "") === "simulator" &&
              !p.sourceScenarioId &&
              p.promotionLayer === data.promotionLayer &&
              (p.name || "").trim().toLowerCase() === (data.name || "").trim().toLowerCase()
            )
          )
          // Dedup by id
          .filter((p, i, arr) => arr.findIndex(q => q.id === p.id) === i);
        if (matches.length > 0) {
          // Preserve the FIRST matching row’s id so foreign keys
          // (promotion_results, promotion_deductions) stay intact. Delete
          // any extras, then patch the survivor with the full new payload.
          const survivor = matches[0];
          const extras = matches.slice(1);
          for (const e of extras) {
            try { await storage.deletePromotion(e.id); } catch { /* best effort */ }
          }
          const merged: any = {
            ...survivor,
            ...data,
            id: survivor.id,
            // Allow shopLocation to be cleared (empty string) on deactivate —
            // don’t fall back to survivor.shopLocation in that case.
            shopLocation: data.shopLocation !== undefined ? data.shopLocation : survivor.shopLocation,
          };
          const updated = await storage.updatePromotion(survivor.id, merged);
          return res.json({ action: "consolidated", deletedExtras: extras.length, promotion: updated });
        }
      }

      // Check 2: duplicate detection for counter/channel promos
      // If another team already pushed an identical counter/channel promo for the same period, skip it
      if (data.promotionLayer === "counter" || data.promotionLayer === "channel") {
        const duplicate = existing.find(p =>
          p.promotionLayer === data.promotionLayer &&
          p.type === data.type &&
          p.startDate === data.startDate &&
          p.endDate === data.endDate &&
          p.isActive &&
          // Match by mechanics (the description of what the promo does)
          p.mechanics === data.mechanics
        );
        if (duplicate) {
          return res.json({
            action: "skipped",
            reason: `A ${data.promotionLayer} promotion with the same mechanics already exists for this period: "${duplicate.name}"`,
            existingPromotion: duplicate,
          });
        }
      }

      const promo = await storage.createPromotion({
        ...data,
        sourceApp: data.sourceApp || "simulator",
        trackable: data.trackable ?? false,
        isActive: data.isActive ?? true,
      });
      return res.json({ action: "created", promotion: promo });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // === INCENTIVE SCHEMES ===
  app.get("/api/incentive-schemes", requireAuth, async (_req, res) => {
    try {
      const schemes = await storage.listIncentiveSchemes();
      res.json(schemes);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  app.get("/api/incentive-schemes/month/:month", requireAuth, async (req, res) => {
    try {
      const schemes = await storage.getIncentiveSchemesByMonth(req.params.month);
      res.json(schemes);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  app.get("/api/incentive-progress", requireAuth, async (req, res) => {
    try {
      const month = req.query.month as string;
      const userId = req.query.userId as string | undefined;
      const posId = req.query.posId as string | undefined;
      if (!month) return res.status(400).json({ error: "month required" });
      const progress = await storage.getIncentiveProgress(month, userId, posId);
      res.json(progress);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  // Daily incentive progress for a specific date
  app.get("/api/incentive-progress-daily", requireAuth, async (req, res) => {
    try {
      const month = req.query.month as string;
      const date = req.query.date as string;
      const userId = req.query.userId as string | undefined;
      if (!month || !date) return res.status(400).json({ error: "month and date required" });
      const progress = await storage.getIncentiveProgressDaily(month, date, userId);
      res.json(progress);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  // Incentive daily entries (BA input)
  app.get("/api/incentive-entries", requireAuth, async (req, res) => {
    try {
      const { schemeId, userId, month } = req.query as { schemeId: string; userId: string; month: string };
      if (!schemeId || !userId || !month) return res.status(400).json({ error: "schemeId, userId, month required" });
      const entries = await storage.getIncentiveEntries(schemeId, userId, month);
      res.json(entries);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  app.get("/api/incentive-entry", requireAuth, async (req, res) => {
    try {
      const { schemeId, userId, date } = req.query as { schemeId: string; userId: string; date: string };
      if (!schemeId || !userId || !date) return res.status(400).json({ error: "schemeId, userId, date required" });
      const value = await storage.getIncentiveEntry(schemeId, userId, date);
      res.json({ value });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  app.post("/api/incentive-entry", requireAuth, async (req, res) => {
    try {
      const { schemeId, date, value, posId } = req.body;
      const userId = req.session.userId;
      if (!schemeId || !date || value === undefined || !userId) return res.status(400).json({ error: "schemeId, date, value required" });
      await storage.upsertIncentiveEntry(schemeId, userId, date, Number(value), posId);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  // Bulk get today's entries for all schemes (for BA view)
  app.get("/api/incentive-entries-daily", requireAuth, async (req, res) => {
    try {
      const { month, date, userId } = req.query as { month: string; date: string; userId: string };
      if (!month || !date || !userId) return res.status(400).json({ error: "month, date, userId required" });
      const schemes = await storage.getIncentiveSchemesByMonth(month);
      const result: Record<string, number> = {};
      for (const s of schemes) {
        result[s.id] = await storage.getIncentiveEntry(s.id, userId, date);
      }
      res.json(result);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  // Bulk get accumulated entries for all schemes in a month
  app.get("/api/incentive-entries-total", requireAuth, async (req, res) => {
    try {
      const { month, userId } = req.query as { month: string; userId: string };
      if (!month || !userId) return res.status(400).json({ error: "month, userId required" });
      const schemes = await storage.getIncentiveSchemesByMonth(month);
      const result: Record<string, number> = {};
      for (const s of schemes) {
        const entries = await storage.getIncentiveEntries(s.id, userId, month);
        result[s.id] = entries.reduce((sum, e) => sum + e.value, 0);
      }
      res.json(result);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/incentive-schemes/:id", requireAuth, async (req, res) => {
    try {
      const scheme = await storage.getIncentiveScheme(req.params.id);
      if (!scheme) return res.status(404).json({ error: "Not found" });
      res.json(scheme);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  app.post("/api/incentive-schemes", requireSettings, async (req, res) => {
    try {
      const data = req.body;
      if (!data.name || !data.month || !data.category || !data.metric) {
        return res.status(400).json({ error: "name, month, category, and metric are required" });
      }
      const scheme = await storage.createIncentiveScheme(data);
      res.json(scheme);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  app.patch("/api/incentive-schemes/:id", requireSettings, async (req, res) => {
    try {
      const scheme = await storage.updateIncentiveScheme(req.params.id, req.body);
      if (!scheme) return res.status(404).json({ error: "Not found" });
      res.json(scheme);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  app.delete("/api/incentive-schemes/:id", requireSettings, async (req, res) => {
    try {
      await storage.deleteIncentiveScheme(req.params.id);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Per-store incentive progress for a given scheme
  app.get("/api/incentive-progress-by-store", requireAuth, async (req, res) => {
    try {
      const month = req.query.month as string;
      const schemeId = req.query.schemeId as string;
      if (!month || !schemeId) return res.status(400).json({ error: "month and schemeId required" });
      const progress = await storage.getIncentiveProgressByStore(month, schemeId);
      res.json(progress);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Bulk per-store progress for ALL active schemes in a month. Used by
  // the Incentive Earnings by Store summary table on the management
  // dashboard. Returns { schemeId: { counterId: total, ... }, ... }.
  // Gated to management because the table is a payroll-grade summary.
  app.get("/api/incentive-progress-by-store-bulk", requireManagement, async (req, res) => {
    try {
      const month = req.query.month as string;
      if (!month) return res.status(400).json({ error: "month required" });
      const data = await storage.getIncentiveProgressByStoreBulk(month);
      res.json(data);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // === POS DAILY FIGURES ===
  app.get("/api/pos-daily-figures", requireAuth, async (req, res) => {
    try {
      const { counterId, date, startDate, endDate } = req.query as Record<string, string>;
      const figures = await storage.getPosDailyFigures({ counterId, date, startDate, endDate });
      res.json(figures);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // === SIMULATOR PRODUCT LOOKUP (proxy to Promo Pricing Simulator) ===
  app.get("/api/simulator-products", requireSettings, async (req, res) => {
    try {
      const brand = req.query.brand as string | undefined;
      const simulatorUrl = process.env.SIMULATOR_URL || "https://promo-pricing-simulator-v2-production.up.railway.app";
      const url = brand
        ? `${simulatorUrl}/api/public/products?brand=${encodeURIComponent(brand)}`
        : `${simulatorUrl}/api/public/products`;
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`Simulator returned ${resp.status}`);
      const products = await resp.json();
      res.json(products);
    } catch (err: any) {
      console.error("[simulator-products] Error:", err.message);
      res.status(502).json({ error: "Failed to fetch products from Simulator", detail: err.message });
    }
  });

  // === PROMOTION RESULTS ===
  app.get("/api/promotion-results", requireAuth, async (req, res) => {
    const filters: any = {};
    if (req.query.promotionId) filters.promotionId = req.query.promotionId as string;
    if (req.query.counterId) filters.counterId = req.query.counterId as string;
    if (req.query.date) filters.date = req.query.date as string;
    const results = await storage.getPromotionResults(filters);
    res.json(results);
  });

  // === PROMOTION DEDUCTIONS ===
  // One row per (promotion, counter, date) recording how many 'Get Y' rewards
  // the BA handed out that day and the resulting HK$ deduction.
  app.get("/api/promotion-deductions", requireAuth, async (req, res) => {
    const filters: any = {};
    if (req.query.promotionId) filters.promotionId = req.query.promotionId as string;
    if (req.query.counterId) filters.counterId = req.query.counterId as string;
    if (req.query.date) filters.date = req.query.date as string;
    if (req.query.startDate) filters.startDate = req.query.startDate as string;
    if (req.query.endDate) filters.endDate = req.query.endDate as string;
    const results = await storage.getPromotionDeductions(filters);
    res.json(results);
  });

  // === DELETE SALES BY DATE RANGE (management only) ===
  app.delete("/api/sales", requireManagement, async (req, res) => {
    try {
      const { startDate, endDate } = req.query as { startDate?: string; endDate?: string };
      if (!startDate || !endDate) return res.status(400).json({ error: "startDate and endDate required" });
      // Get entries in range then delete each
      const entries = await storage.getSalesEntries({ startDate, endDate });
      for (const e of entries) {
        await storage.deleteSalesEntry(e.id);
      }
      res.json({ deleted: entries.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // === BULK SALES IMPORT (management only) ===
  app.post("/api/sales/import", requireManagement, async (req, res) => {
    try {
      const { records } = req.body;
      if (!Array.isArray(records)) return res.status(400).json({ error: "records array required" });

      const posLocations = await storage.getPosLocations();
      const brands = await storage.getBrands();
      let skipped = 0;
      const missingPos: string[] = [];
      const missingBrands: string[] = [];
      const entriesToUpsert: { counterId: string; brandId: string; date: string; orders: number; units: number; amount: number; gwpCount: number }[] = [];

      // Phase 1: resolve POS and brands, build entries array
      for (const rec of records) {
        const { date, salesChannel, posCode, brandName, amount, orders, units } = rec;
        if (!date || !posCode || !brandName) { skipped++; continue; }

        // Find POS by channel + code
        const channel = salesChannel || "LOGON";
        let pos = posLocations.find(p => p.salesChannel.toUpperCase() === channel.toUpperCase() && p.storeCode.toUpperCase() === posCode.toUpperCase());

        // Create POS if not found
        if (!pos) {
          if (!missingPos.includes(`${channel}/${posCode}`)) missingPos.push(`${channel}/${posCode}`);
          pos = await storage.createPosLocation({ salesChannel: channel, storeCode: posCode, storeName: `${channel} ${posCode} (auto-created)`, isActive: false });
          posLocations.push(pos);
        }

        // Find brand
        const brand = brands.find(b => b.name.toLowerCase() === brandName.toLowerCase());
        if (!brand) {
          if (!missingBrands.includes(brandName)) missingBrands.push(brandName);
          skipped++;
          continue;
        }

        entriesToUpsert.push({
          counterId: pos.id,
          brandId: brand.id,
          date,
          orders: orders ?? 0,
          units: units ?? 0,
          amount: amount ?? 0,
          gwpCount: 0,
        });
      }

      // Phase 2: deduplicate entries (last wins for same counter+brand+date)
      const deduped = new Map<string, typeof entriesToUpsert[0]>();
      for (const e of entriesToUpsert) {
        deduped.set(`${e.counterId}|${e.brandId}|${e.date}`, e);
      }
      const uniqueEntries = Array.from(deduped.values());

      // Phase 3: bulk upsert all entries
      const imported = await storage.bulkUpsertSalesEntries(uniqueEntries);

      res.json({ imported, skipped, missingPos, missingBrands, total: records.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // === UPDATE UNITS ONLY (management only) ===
  app.post("/api/sales/update-units", requireManagement, async (req, res) => {
    try {
      const { records } = req.body;
      if (!Array.isArray(records)) return res.status(400).json({ error: "records array required" });

      const posLocations = await storage.getPosLocations();
      const brands = await storage.getBrands();
      let updated = 0;
      let skipped = 0;
      const notFound: string[] = [];

      for (const rec of records) {
        const { date, salesChannel, posCode, brandName, units } = rec;
        if (!date || !posCode || !brandName || units === undefined) { skipped++; continue; }

        const channel = salesChannel || "LOGON";
        const pos = posLocations.find(p => p.salesChannel.toUpperCase() === channel.toUpperCase() && p.storeCode.toUpperCase() === posCode.toUpperCase());
        if (!pos) { skipped++; continue; }

        const brand = brands.find(b => b.name.toLowerCase() === brandName.toLowerCase());
        if (!brand) { skipped++; continue; }

        // Find existing entry and update only units
        const entries = await storage.getSalesEntries({ counterId: pos.id, brandId: brand.id, date });
        if (entries.length > 0) {
          await storage.upsertSalesEntry({
            counterId: pos.id,
            brandId: brand.id,
            date,
            orders: entries[0].orders,
            units: units,
            amount: entries[0].amount,
            gwpCount: entries[0].gwpCount,
          });
          updated++;
        } else {
          // No existing entry — create one with just units (amount=0)
          await storage.upsertSalesEntry({
            counterId: pos.id,
            brandId: brand.id,
            date,
            orders: 0,
            units: units,
            amount: 0,
            gwpCount: 0,
          });
          updated++;
          if (!notFound.includes(`${channel}/${posCode}/${brandName}/${date}`)) {
            notFound.push(`${channel}/${posCode}/${brandName}/${date}`);
          }
        }
      }

      res.json({ updated, skipped, newEntries: notFound.length, total: records.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // === DAILY REPORT EXCEL IMPORT ===
  app.post("/api/import/daily-report", requireManagement, upload.single("file"), async (req: any, res) => {
    try {
      const file = req.file;
      if (!file) return res.status(400).json({ error: "No file uploaded" });

      const month = req.body.month as string; // e.g. "2026-01"
      if (!month || !/^\d{4}-\d{2}$/.test(month)) {
        return res.status(400).json({ error: "Month required in YYYY-MM format" });
      }

      const wb = XLSX.read(file.buffer, { type: "buffer" });
      const posLocations = await storage.getPosLocations();
      const brands = await storage.getBrands();

      const skipSheets = ["COUNTER TOTAL", "BRAND"];
      const posSheets = wb.SheetNames.filter(s => !skipSheets.includes(s.toUpperCase()));

      let imported = 0;
      let posFiguresImported = 0;
      let skippedRows = 0;
      const missingBrands: string[] = [];
      const missingPos: string[] = [];
      const sheetResults: Record<string, { sales: number; posFigure: number }> = {};

      for (const sheetName of posSheets) {
        const ws = wb.Sheets[sheetName];
        if (!ws) continue;

        // Parse sheet name: StoreCode_POS_Channel
        const parts = sheetName.split("_");
        if (parts.length < 3) { skippedRows++; continue; }
        const [_storeCode, posCode, channel] = parts;

        // Find POS location
        let pos = posLocations.find(p =>
          p.storeCode.toUpperCase() === posCode.toUpperCase() &&
          p.salesChannel.toUpperCase() === channel.toUpperCase()
        );
        if (!pos) {
          const key = `${channel}/${posCode}`;
          if (!missingPos.includes(key)) missingPos.push(key);
          // Auto-create inactive POS
          pos = await storage.createPosLocation({
            salesChannel: channel, storeCode: posCode,
            storeName: `${posCode} (auto-created)`, isActive: false,
          });
          posLocations.push(pos);
        }

        let sheetSales = 0;
        let sheetPosFigure = 0;

        // Helper to read cell value
        const cell = (r: number, c: number): any => {
          const addr = XLSX.utils.encode_cell({ r: r - 1, c: c - 1 }); // 1-based to 0-based
          return ws[addr]?.v ?? null;
        };

        // Parse brand rows (rows 4-60, each brand = 3 rows: 單數/每日生意/累積生意)
        let r = 4;
        while (r <= 60) {
          const brandCode = cell(r, 1);
          const rowType = cell(r, 2);

          if (brandCode && rowType === "單數") {
            const code = String(brandCode).trim();
            const brandName = BRAND_CODE_MAP[code];
            if (!brandName) {
              if (!missingBrands.includes(code)) missingBrands.push(code);
              r += 3;
              continue;
            }

            const brand = brands.find(b => b.name.toLowerCase() === brandName.toLowerCase());
            if (!brand) {
              if (!missingBrands.includes(brandName)) missingBrands.push(brandName);
              r += 3;
              continue;
            }

            // Parse daily data: Col C (3) = Day 1 through Col AG (33) = Day 31
            for (let day = 1; day <= 31; day++) {
              const col = day + 2; // C=3 for day 1
              const rawInvoices = Number(cell(r, col)) || 0;
              const invoices = Math.round(rawInvoices); // ensure integer
              const dailySales = Number(cell(r + 1, col)) || 0;

              if (invoices > 0 || dailySales > 0) {
                const dateStr = `${month}-${String(day).padStart(2, "0")}`;
                await storage.upsertSalesEntry({
                  counterId: pos!.id,
                  brandId: brand.id,
                  date: dateStr,
                  orders: invoices,
                  units: 0,
                  amount: dailySales,
                  gwpCount: 0,
                  submittedBy: null,
                });
                imported++;
                sheetSales += dailySales;
              }
            }
            r += 3;
          } else {
            r += 1;
          }
        }

        // Parse POS system figure (row 62): 對數紙
        const row62Label = String(cell(62, 1) || "");
        if (row62Label.includes("對數紙")) {
          for (let day = 1; day <= 31; day++) {
            const col = day + 2;
            const posFig = Number(cell(62, col)) || 0;
            if (posFig > 0) {
              const dateStr = `${month}-${String(day).padStart(2, "0")}`;
              await storage.upsertPosDailyFigure(pos!.id, dateStr, posFig);
              posFiguresImported++;
              sheetPosFigure += posFig;
            }
          }
        }

        sheetResults[sheetName] = { sales: sheetSales, posFigure: sheetPosFigure };
      }

      res.json({
        imported,
        posFiguresImported,
        skippedRows,
        missingBrands,
        missingPos,
        sheetsProcessed: Object.keys(sheetResults).length,
        sheetResults,
      });
    } catch (err: any) {
      console.error("[import] Daily report error:", err);
      res.status(500).json({ error: err.message });
    }
  });

  return httpServer;
}
