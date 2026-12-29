import {
  type Counter, type InsertCounter,
  type Brand, type InsertBrand,
  type CounterBrand, type InsertCounterBrand,
  type SalesEntry, type InsertSalesEntry,
  type Promotion, type InsertPromotion,
  type PromotionResult, type InsertPromotionResult,
  type PromotionDeduction, type InsertPromotionDeduction,
  type BatchSalesSubmission,
  type PosLocation, type InsertPosLocation,
  type User, type InsertUser,
  type UserPosAssignment,
  type BrandPosAvailability,
  type Category, type InsertCategory,
  type IncentiveScheme, type InsertIncentiveScheme,
  type PosDailyFigure, type InsertPosDailyFigure,
} from "@shared/schema";
import { allocateDeductions } from "@shared/deductionAllocation";
import { conflictingInitial, packBrandInitials, seededBrandInitials } from "@shared/scheme";
import { randomUUID } from "crypto";
import bcrypt from "bcryptjs";
import pg from "pg";

/** Fields that define an incentive. A second Create with the same values is the same scheme. */
function incentiveIdentity(data: InsertIncentiveScheme) {
  return {
    name: data.name,
    month: data.month,
    category: data.category,
    targetId: data.targetId ?? null,
    targetName: data.targetName ?? null,
    metric: data.metric,
    threshold: data.threshold ?? 0,
    rewardBasis: data.rewardBasis ?? "fixed",
    rewardAmount: data.rewardAmount ?? 0,
    rewardPerAmountUnit: data.rewardPerAmountUnit ?? null,
    isActive: data.isActive ?? true,
    posIds: data.posIds ?? null,
    notes: data.notes ?? null,
    rewardTiers: data.rewardTiers ?? null,
    tierMode: data.tierMode ?? null,
    storeThresholds: data.storeThresholds ?? null,
    incentiveOffset: data.incentiveOffset ?? null,
    comboBonus: data.comboBonus ?? null,
    targetProducts: data.targetProducts ?? null,
  };
}

function isSameIncentiveScheme(existing: IncentiveScheme, data: InsertIncentiveScheme): boolean {
  const next = incentiveIdentity(data);
  return (Object.keys(next) as (keyof typeof next)[]).every(
    (key) => (existing[key] ?? null) === (next[key] ?? null),
  );
}

export interface IStorage {
  init(): Promise<void>;
  // Counters (legacy)
  getCounters(): Promise<Counter[]>;
  getCounter(id: string): Promise<Counter | undefined>;
  createCounter(counter: InsertCounter): Promise<Counter>;
  updateCounter(id: string, data: Partial<InsertCounter>): Promise<Counter | undefined>;

  // Categories
  getCategories(): Promise<Category[]>;
  createCategory(cat: InsertCategory): Promise<Category>;
  updateCategory(id: string, data: Partial<InsertCategory>): Promise<Category | undefined>;
  deleteCategory(id: string): Promise<void>;

  // Brands
  getBrands(): Promise<Brand[]>;
  getBrand(id: string): Promise<Brand | undefined>;
  createBrand(brand: InsertBrand): Promise<Brand>;
  updateBrand(id: string, data: Partial<InsertBrand>): Promise<Brand | undefined>;

  // Counter-Brand assignments (legacy)
  getCounterBrands(): Promise<CounterBrand[]>;
  getCounterBrandsByCounter(counterId: string): Promise<CounterBrand[]>;
  setCounterBrand(counterId: string, brandId: string, enabled: boolean): Promise<void>;

  // Sales entries
  getSalesEntries(filters?: { counterId?: string; brandId?: string; startDate?: string; endDate?: string; date?: string }): Promise<SalesEntry[]>;
  createSalesEntry(entry: InsertSalesEntry): Promise<SalesEntry>;
  upsertSalesEntry(entry: InsertSalesEntry): Promise<SalesEntry>;
  submitBatchSales(submission: BatchSalesSubmission, submittedBy?: string): Promise<void>;
  deleteSalesEntry(id: string): Promise<void>;
  bulkUpsertSalesEntries(entries: InsertSalesEntry[]): Promise<number>;

  // Promotions
  getPromotions(): Promise<Promotion[]>;
  getPromotion(id: string): Promise<Promotion | undefined>;
  getActivePromotions(date: string): Promise<Promotion[]>;
  createPromotion(promo: InsertPromotion): Promise<Promotion>;
  updatePromotion(id: string, data: Partial<InsertPromotion>): Promise<Promotion | undefined>;
  deletePromotion(id: string): Promise<void>;
  deletePromotionBySourceId(sourceScenarioId: string): Promise<number>;
  syncPromotionsFromImport(promotions: InsertPromotion[]): Promise<{ created: number; updated: number; total: number }>;

  // Promotion results
  getPromotionResults(filters?: { promotionId?: string; counterId?: string; date?: string }): Promise<PromotionResult[]>;
  createPromotionResult(result: InsertPromotionResult): Promise<PromotionResult>;
  upsertPromotionResult(result: InsertPromotionResult): Promise<PromotionResult>;
  deletePromotionResult(promotionId: string, counterId: string, date: string): Promise<void>;

  // Promotion deductions (monetary redemptions, e.g. Spend $500 get $50)
  getPromotionDeductions(filters?: { promotionId?: string; counterId?: string; date?: string; startDate?: string; endDate?: string }): Promise<PromotionDeduction[]>;
  upsertPromotionDeduction(data: InsertPromotionDeduction): Promise<PromotionDeduction>;
  deletePromotionDeduction(promotionId: string, counterId: string, date: string): Promise<void>;

  // POS Locations
  getPosLocations(): Promise<PosLocation[]>;
  getPosLocation(id: string): Promise<PosLocation | undefined>;
  createPosLocation(data: InsertPosLocation): Promise<PosLocation>;
  updatePosLocation(id: string, data: Partial<InsertPosLocation>): Promise<PosLocation | undefined>;

  // Users
  getUsers(): Promise<User[]>;
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  createUser(data: InsertUser): Promise<User>;
  updateUser(id: string, data: Partial<InsertUser>): Promise<User | undefined>;
  deleteUser(id: string): Promise<boolean>;

  // User-POS Assignments
  getUserPosAssignments(userId?: string): Promise<UserPosAssignment[]>;
  setUserPosAssignment(userId: string, posId: string, enabled: boolean): Promise<void>;

  // Brand-POS Availability
  getBrandPosAvailability(posId?: string): Promise<BrandPosAvailability[]>;
  setBrandPosAvailability(brandId: string, posId: string, enabled: boolean): Promise<void>;

  // Incentive Schemes
  listIncentiveSchemes(): Promise<IncentiveScheme[]>;
  getIncentiveScheme(id: string): Promise<IncentiveScheme | undefined>;
  getIncentiveSchemesByMonth(month: string): Promise<IncentiveScheme[]>;
  createIncentiveScheme(data: InsertIncentiveScheme): Promise<IncentiveScheme>;
  updateIncentiveScheme(id: string, data: Partial<InsertIncentiveScheme>): Promise<IncentiveScheme | undefined>;
  deleteIncentiveScheme(id: string): Promise<void>;
  getIncentiveProgress(month: string, userId?: string, posId?: string): Promise<Record<string, number>>;
  getIncentiveProgressDaily(month: string, date: string, userId?: string): Promise<Record<string, number>>;
  // Incentive daily entries (BA manual input)
  getIncentiveEntries(schemeId: string, userId: string, month: string): Promise<{ date: string; value: number }[]>;
  getIncentiveEntry(schemeId: string, userId: string, date: string): Promise<number>;
  upsertIncentiveEntry(schemeId: string, userId: string, date: string, value: number, posId?: string): Promise<void>;
  getIncentiveProgressByStore(month: string, schemeId: string): Promise<Record<string, number>>;
  // Aggregates per-store progress for EVERY active scheme in a month.
  // Returns map: schemeId -> Record<counterId, total>. Used by the
  // Incentive Earnings by Store summary table on the management dashboard.
  getIncentiveProgressByStoreBulk(month: string): Promise<Record<string, Record<string, number>>>;

  // POS Daily Figures
  getPosDailyFigures(filters: { counterId?: string; startDate?: string; endDate?: string; date?: string }): Promise<PosDailyFigure[]>;
  upsertPosDailyFigure(counterId: string, date: string, posFigure: number, submittedBy?: string): Promise<PosDailyFigure>;
}

function makePromotion(id: string, data: InsertPromotion): Promotion {
  return {
    id,
    name: data.name,
    brandId: data.brandId ?? null,
    type: data.type,
    description: data.description,
    startDate: data.startDate,
    endDate: data.endDate,
    isActive: data.isActive ?? true,
    shopLocation: data.shopLocation ?? null,
    mechanics: data.mechanics ?? null,
    promoAppliesTo: data.promoAppliesTo ?? null,
    applicableProducts: data.applicableProducts ?? null,
    exclusions: data.exclusions ?? null,
    discountPercentage: data.discountPercentage ?? null,
    discountFixedAmount: data.discountFixedAmount ?? null,
    gwpItem: data.gwpItem ?? null,
    gwpValue: data.gwpValue ?? null,
    gwpQty: data.gwpQty ?? null,
    pwpItem: data.pwpItem ?? null,
    pwpPrice: data.pwpPrice ?? null,
    pwpDiscountPercentage: data.pwpDiscountPercentage ?? null,
    bundlePromoPrice: data.bundlePromoPrice ?? null,
    multiBuyBuyQty: data.multiBuyBuyQty ?? null,
    multiBuyGetQty: data.multiBuyGetQty ?? null,
    multiBuyGetType: data.multiBuyGetType ?? null,
    multiBuyFixedPrice: data.multiBuyFixedPrice ?? null,
    spendGetSpendAmount: data.spendGetSpendAmount ?? null,
    spendGetDiscountAmount: data.spendGetDiscountAmount ?? null,
    conditionMinimumSpend: data.conditionMinimumSpend ?? null,
    conditionMinimumQty: data.conditionMinimumQty ?? null,
    conditionRequiredItems: data.conditionRequiredItems ?? null,
    conditionOther: data.conditionOther ?? null,
    referenceOriginalPrice: data.referenceOriginalPrice ?? null,
    referencePromoPrice: data.referencePromoPrice ?? null,
    remarks: data.remarks ?? null,
    enteredBy: data.enteredBy ?? null,
    dateEntered: data.dateEntered ?? null,
    sourceListId: data.sourceListId ?? null,
    lastSyncedAt: data.lastSyncedAt ?? null,
    sourceApp: data.sourceApp ?? null,
    sourceScenarioId: data.sourceScenarioId ?? null,
    promotionLayer: data.promotionLayer ?? null,
    trackable: data.trackable ?? false,
    descriptionZh: data.descriptionZh ?? null,
    mechanicsZh: data.mechanicsZh ?? null,
    simulatorPromoNumber: (data as any).simulatorPromoNumber ?? null,
    spendGetTiers: (data as any).spendGetTiers ?? null,
  };
}

// ─── PostgreSQL Storage ─────────────────────────────────────────
export class PgStorage implements IStorage {
  private pool: pg.Pool;
  getPool() { return this.pool; }

  constructor(databaseUrl: string) {
    this.pool = new pg.Pool({
      connectionString: databaseUrl,
      ssl: databaseUrl.includes("localhost") ? false : { rejectUnauthorized: false },
    });
  }

  private async q(text: string, params?: any[]): Promise<pg.QueryResult> {
    return this.pool.query(text, params);
  }

  async query(text: string, params?: any[]): Promise<pg.QueryResult> {
    return this.pool.query(text, params);
  }

  async init(): Promise<void> {
    // Session table for connect-pg-simple (must exist before session store initializes)
    await this.q(`
      CREATE TABLE IF NOT EXISTS "session" (
        "sid" VARCHAR NOT NULL COLLATE "default",
        "sess" JSON NOT NULL,
        "expire" TIMESTAMP(6) NOT NULL,
        CONSTRAINT "session_pkey" PRIMARY KEY ("sid")
      );
      CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire");
    `);
    console.log("[pg] Session table ensured");

    await this.q(`
      CREATE TABLE IF NOT EXISTS counters (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        name TEXT NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT true
      );
      CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        name TEXT NOT NULL UNIQUE,
        sort_order INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS brands (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT true,
        initials TEXT NOT NULL DEFAULT ''
      );
      ALTER TABLE brands ADD COLUMN IF NOT EXISTS initials TEXT NOT NULL DEFAULT '';
      CREATE TABLE IF NOT EXISTS counter_brands (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        counter_id TEXT NOT NULL,
        brand_id TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sales_entries (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        counter_id TEXT NOT NULL,
        brand_id TEXT NOT NULL,
        date TEXT NOT NULL,
        orders INTEGER NOT NULL DEFAULT 0,
        units INTEGER NOT NULL DEFAULT 0,
        amount REAL NOT NULL DEFAULT 0,
        gwp_count INTEGER NOT NULL DEFAULT 0
      );
      ALTER TABLE sales_entries ADD COLUMN IF NOT EXISTS orders INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE sales_entries ADD COLUMN IF NOT EXISTS submitted_by TEXT;
      CREATE TABLE IF NOT EXISTS promotions (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        name TEXT NOT NULL,
        brand_id TEXT,
        type TEXT NOT NULL,
        description TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT true,
        shop_location TEXT,
        mechanics TEXT,
        promo_applies_to TEXT,
        applicable_products TEXT,
        exclusions TEXT,
        discount_percentage REAL,
        discount_fixed_amount REAL,
        gwp_item TEXT,
        gwp_value REAL,
        gwp_qty INTEGER,
        pwp_item TEXT,
        pwp_price REAL,
        pwp_discount_percentage REAL,
        bundle_promo_price REAL,
        multi_buy_buy_qty INTEGER,
        multi_buy_get_qty INTEGER,
        multi_buy_get_type TEXT,
        multi_buy_fixed_price REAL,
        spend_get_spend_amount REAL,
        spend_get_discount_amount REAL,
        condition_minimum_spend REAL,
        condition_minimum_qty INTEGER,
        condition_required_items TEXT,
        condition_other TEXT,
        reference_original_price REAL,
        reference_promo_price REAL,
        remarks TEXT,
        entered_by TEXT,
        date_entered TEXT,
        source_list_id TEXT,
        last_synced_at TEXT,
        source_app TEXT,
        source_scenario_id TEXT,
        promotion_layer TEXT,
        trackable BOOLEAN NOT NULL DEFAULT false
      );
      CREATE TABLE IF NOT EXISTS promotion_results (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        promotion_id TEXT NOT NULL,
        counter_id TEXT NOT NULL,
        date TEXT NOT NULL,
        gwp_given INTEGER NOT NULL DEFAULT 0,
        notes TEXT
      );
      CREATE TABLE IF NOT EXISTS promotion_deductions (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        promotion_id TEXT NOT NULL,
        counter_id TEXT NOT NULL,
        date TEXT NOT NULL,
        redemption_count INTEGER NOT NULL DEFAULT 0,
        reward_per_redemption REAL NOT NULL DEFAULT 0,
        total_deduction REAL NOT NULL DEFAULT 0,
        notes TEXT,
        submitted_by TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS promotion_deductions_unique
        ON promotion_deductions (promotion_id, counter_id, date);
    `);
    // Migration: add new columns if table already existed
    await this.q(`ALTER TABLE promotions ADD COLUMN IF NOT EXISTS source_app TEXT`);
    await this.q(`ALTER TABLE promotions ADD COLUMN IF NOT EXISTS source_scenario_id TEXT`);
    await this.q(`ALTER TABLE promotions ADD COLUMN IF NOT EXISTS promotion_layer TEXT`);
    await this.q(`ALTER TABLE promotions ADD COLUMN IF NOT EXISTS trackable BOOLEAN NOT NULL DEFAULT false`);
    await this.q(`ALTER TABLE promotions ADD COLUMN IF NOT EXISTS description_zh TEXT`);
    await this.q(`ALTER TABLE promotions ADD COLUMN IF NOT EXISTS mechanics_zh TEXT`);
    // Sequential promo number for BA comms (e.g. "#347")
    await this.q(`ALTER TABLE promotions ADD COLUMN IF NOT EXISTS promo_number SERIAL`);
    // Simulator's own #N (so tracker can display the matching number)
    await this.q(`ALTER TABLE promotions ADD COLUMN IF NOT EXISTS simulator_promo_number INTEGER`);
    // Multi-tier Spend & Get support — see schema.ts for shape.
    await this.q(`ALTER TABLE promotions ADD COLUMN IF NOT EXISTS spend_get_tiers TEXT`);
    await this.q(`ALTER TABLE promotion_deductions ADD COLUMN IF NOT EXISTS tier_breakdown TEXT`);

    // One-time backfill: a previous simulator version stored brand NAMES in
    // the brand_id column. Resolve them to the real UUID so the BA filter
    // works. Idempotent — only touches rows where brand_id is non-null and
    // not a UUID, and where the name has a matching brand row.
    try {
      await this.q(`
        UPDATE promotions p
        SET brand_id = b.id
        FROM brands b
        WHERE p.brand_id IS NOT NULL
          AND p.brand_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND lower(regexp_replace(b.name, '[^a-zA-Z0-9]', '', 'g')) =
              lower(regexp_replace(p.brand_id, '[^a-zA-Z0-9]', '', 'g'))
      `);
      // Strip any remaining non-UUID brand_ids that didn't resolve so they
      // don't keep failing the filter silently.
      await this.q(`
        UPDATE promotions
        SET brand_id = NULL
        WHERE brand_id IS NOT NULL
          AND brand_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      `);
    } catch (err) {
      console.warn("[migration] brand_id backfill skipped:", (err as any)?.message);
    }

    // NEW tables for auth + POS restructure
    await this.q(`
      CREATE TABLE IF NOT EXISTS pos_locations (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        sales_channel TEXT NOT NULL,
        store_code TEXT NOT NULL,
        site_code TEXT NOT NULL DEFAULT '',
        store_name TEXT NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT true,
        UNIQUE(sales_channel, store_code)
      );
      ALTER TABLE pos_locations ADD COLUMN IF NOT EXISTS site_code TEXT NOT NULL DEFAULT '';
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        username TEXT NOT NULL UNIQUE,
        pin TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'ba',
        is_active BOOLEAN NOT NULL DEFAULT true
      );
      ALTER TABLE users ADD COLUMN IF NOT EXISTS can_view_history BOOLEAN NOT NULL DEFAULT false;
      CREATE TABLE IF NOT EXISTS user_pos_assignments (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        user_id TEXT NOT NULL REFERENCES users(id),
        pos_id TEXT NOT NULL REFERENCES pos_locations(id),
        UNIQUE(user_id, pos_id)
      );
      CREATE TABLE IF NOT EXISTS brand_pos_availability (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        brand_id TEXT NOT NULL REFERENCES brands(id),
        pos_id TEXT NOT NULL REFERENCES pos_locations(id),
        UNIQUE(brand_id, pos_id)
      );
      CREATE TABLE IF NOT EXISTS incentive_schemes (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        name TEXT NOT NULL,
        month TEXT NOT NULL,
        category TEXT NOT NULL,
        target_id TEXT,
        target_name TEXT,
        metric TEXT NOT NULL,
        threshold REAL NOT NULL,
        reward_basis TEXT NOT NULL DEFAULT 'fixed',
        reward_amount REAL NOT NULL,
        reward_per_amount_unit REAL,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_by TEXT,
        pos_ids TEXT,
        notes TEXT
      );
      ALTER TABLE incentive_schemes ADD COLUMN IF NOT EXISTS pos_ids TEXT;
      ALTER TABLE incentive_schemes ADD COLUMN IF NOT EXISTS reward_tiers TEXT;
      ALTER TABLE incentive_schemes ADD COLUMN IF NOT EXISTS tier_mode TEXT;
      ALTER TABLE incentive_schemes ADD COLUMN IF NOT EXISTS store_thresholds TEXT;
      ALTER TABLE incentive_schemes ADD COLUMN IF NOT EXISTS incentive_offset REAL;
      ALTER TABLE incentive_schemes ADD COLUMN IF NOT EXISTS combo_bonus TEXT;
      ALTER TABLE incentive_schemes ADD COLUMN IF NOT EXISTS target_products TEXT;
      CREATE TABLE IF NOT EXISTS incentive_entries (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        scheme_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        pos_id TEXT,
        date TEXT NOT NULL,
        value REAL NOT NULL DEFAULT 0,
        UNIQUE(scheme_id, user_id, date)
      );

      CREATE TABLE IF NOT EXISTS pos_daily_figures (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        counter_id TEXT NOT NULL,
        date TEXT NOT NULL,
        pos_figure REAL NOT NULL DEFAULT 0,
        submitted_by TEXT,
        UNIQUE(counter_id, date)
      );
    `);
    console.log("[pg] Tables ensured");

    // Ensure unique index on sales_entries for bulk upserts
    try {
      // Remove duplicates first (keep the latest inserted row for each counter+brand+date)
      await this.q(`
        DELETE FROM sales_entries a USING sales_entries b
        WHERE a.counter_id = b.counter_id AND a.brand_id = b.brand_id AND a.date = b.date
          AND a.id < b.id
      `);
      await this.q(`CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_entries_upsert ON sales_entries (counter_id, brand_id, date)`);
      console.log("[pg] Unique index on sales_entries ensured");
    } catch (err) {
      console.error("[pg] Failed to create unique index on sales_entries:", err);
    }

    // Seed default categories if empty
    const { rows: existingCats } = await this.q("SELECT id FROM categories LIMIT 1");
    if (existingCats.length === 0) {
      console.log("[pg] Seeding default categories...");
      const defaultCats = [
        "Skincare", "Haircare", "Babycare", "Makeup", "Fragrance",
        "Personal Care", "Health Supplements", "Small Electronic Devices",
        "Snacks", "Beauty Accessories", "Body Care", "Others",
      ];
      for (let i = 0; i < defaultCats.length; i++) {
        await this.q(
          "INSERT INTO categories (id, name, sort_order) VALUES ($1, $2, $3) ON CONFLICT (name) DO NOTHING",
          [randomUUID(), defaultCats[i], i + 1]
        );
      }
    }

    // ── 1. Always ensure all standard brands exist (idempotent, runs first) ──
    const allBrands: { name: string; category: string }[] = [
      { name: "Embryolisse", category: "Skincare" },
      { name: "PHYTO", category: "Haircare" },
      { name: "Novexpert", category: "Skincare" },
      { name: "TALIKA", category: "Skincare" },
      { name: "SAMPAR", category: "Skincare" },
      { name: "Klorane", category: "Haircare" },
      { name: "LADOR", category: "Haircare" },
      { name: "PESTLO", category: "Skincare" },
      { name: "Neutraderm", category: "Skincare" },
      { name: "GESKE", category: "Others" },
      { name: "ASDceuticals", category: "Skincare" },
      { name: "elvis+elvin", category: "Skincare" },
      { name: "Adopt", category: "Body Care" },
      { name: "XPOSOME", category: "Skincare" },
      { name: "Addmino18", category: "Haircare" },
      { name: "Colorgram", category: "Makeup" },
      { name: "Wakemake", category: "Makeup" },
      { name: "Pyunkang Yul", category: "Skincare" },
    ];
    const { rows: existingBrands } = await this.q("SELECT name FROM brands");
    const existingNames = new Set(existingBrands.map((r: any) => r.name.toLowerCase()));
    let brandsAdded = 0;
    for (const b of allBrands) {
      if (!existingNames.has(b.name.toLowerCase())) {
        await this.q("INSERT INTO brands (id, name, category, is_active) VALUES ($1,$2,$3,$4)", [randomUUID(), b.name, b.category, true]);
        brandsAdded++;
      }
    }
    if (brandsAdded > 0) console.log(`[pg] Added ${brandsAdded} missing brands`);
    await this.fillEmptyBrandInitials();

    // ── 2. Seed default users if users table is empty ──
    const { rows: existingUsers } = await this.q("SELECT id FROM users LIMIT 1");
    if (existingUsers.length === 0) {
      console.log("[pg] Seeding default users...");
      const adminId = randomUUID();
      const adminPin = bcrypt.hashSync("1234", 10);
      await this.q(
        "INSERT INTO users (id, username, pin, name, role, is_active) VALUES ($1,$2,$3,$4,$5,$6)",
        [adminId, "admin", adminPin, "Admin", "management", true]
      );
      const baId = randomUUID();
      const baPin = bcrypt.hashSync("1111", 10);
      await this.q(
        "INSERT INTO users (id, username, pin, name, role, is_active) VALUES ($1,$2,$3,$4,$5,$6)",
        [baId, "ba1", baPin, "BA Demo", "ba", true]
      );
      console.log("[pg] Seeded 2 default users (admin, ba1)");
    }

    // ── 3. Seed default POS locations if empty (independent of users) ──
    const { rows: existingPos } = await this.q("SELECT id FROM pos_locations LIMIT 1");
    if (existingPos.length === 0) {
      console.log("[pg] Seeding default POS locations...");
      const posData = [
        { channel: "FACESSS", code: "AD", name: "FACESSS Admiralty" },
        { channel: "LOGON", code: "CWB", name: "LOG-ON Causeway Bay" },
        { channel: "LOGON", code: "TS", name: "LOG-ON TST Harbour City" },
        { channel: "LOGON", code: "MK", name: "LOG-ON Mong Kok" },
        { channel: "LOGON", code: "KT", name: "LOG-ON Kowloon Tong" },
        { channel: "LOGON", code: "ST", name: "LOG-ON Sha Tin" },
        { channel: "SOGO", code: "KT", name: "SOGO Kai Tak" },
      ];
      const posIds: string[] = [];
      for (const p of posData) {
        const pid = randomUUID();
        posIds.push(pid);
        await this.q(
          "INSERT INTO pos_locations (id, sales_channel, store_code, store_name, is_active) VALUES ($1,$2,$3,$4,$5)",
          [pid, p.channel, p.code, p.name, true]
        );
      }
      console.log(`[pg] Seeded ${posIds.length} POS locations`);

      // Assign BA users to LOGON/TS if a BA exists
      const { rows: baUsers } = await this.q("SELECT id FROM users WHERE role='ba' LIMIT 1");
      const tsPos = posIds[2]; // LOGON/TS
      if (baUsers.length > 0 && tsPos) {
        await this.q(
          "INSERT INTO user_pos_assignments (id, user_id, pos_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
          [randomUUID(), baUsers[0].id, tsPos]
        );
      }
    }

    // ── 4. Ensure brand-POS availability (all brands × all POS) ──
    const { rows: bpaCheck } = await this.q("SELECT id FROM brand_pos_availability LIMIT 1");
    if (bpaCheck.length === 0) {
      const { rows: allBrandRows } = await this.q("SELECT id FROM brands");
      const { rows: allPosRows } = await this.q("SELECT id FROM pos_locations");
      if (allBrandRows.length > 0 && allPosRows.length > 0) {
        console.log(`[pg] Seeding brand-POS availability (${allBrandRows.length} brands × ${allPosRows.length} POS)...`);
        for (const brand of allBrandRows) {
          for (const pos of allPosRows) {
            await this.q(
              "INSERT INTO brand_pos_availability (id, brand_id, pos_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
              [randomUUID(), brand.id, pos.id]
            );
          }
        }
        console.log("[pg] Brand-POS availability seeded");
      }
    }

    const { bindCommissionQuery, ensureCommissionSchema } = await import("./commissionRepo");
    bindCommissionQuery((text, params) => this.q(text, params));
    await ensureCommissionSchema();
  }

  // ── Row mappers ──
  private mapCounter(r: any): Counter {
    return { id: r.id, name: r.name, isActive: r.is_active };
  }
  private mapBrand(r: any): Brand {
    return { id: r.id, name: r.name, category: r.category, isActive: r.is_active, initials: r.initials ?? "" };
  }

  private async fillEmptyBrandInitials(): Promise<void> {
    const { rows } = await this.q("SELECT id, name, initials FROM brands");
    if (rows.some((row: any) => String(row.initials || "").trim())) return;
    let filled = 0;
    for (const row of rows) {
      const code = seededBrandInitials(row.name);
      if (!code) continue;
      await this.q("UPDATE brands SET initials=$1 WHERE id=$2 AND initials=''", [code, row.id]);
      filled++;
    }
    if (filled > 0) console.log(`[pg] Filled initials for ${filled} brands`);
  }

  private async assertInitialsFree(initials: string, exceptId?: string): Promise<void> {
    if (!initials) return;
    const { rows } = await this.q("SELECT id, name, initials FROM brands");
    for (const row of rows) {
      if (row.id === exceptId) continue;
      const clash = conflictingInitial(row.initials || "", initials);
      if (clash) throw new Error(`${clash} is already used by ${row.name}.`);
    }
  }
  private mapCounterBrand(r: any): CounterBrand {
    return { id: r.id, counterId: r.counter_id, brandId: r.brand_id };
  }
  private mapSalesEntry(r: any): SalesEntry {
    return { id: r.id, counterId: r.counter_id, brandId: r.brand_id, date: r.date, orders: Number(r.orders ?? 0), units: Number(r.units), amount: Number(r.amount), gwpCount: Number(r.gwp_count), submittedBy: r.submitted_by ?? null };
  }
  private mapPromotion(r: any): Promotion {
    return {
      id: r.id, name: r.name, brandId: r.brand_id, type: r.type, description: r.description,
      startDate: r.start_date, endDate: r.end_date, isActive: r.is_active,
      shopLocation: r.shop_location, mechanics: r.mechanics, promoAppliesTo: r.promo_applies_to,
      applicableProducts: r.applicable_products, exclusions: r.exclusions,
      discountPercentage: r.discount_percentage != null ? Number(r.discount_percentage) : null,
      discountFixedAmount: r.discount_fixed_amount != null ? Number(r.discount_fixed_amount) : null,
      gwpItem: r.gwp_item, gwpValue: r.gwp_value != null ? Number(r.gwp_value) : null,
      gwpQty: r.gwp_qty != null ? Number(r.gwp_qty) : null,
      pwpItem: r.pwp_item, pwpPrice: r.pwp_price != null ? Number(r.pwp_price) : null,
      pwpDiscountPercentage: r.pwp_discount_percentage != null ? Number(r.pwp_discount_percentage) : null,
      bundlePromoPrice: r.bundle_promo_price != null ? Number(r.bundle_promo_price) : null,
      multiBuyBuyQty: r.multi_buy_buy_qty != null ? Number(r.multi_buy_buy_qty) : null,
      multiBuyGetQty: r.multi_buy_get_qty != null ? Number(r.multi_buy_get_qty) : null,
      multiBuyGetType: r.multi_buy_get_type, multiBuyFixedPrice: r.multi_buy_fixed_price != null ? Number(r.multi_buy_fixed_price) : null,
      spendGetSpendAmount: r.spend_get_spend_amount != null ? Number(r.spend_get_spend_amount) : null,
      spendGetDiscountAmount: r.spend_get_discount_amount != null ? Number(r.spend_get_discount_amount) : null,
      conditionMinimumSpend: r.condition_minimum_spend != null ? Number(r.condition_minimum_spend) : null,
      conditionMinimumQty: r.condition_minimum_qty != null ? Number(r.condition_minimum_qty) : null,
      conditionRequiredItems: r.condition_required_items, conditionOther: r.condition_other,
      referenceOriginalPrice: r.reference_original_price != null ? Number(r.reference_original_price) : null,
      referencePromoPrice: r.reference_promo_price != null ? Number(r.reference_promo_price) : null,
      remarks: r.remarks, enteredBy: r.entered_by, dateEntered: r.date_entered,
      sourceListId: r.source_list_id, lastSyncedAt: r.last_synced_at,
      sourceApp: r.source_app, sourceScenarioId: r.source_scenario_id,
      promotionLayer: r.promotion_layer, trackable: r.trackable ?? false,
      descriptionZh: r.description_zh, mechanicsZh: r.mechanics_zh,
      promoNumber: r.promo_number != null ? Number(r.promo_number) : null,
      simulatorPromoNumber: r.simulator_promo_number != null ? Number(r.simulator_promo_number) : null,
      spendGetTiers: r.spend_get_tiers ?? null,
    } as Promotion;
  }
  private mapPromotionResult(r: any): PromotionResult {
    return { id: r.id, promotionId: r.promotion_id, counterId: r.counter_id, date: r.date, gwpGiven: Number(r.gwp_given), notes: r.notes };
  }
  private mapPosLocation(r: any): PosLocation {
    return { id: r.id, salesChannel: r.sales_channel, storeCode: r.store_code, siteCode: r.site_code ?? "", storeName: r.store_name, isActive: r.is_active };
  }
  private mapUser(r: any): User {
    return { id: r.id, username: r.username, pin: r.pin, name: r.name, role: r.role, isActive: r.is_active, canViewHistory: r.can_view_history ?? false };
  }
  private mapUserPosAssignment(r: any): UserPosAssignment {
    return { id: r.id, userId: r.user_id, posId: r.pos_id };
  }
  private mapBrandPosAvailability(r: any): BrandPosAvailability {
    return { id: r.id, brandId: r.brand_id, posId: r.pos_id, isPriority: r.is_priority ?? false };
  }

  // ── Counters ──
  async getCounters(): Promise<Counter[]> {
    const { rows } = await this.q("SELECT * FROM counters ORDER BY name");
    return rows.map((r: any) => this.mapCounter(r));
  }
  async getCounter(id: string): Promise<Counter | undefined> {
    const { rows } = await this.q("SELECT * FROM counters WHERE id=$1", [id]);
    return rows[0] ? this.mapCounter(rows[0]) : undefined;
  }
  async createCounter(data: InsertCounter): Promise<Counter> {
    const id = randomUUID();
    await this.q("INSERT INTO counters (id, name, is_active) VALUES ($1,$2,$3)", [id, data.name, data.isActive ?? true]);
    return { id, name: data.name, isActive: data.isActive ?? true };
  }
  async updateCounter(id: string, data: Partial<InsertCounter>): Promise<Counter | undefined> {
    const sets: string[] = []; const vals: any[] = []; let i = 1;
    if (data.name !== undefined) { sets.push(`name=$${i++}`); vals.push(data.name); }
    if (data.isActive !== undefined) { sets.push(`is_active=$${i++}`); vals.push(data.isActive); }
    if (sets.length === 0) return this.getCounter(id);
    vals.push(id);
    const { rows } = await this.q(`UPDATE counters SET ${sets.join(",")} WHERE id=$${i} RETURNING *`, vals);
    return rows[0] ? this.mapCounter(rows[0]) : undefined;
  }

  // ── Categories ──
  private mapCategory(r: any): Category {
    return { id: r.id, name: r.name, sortOrder: r.sort_order ?? 0 };
  }
  async getCategories(): Promise<Category[]> {
    const { rows } = await this.q("SELECT * FROM categories ORDER BY sort_order, name");
    return rows.map((r: any) => this.mapCategory(r));
  }
  async createCategory(data: InsertCategory): Promise<Category> {
    const id = randomUUID();
    const { rows } = await this.q(
      "INSERT INTO categories (id, name, sort_order) VALUES ($1, $2, $3) RETURNING *",
      [id, data.name, data.sortOrder ?? 0]
    );
    return this.mapCategory(rows[0]);
  }
  async updateCategory(id: string, data: Partial<InsertCategory>): Promise<Category | undefined> {
    const sets: string[] = []; const vals: any[] = []; let i = 1;
    if (data.name !== undefined) { sets.push(`name=$${i++}`); vals.push(data.name); }
    if (data.sortOrder !== undefined) { sets.push(`sort_order=$${i++}`); vals.push(data.sortOrder); }
    if (sets.length === 0) return undefined;
    vals.push(id);
    const { rows } = await this.q(`UPDATE categories SET ${sets.join(",")} WHERE id=$${i} RETURNING *`, vals);
    return rows[0] ? this.mapCategory(rows[0]) : undefined;
  }
  async deleteCategory(id: string): Promise<void> {
    await this.q("DELETE FROM categories WHERE id=$1", [id]);
  }

  // ── Brands ──
  async getBrands(): Promise<Brand[]> {
    const { rows } = await this.q("SELECT * FROM brands ORDER BY name");
    return rows.map((r: any) => this.mapBrand(r));
  }
  async getBrand(id: string): Promise<Brand | undefined> {
    const { rows } = await this.q("SELECT * FROM brands WHERE id=$1", [id]);
    return rows[0] ? this.mapBrand(rows[0]) : undefined;
  }
  async createBrand(data: InsertBrand): Promise<Brand> {
    const id = randomUUID();
    const initials = packBrandInitials(String(data.initials ?? "").split(",")) || seededBrandInitials(data.name);
    await this.assertInitialsFree(initials);
    await this.q("INSERT INTO brands (id, name, category, is_active, initials) VALUES ($1,$2,$3,$4,$5)", [id, data.name, data.category, data.isActive ?? true, initials]);
    return { id, name: data.name, category: data.category, isActive: data.isActive ?? true, initials };
  }
  async updateBrand(id: string, data: Partial<InsertBrand>): Promise<Brand | undefined> {
    const sets: string[] = []; const vals: any[] = []; let i = 1;
    if (data.name !== undefined) { sets.push(`name=$${i++}`); vals.push(data.name); }
    if (data.category !== undefined) { sets.push(`category=$${i++}`); vals.push(data.category); }
    if (data.isActive !== undefined) { sets.push(`is_active=$${i++}`); vals.push(data.isActive); }
    if (data.initials !== undefined) {
      const initials = packBrandInitials(String(data.initials).split(","));
      await this.assertInitialsFree(initials, id);
      sets.push(`initials=$${i++}`);
      vals.push(initials);
    }
    if (sets.length === 0) return this.getBrand(id);
    vals.push(id);
    const { rows } = await this.q(`UPDATE brands SET ${sets.join(",")} WHERE id=$${i} RETURNING *`, vals);
    return rows[0] ? this.mapBrand(rows[0]) : undefined;
  }

  // ── Counter-Brand assignments ──
  async getCounterBrands(): Promise<CounterBrand[]> {
    const { rows } = await this.q("SELECT * FROM counter_brands");
    return rows.map((r: any) => this.mapCounterBrand(r));
  }
  async getCounterBrandsByCounter(counterId: string): Promise<CounterBrand[]> {
    const { rows } = await this.q("SELECT * FROM counter_brands WHERE counter_id=$1", [counterId]);
    return rows.map((r: any) => this.mapCounterBrand(r));
  }
  async setCounterBrand(counterId: string, brandId: string, enabled: boolean): Promise<void> {
    if (enabled) {
      const { rows } = await this.q("SELECT id FROM counter_brands WHERE counter_id=$1 AND brand_id=$2", [counterId, brandId]);
      if (rows.length === 0) {
        await this.q("INSERT INTO counter_brands (id, counter_id, brand_id) VALUES ($1,$2,$3)", [randomUUID(), counterId, brandId]);
      }
    } else {
      await this.q("DELETE FROM counter_brands WHERE counter_id=$1 AND brand_id=$2", [counterId, brandId]);
    }
  }

  // ── Sales entries ──
  async getSalesEntries(filters?: { counterId?: string; brandId?: string; startDate?: string; endDate?: string; date?: string }): Promise<SalesEntry[]> {
    let where = "WHERE 1=1"; const vals: any[] = []; let i = 1;
    if (filters?.counterId) { where += ` AND counter_id=$${i++}`; vals.push(filters.counterId); }
    if (filters?.brandId) { where += ` AND brand_id=$${i++}`; vals.push(filters.brandId); }
    if (filters?.date) { where += ` AND date=$${i++}`; vals.push(filters.date); }
    if (filters?.startDate) { where += ` AND date>=$${i++}`; vals.push(filters.startDate); }
    if (filters?.endDate) { where += ` AND date<=$${i++}`; vals.push(filters.endDate); }
    const { rows } = await this.q(`SELECT * FROM sales_entries ${where} ORDER BY date DESC`, vals);
    return rows.map((r: any) => this.mapSalesEntry(r));
  }
  async createSalesEntry(data: InsertSalesEntry): Promise<SalesEntry> {
    const id = randomUUID();
    await this.q(
      "INSERT INTO sales_entries (id, counter_id, brand_id, date, orders, units, amount, gwp_count, submitted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [id, data.counterId, data.brandId, data.date, data.orders ?? 0, data.units ?? 0, data.amount ?? 0, data.gwpCount ?? 0, data.submittedBy ?? null],
    );
    return { id, counterId: data.counterId, brandId: data.brandId, date: data.date, orders: data.orders ?? 0, units: data.units ?? 0, amount: data.amount ?? 0, gwpCount: data.gwpCount ?? 0, submittedBy: data.submittedBy ?? null };
  }
  async upsertSalesEntry(data: InsertSalesEntry): Promise<SalesEntry> {
    const { rows } = await this.q("SELECT id, submitted_by FROM sales_entries WHERE counter_id=$1 AND brand_id=$2 AND date=$3", [data.counterId, data.brandId, data.date]);
    if (rows.length > 0) {
      const existingId = rows[0].id;
      // Preserve submittedBy if not explicitly set in the update
      const submitter = data.submittedBy !== undefined ? data.submittedBy : rows[0].submitted_by;
      await this.q("UPDATE sales_entries SET orders=$1, units=$2, amount=$3, gwp_count=$4, submitted_by=$5 WHERE id=$6", [data.orders ?? 0, data.units ?? 0, data.amount ?? 0, data.gwpCount ?? 0, submitter, existingId]);
      return { id: existingId, counterId: data.counterId, brandId: data.brandId, date: data.date, orders: data.orders ?? 0, units: data.units ?? 0, amount: data.amount ?? 0, gwpCount: data.gwpCount ?? 0, submittedBy: submitter };
    }
    return this.createSalesEntry(data);
  }
  async bulkUpsertSalesEntries(entries: InsertSalesEntry[]): Promise<number> {
    if (entries.length === 0) return 0;
    // Use multi-row INSERT ... ON CONFLICT in chunks via pool.query()
    const CHUNK = 200;
    let imported = 0;
    for (let i = 0; i < entries.length; i += CHUNK) {
      const chunk = entries.slice(i, i + CHUNK);
      const values: any[] = [];
      const placeholders = chunk.map((e, idx) => {
        const off = idx * 7;
        values.push(e.counterId, e.brandId, e.date, e.orders ?? 0, e.units ?? 0, e.amount ?? 0, e.gwpCount ?? 0);
        return `(gen_random_uuid(), $${off+1}, $${off+2}, $${off+3}, $${off+4}, $${off+5}, $${off+6}, $${off+7})`;
      });
      await this.q(
        `INSERT INTO sales_entries (id, counter_id, brand_id, date, orders, units, amount, gwp_count)
         VALUES ${placeholders.join(', ')}
         ON CONFLICT (counter_id, brand_id, date) DO UPDATE SET
           orders = EXCLUDED.orders,
           units = EXCLUDED.units,
           amount = EXCLUDED.amount,
           gwp_count = EXCLUDED.gwp_count`,
        values
      );
      imported += chunk.length;
    }
    return imported;
  }
  async submitBatchSales(submission: BatchSalesSubmission, submittedBy?: string): Promise<void> {
    // Collect submitted brandIds to identify which existing entries to delete
    const submittedBrandIds = new Set(submission.entries.filter(e => e.orders > 0 || e.units > 0 || e.amount > 0).map(e => e.brandId));

    for (const entry of submission.entries) {
      if (entry.orders > 0 || entry.units > 0 || entry.amount > 0) {
        await this.upsertSalesEntry({
          counterId: submission.counterId,
          brandId: entry.brandId,
          date: submission.date,
          orders: entry.orders,
          units: entry.units,
          amount: entry.amount,
          gwpCount: entry.gwpCount,
          submittedBy: submittedBy ?? null,
        });
      }
    }

    // Delete existing sales entries for this counter+date that are no longer submitted (zeroed out)
    const existingEntries = await this.getSalesEntries({ startDate: submission.date, endDate: submission.date, counterId: submission.counterId });
    for (const existing of existingEntries) {
      if (!submittedBrandIds.has(existing.brandId)) {
        await this.deleteSalesEntry(existing.id);
      }
    }

    if (submission.promotionResults) {
      for (const pr of submission.promotionResults) {
        if (pr.gwpGiven > 0) {
          await this.upsertPromotionResult({
            promotionId: pr.promotionId,
            counterId: submission.counterId,
            date: submission.date,
            gwpGiven: pr.gwpGiven,
            notes: pr.notes ?? null,
          });
        } else {
          // Delete promo result if gwpGiven is 0 (user cleared it)
          await this.deletePromotionResult(pr.promotionId, submission.counterId, submission.date);
        }
      }
    }
    // Monetary redemption deductions (e.g. Spend $500 get $50). Stored
    // separately from promotion_results so reports can subtract them from
    // gross sales without mutating the raw sales_entries table.
    if (submission.promotionDeductions) {
      for (const pd of submission.promotionDeductions) {
        // For tier-aware submissions, redemptionCount is the SUM across
        // tiers (the BA UI computes it). We accept either path: tier
        // breakdown when present, single-row otherwise. Server recomputes
        // totals from the tier breakdown if it's there.
        const tierBreakdownArr = (pd as any).tierBreakdown as { tierId: string; redemptionCount: number; rewardPerRedemption: number }[] | undefined;
        const tierTotalCount = tierBreakdownArr ? tierBreakdownArr.reduce((s, t) => s + (t.redemptionCount ?? 0), 0) : 0;
        const effectiveCount = tierBreakdownArr ? tierTotalCount : (pd.redemptionCount ?? 0);
        if (effectiveCount > 0) {
          await this.upsertPromotionDeduction({
            promotionId: pd.promotionId,
            counterId: submission.counterId,
            date: submission.date,
            redemptionCount: pd.redemptionCount,
            rewardPerRedemption: pd.rewardPerRedemption,
            totalDeduction: +(pd.redemptionCount * pd.rewardPerRedemption).toFixed(2),
            tierBreakdown: tierBreakdownArr ? JSON.stringify(tierBreakdownArr) : null,
            notes: pd.notes ?? null,
            submittedBy: submittedBy ?? null,
          } as any);
        } else {
          // Zeroed out — remove the row so reports don't show a stale deduction
          await this.deletePromotionDeduction(pd.promotionId, submission.counterId, submission.date);
        }
      }
    }
    // POS system figure (optional)
    if (submission.posFigure != null && submission.posFigure > 0) {
      await this.upsertPosDailyFigure(submission.counterId, submission.date, submission.posFigure, submittedBy ?? undefined);
    }
  }
  async deleteSalesEntry(id: string): Promise<void> {
    await this.q("DELETE FROM sales_entries WHERE id=$1", [id]);
  }

  // ── Promotions ──
  async getPromotions(): Promise<Promotion[]> {
    const { rows } = await this.q("SELECT * FROM promotions ORDER BY start_date DESC, name");
    return rows.map((r: any) => this.mapPromotion(r));
  }
  async getPromotion(id: string): Promise<Promotion | undefined> {
    const { rows } = await this.q("SELECT * FROM promotions WHERE id=$1", [id]);
    return rows[0] ? this.mapPromotion(rows[0]) : undefined;
  }
  async getActivePromotions(date: string): Promise<Promotion[]> {
    const { rows } = await this.q("SELECT * FROM promotions WHERE is_active=true AND start_date<=$1 AND end_date>=$1 ORDER BY name", [date]);
    return rows.map((r: any) => this.mapPromotion(r));
  }
  async createPromotion(data: InsertPromotion): Promise<Promotion> {
    const id = randomUUID();
    await this.q(
      `INSERT INTO promotions (id, name, brand_id, type, description, start_date, end_date, is_active,
       shop_location, mechanics, promo_applies_to, applicable_products, exclusions,
       discount_percentage, discount_fixed_amount, gwp_item, gwp_value, gwp_qty,
       pwp_item, pwp_price, pwp_discount_percentage, bundle_promo_price,
       multi_buy_buy_qty, multi_buy_get_qty, multi_buy_get_type, multi_buy_fixed_price,
       spend_get_spend_amount, spend_get_discount_amount,
       condition_minimum_spend, condition_minimum_qty, condition_required_items, condition_other,
       reference_original_price, reference_promo_price, remarks, entered_by, date_entered,
       source_list_id, last_synced_at, source_app, source_scenario_id, promotion_layer, trackable,
       description_zh, mechanics_zh, spend_get_tiers, simulator_promo_number)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38,$39,$40,$41,$42,$43,$44,$45,$46,$47)`,
      [
        id, data.name, data.brandId ?? null, data.type, data.description, data.startDate, data.endDate, data.isActive ?? true,
        data.shopLocation ?? null, data.mechanics ?? null, data.promoAppliesTo ?? null, data.applicableProducts ?? null, data.exclusions ?? null,
        data.discountPercentage ?? null, data.discountFixedAmount ?? null, data.gwpItem ?? null, data.gwpValue ?? null, data.gwpQty ?? null,
        data.pwpItem ?? null, data.pwpPrice ?? null, data.pwpDiscountPercentage ?? null, data.bundlePromoPrice ?? null,
        data.multiBuyBuyQty ?? null, data.multiBuyGetQty ?? null, data.multiBuyGetType ?? null, data.multiBuyFixedPrice ?? null,
        data.spendGetSpendAmount ?? null, data.spendGetDiscountAmount ?? null,
        data.conditionMinimumSpend ?? null, data.conditionMinimumQty ?? null, data.conditionRequiredItems ?? null, data.conditionOther ?? null,
        data.referenceOriginalPrice ?? null, data.referencePromoPrice ?? null, data.remarks ?? null, data.enteredBy ?? null, data.dateEntered ?? null,
        data.sourceListId ?? null, data.lastSyncedAt ?? null,
        data.sourceApp ?? null, data.sourceScenarioId ?? null, data.promotionLayer ?? null, data.trackable ?? false,
        data.descriptionZh ?? null, data.mechanicsZh ?? null,
        (data as any).spendGetTiers ?? null,
        (data as any).simulatorPromoNumber ?? null,
      ],
    );
    return makePromotion(id, data);
  }
  async updatePromotion(id: string, data: Partial<InsertPromotion>): Promise<Promotion | undefined> {
    const fieldMap: Record<string, string> = {
      name: "name", brandId: "brand_id", type: "type", description: "description",
      startDate: "start_date", endDate: "end_date", isActive: "is_active",
      shopLocation: "shop_location", mechanics: "mechanics", promoAppliesTo: "promo_applies_to",
      applicableProducts: "applicable_products", exclusions: "exclusions",
      discountPercentage: "discount_percentage", discountFixedAmount: "discount_fixed_amount",
      gwpItem: "gwp_item", gwpValue: "gwp_value", gwpQty: "gwp_qty",
      pwpItem: "pwp_item", pwpPrice: "pwp_price", pwpDiscountPercentage: "pwp_discount_percentage",
      bundlePromoPrice: "bundle_promo_price",
      multiBuyBuyQty: "multi_buy_buy_qty", multiBuyGetQty: "multi_buy_get_qty",
      multiBuyGetType: "multi_buy_get_type", multiBuyFixedPrice: "multi_buy_fixed_price",
      spendGetSpendAmount: "spend_get_spend_amount", spendGetDiscountAmount: "spend_get_discount_amount",
      conditionMinimumSpend: "condition_minimum_spend", conditionMinimumQty: "condition_minimum_qty",
      conditionRequiredItems: "condition_required_items", conditionOther: "condition_other",
      referenceOriginalPrice: "reference_original_price", referencePromoPrice: "reference_promo_price",
      remarks: "remarks", enteredBy: "entered_by", dateEntered: "date_entered",
      sourceListId: "source_list_id", lastSyncedAt: "last_synced_at",
      sourceApp: "source_app", sourceScenarioId: "source_scenario_id",
      promotionLayer: "promotion_layer", trackable: "trackable",
      descriptionZh: "description_zh", mechanicsZh: "mechanics_zh",
      simulatorPromoNumber: "simulator_promo_number",
      spendGetTiers: "spend_get_tiers",
    };
    const sets: string[] = []; const vals: any[] = []; let i = 1;
    for (const [key, col] of Object.entries(fieldMap)) {
      if ((data as any)[key] !== undefined) {
        sets.push(`${col}=$${i++}`);
        vals.push((data as any)[key]);
      }
    }
    if (sets.length === 0) return this.getPromotion(id);
    vals.push(id);
    const { rows } = await this.q(`UPDATE promotions SET ${sets.join(",")} WHERE id=$${i} RETURNING *`, vals);
    return rows[0] ? this.mapPromotion(rows[0]) : undefined;
  }
  async deletePromotion(id: string): Promise<void> {
    await this.q("DELETE FROM promotions WHERE id=$1", [id]);
  }
  async deletePromotionBySourceId(sourceScenarioId: string): Promise<number> {
    const { rowCount } = await this.q("DELETE FROM promotions WHERE source_scenario_id=$1", [sourceScenarioId]);
    return rowCount ?? 0;
  }
  async syncPromotionsFromImport(incoming: InsertPromotion[]): Promise<{ created: number; updated: number; total: number }> {
    let created = 0; let updated = 0;
    const { rows: existing } = await this.q("SELECT * FROM promotions");
    const existingList = existing.map((r: any) => this.mapPromotion(r));

    for (const data of incoming) {
      const match = existingList.find(p => p.name === data.name && p.startDate === data.startDate && p.endDate === data.endDate);
      if (match) {
        await this.updatePromotion(match.id, data);
        updated++;
      } else {
        await this.createPromotion(data);
        created++;
      }
    }
    return { created, updated, total: incoming.length };
  }

  // ── Promotion results ──
  async getPromotionResults(filters?: { promotionId?: string; counterId?: string; date?: string }): Promise<PromotionResult[]> {
    let where = "WHERE 1=1"; const vals: any[] = []; let i = 1;
    if (filters?.promotionId) { where += ` AND promotion_id=$${i++}`; vals.push(filters.promotionId); }
    if (filters?.counterId) { where += ` AND counter_id=$${i++}`; vals.push(filters.counterId); }
    if (filters?.date) { where += ` AND date=$${i++}`; vals.push(filters.date); }
    const { rows } = await this.q(`SELECT * FROM promotion_results ${where} ORDER BY date DESC`, vals);
    return rows.map((r: any) => this.mapPromotionResult(r));
  }
  async createPromotionResult(data: InsertPromotionResult): Promise<PromotionResult> {
    const id = randomUUID();
    await this.q(
      "INSERT INTO promotion_results (id, promotion_id, counter_id, date, gwp_given, notes) VALUES ($1,$2,$3,$4,$5,$6)",
      [id, data.promotionId, data.counterId, data.date, data.gwpGiven ?? 0, data.notes ?? null],
    );
    return { id, promotionId: data.promotionId, counterId: data.counterId, date: data.date, gwpGiven: data.gwpGiven ?? 0, notes: data.notes ?? null };
  }
  async upsertPromotionResult(data: InsertPromotionResult): Promise<PromotionResult> {
    const { rows } = await this.q("SELECT id FROM promotion_results WHERE promotion_id=$1 AND counter_id=$2 AND date=$3", [data.promotionId, data.counterId, data.date]);
    if (rows.length > 0) {
      const existingId = rows[0].id;
      await this.q("UPDATE promotion_results SET gwp_given=$1, notes=$2 WHERE id=$3", [data.gwpGiven ?? 0, data.notes ?? null, existingId]);
      return { id: existingId, promotionId: data.promotionId, counterId: data.counterId, date: data.date, gwpGiven: data.gwpGiven ?? 0, notes: data.notes ?? null };
    }
    return this.createPromotionResult(data);
  }
  async deletePromotionResult(promotionId: string, counterId: string, date: string): Promise<void> {
    await this.q("DELETE FROM promotion_results WHERE promotion_id=$1 AND counter_id=$2 AND date=$3", [promotionId, counterId, date]);
  }

  // ── Promotion deductions ──
  private mapPromotionDeduction(r: any): PromotionDeduction {
    return {
      id: r.id,
      promotionId: r.promotion_id,
      counterId: r.counter_id,
      date: r.date,
      redemptionCount: Number(r.redemption_count ?? 0),
      rewardPerRedemption: Number(r.reward_per_redemption ?? 0),
      totalDeduction: Number(r.total_deduction ?? 0),
      tierBreakdown: r.tier_breakdown ?? null,
      notes: r.notes ?? null,
      submittedBy: r.submitted_by ?? null,
    } as PromotionDeduction;
  }
  async getPromotionDeductions(filters?: { promotionId?: string; counterId?: string; date?: string; startDate?: string; endDate?: string }): Promise<PromotionDeduction[]> {
    let where = "WHERE 1=1"; const vals: any[] = []; let i = 1;
    if (filters?.promotionId) { where += ` AND promotion_id=$${i++}`; vals.push(filters.promotionId); }
    if (filters?.counterId) { where += ` AND counter_id=$${i++}`; vals.push(filters.counterId); }
    if (filters?.date) { where += ` AND date=$${i++}`; vals.push(filters.date); }
    if (filters?.startDate) { where += ` AND date>=$${i++}`; vals.push(filters.startDate); }
    if (filters?.endDate) { where += ` AND date<=$${i++}`; vals.push(filters.endDate); }
    const { rows } = await this.q(`SELECT * FROM promotion_deductions ${where} ORDER BY date DESC`, vals);
    return rows.map((r: any) => this.mapPromotionDeduction(r));
  }
  async upsertPromotionDeduction(data: InsertPromotionDeduction): Promise<PromotionDeduction> {
    // If a per-tier breakdown is provided, derive the consolidated count +
    // total deduction from it server-side so legacy reports keep working
    // with no changes (POS reconciliation, incentives, monthly summaries).
    let count = Math.max(0, Math.round(data.redemptionCount ?? 0));
    let reward = Math.max(0, data.rewardPerRedemption ?? 0);
    let total = +(count * reward).toFixed(2);
    let tierBreakdownJson: string | null = (data as any).tierBreakdown ?? null;
    if (tierBreakdownJson) {
      try {
        const tiers = JSON.parse(tierBreakdownJson) as { tierId: string; redemptionCount: number; rewardPerRedemption: number; subtotal?: number }[];
        let sumCount = 0;
        let sumTotal = 0;
        for (const t of tiers) {
          const c = Math.max(0, Math.round(t.redemptionCount ?? 0));
          const r = Math.max(0, t.rewardPerRedemption ?? 0);
          sumCount += c;
          sumTotal += +(c * r).toFixed(2);
        }
        count = sumCount;
        total = +sumTotal.toFixed(2);
        // Pick the dominant tier reward as the back-compat reward field
        // (largest contribution). Used only by very old dashboards —
        // tier-aware ones read tierBreakdown directly.
        const dominant = tiers.reduce((a, b) => (a && a.redemptionCount * a.rewardPerRedemption >= b.redemptionCount * b.rewardPerRedemption) ? a : b, tiers[0]);
        reward = dominant ? Math.max(0, dominant.rewardPerRedemption ?? 0) : reward;
      } catch { /* keep computed values from non-tier path */ }
    }
    const { rows } = await this.q("SELECT id FROM promotion_deductions WHERE promotion_id=$1 AND counter_id=$2 AND date=$3", [data.promotionId, data.counterId, data.date]);
    if (rows.length > 0) {
      const existingId = rows[0].id;
      await this.q(
        "UPDATE promotion_deductions SET redemption_count=$1, reward_per_redemption=$2, total_deduction=$3, tier_breakdown=$4, notes=$5, submitted_by=$6 WHERE id=$7",
        [count, reward, total, tierBreakdownJson, data.notes ?? null, data.submittedBy ?? null, existingId],
      );
      return { id: existingId, promotionId: data.promotionId, counterId: data.counterId, date: data.date, redemptionCount: count, rewardPerRedemption: reward, totalDeduction: total, tierBreakdown: tierBreakdownJson, notes: data.notes ?? null, submittedBy: data.submittedBy ?? null } as PromotionDeduction;
    }
    const id = randomUUID();
    await this.q(
      "INSERT INTO promotion_deductions (id, promotion_id, counter_id, date, redemption_count, reward_per_redemption, total_deduction, tier_breakdown, notes, submitted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
      [id, data.promotionId, data.counterId, data.date, count, reward, total, tierBreakdownJson, data.notes ?? null, data.submittedBy ?? null],
    );
    return { id, promotionId: data.promotionId, counterId: data.counterId, date: data.date, redemptionCount: count, rewardPerRedemption: reward, totalDeduction: total, tierBreakdown: tierBreakdownJson, notes: data.notes ?? null, submittedBy: data.submittedBy ?? null } as PromotionDeduction;
  }
  async deletePromotionDeduction(promotionId: string, counterId: string, date: string): Promise<void> {
    await this.q("DELETE FROM promotion_deductions WHERE promotion_id=$1 AND counter_id=$2 AND date=$3", [promotionId, counterId, date]);
  }

  // ── POS Locations ──
  async getPosLocations(): Promise<PosLocation[]> {
    const { rows } = await this.q("SELECT * FROM pos_locations ORDER BY store_name");
    return rows.map((r: any) => this.mapPosLocation(r));
  }
  async getPosLocation(id: string): Promise<PosLocation | undefined> {
    const { rows } = await this.q("SELECT * FROM pos_locations WHERE id=$1", [id]);
    return rows[0] ? this.mapPosLocation(rows[0]) : undefined;
  }
  async createPosLocation(data: InsertPosLocation): Promise<PosLocation> {
    const id = randomUUID();
    await this.q("INSERT INTO pos_locations (id, sales_channel, store_code, site_code, store_name, is_active) VALUES ($1,$2,$3,$4,$5,$6)", [id, data.salesChannel, data.storeCode, data.siteCode ?? "", data.storeName, data.isActive ?? true]);
    return { id, salesChannel: data.salesChannel, storeCode: data.storeCode, siteCode: data.siteCode ?? "", storeName: data.storeName, isActive: data.isActive ?? true };
  }
  async updatePosLocation(id: string, data: Partial<InsertPosLocation>): Promise<PosLocation | undefined> {
    const sets: string[] = []; const vals: any[] = []; let i = 1;
    if (data.salesChannel !== undefined) { sets.push(`sales_channel=$${i++}`); vals.push(data.salesChannel); }
    if (data.storeCode !== undefined) { sets.push(`store_code=$${i++}`); vals.push(data.storeCode); }
    if (data.siteCode !== undefined) { sets.push(`site_code=$${i++}`); vals.push(data.siteCode); }
    if (data.storeName !== undefined) { sets.push(`store_name=$${i++}`); vals.push(data.storeName); }
    if (data.isActive !== undefined) { sets.push(`is_active=$${i++}`); vals.push(data.isActive); }
    if (sets.length === 0) return this.getPosLocation(id);
    vals.push(id);
    const { rows } = await this.q(`UPDATE pos_locations SET ${sets.join(",")} WHERE id=$${i} RETURNING *`, vals);
    return rows[0] ? this.mapPosLocation(rows[0]) : undefined;
  }

  // ── Users ──
  async getUsers(): Promise<User[]> {
    const { rows } = await this.q("SELECT * FROM users ORDER BY name");
    return rows.map((r: any) => this.mapUser(r));
  }
  async getUser(id: string): Promise<User | undefined> {
    const { rows } = await this.q("SELECT * FROM users WHERE id=$1", [id]);
    return rows[0] ? this.mapUser(rows[0]) : undefined;
  }
  async getUserByUsername(username: string): Promise<User | undefined> {
    const { rows } = await this.q("SELECT * FROM users WHERE username=$1", [username]);
    return rows[0] ? this.mapUser(rows[0]) : undefined;
  }
  async createUser(data: InsertUser): Promise<User> {
    const id = randomUUID();
    await this.q("INSERT INTO users (id, username, pin, name, role, is_active) VALUES ($1,$2,$3,$4,$5,$6)", [id, data.username, data.pin, data.name, data.role ?? "ba", data.isActive ?? true]);
    return { id, username: data.username, pin: data.pin, name: data.name, role: data.role ?? "ba", isActive: data.isActive ?? true };
  }
  async updateUser(id: string, data: Partial<InsertUser>): Promise<User | undefined> {
    const sets: string[] = []; const vals: any[] = []; let i = 1;
    if (data.username !== undefined) { sets.push(`username=$${i++}`); vals.push(data.username); }
    if (data.pin !== undefined) { sets.push(`pin=$${i++}`); vals.push(data.pin); }
    if (data.name !== undefined) { sets.push(`name=$${i++}`); vals.push(data.name); }
    if (data.role !== undefined) { sets.push(`role=$${i++}`); vals.push(data.role); }
    if (data.isActive !== undefined) { sets.push(`is_active=$${i++}`); vals.push(data.isActive); }
    if (data.canViewHistory !== undefined) { sets.push(`can_view_history=$${i++}`); vals.push(data.canViewHistory); }
    if (sets.length === 0) return this.getUser(id);
    vals.push(id);
    const { rows } = await this.q(`UPDATE users SET ${sets.join(",")} WHERE id=$${i} RETURNING *`, vals);
    return rows[0] ? this.mapUser(rows[0]) : undefined;
  }
  async deleteUser(id: string): Promise<boolean> {
    const existing = await this.getUser(id);
    if (!existing) return false;
    await this.q("DELETE FROM user_pos_assignments WHERE user_id=$1", [id]);
    await this.q("DELETE FROM users WHERE id=$1", [id]);
    return true;
  }

  // ── User-POS Assignments ──
  async getUserPosAssignments(userId?: string): Promise<UserPosAssignment[]> {
    if (userId) {
      const { rows } = await this.q("SELECT * FROM user_pos_assignments WHERE user_id=$1", [userId]);
      return rows.map((r: any) => this.mapUserPosAssignment(r));
    }
    const { rows } = await this.q("SELECT * FROM user_pos_assignments");
    return rows.map((r: any) => this.mapUserPosAssignment(r));
  }
  async setUserPosAssignment(userId: string, posId: string, enabled: boolean): Promise<void> {
    if (enabled) {
      const { rows } = await this.q("SELECT id FROM user_pos_assignments WHERE user_id=$1 AND pos_id=$2", [userId, posId]);
      if (rows.length === 0) {
        await this.q("INSERT INTO user_pos_assignments (id, user_id, pos_id) VALUES ($1,$2,$3)", [randomUUID(), userId, posId]);
      }
    } else {
      await this.q("DELETE FROM user_pos_assignments WHERE user_id=$1 AND pos_id=$2", [userId, posId]);
    }
  }

  // ── Brand-POS Availability ──
  async getBrandPosAvailability(posId?: string): Promise<BrandPosAvailability[]> {
    if (posId) {
      const { rows } = await this.q("SELECT * FROM brand_pos_availability WHERE pos_id=$1", [posId]);
      return rows.map((r: any) => this.mapBrandPosAvailability(r));
    }
    const { rows } = await this.q("SELECT * FROM brand_pos_availability");
    return rows.map((r: any) => this.mapBrandPosAvailability(r));
  }
  async setBrandPosAvailability(brandId: string, posId: string, enabled: boolean): Promise<void> {
    if (enabled) {
      const { rows } = await this.q("SELECT id FROM brand_pos_availability WHERE brand_id=$1 AND pos_id=$2", [brandId, posId]);
      if (rows.length === 0) {
        await this.q("INSERT INTO brand_pos_availability (id, brand_id, pos_id) VALUES ($1,$2,$3)", [randomUUID(), brandId, posId]);
      }
    } else {
      await this.q("DELETE FROM brand_pos_availability WHERE brand_id=$1 AND pos_id=$2", [brandId, posId]);
    }
  }

  // ── Incentive Schemes ──
  private mapIncentiveScheme(r: any): IncentiveScheme {
    return {
      id: r.id, name: r.name, month: r.month, category: r.category,
      targetId: r.target_id, targetName: r.target_name, metric: r.metric,
      threshold: Number(r.threshold), rewardBasis: r.reward_basis,
      rewardAmount: Number(r.reward_amount),
      rewardPerAmountUnit: r.reward_per_amount_unit != null ? Number(r.reward_per_amount_unit) : null,
      isActive: r.is_active, createdBy: r.created_by, posIds: r.pos_ids, notes: r.notes,
      rewardTiers: r.reward_tiers ?? null,
      tierMode: r.tier_mode ?? null,
      storeThresholds: r.store_thresholds ?? null,
      incentiveOffset: r.incentive_offset != null ? Number(r.incentive_offset) : null,
      comboBonus: r.combo_bonus ?? null,
      targetProducts: r.target_products ?? null,
    };
  }

  async listIncentiveSchemes(): Promise<IncentiveScheme[]> {
    const { rows } = await this.q("SELECT * FROM incentive_schemes ORDER BY month DESC, name");
    return rows.map((r: any) => this.mapIncentiveScheme(r));
  }
  async getIncentiveScheme(id: string): Promise<IncentiveScheme | undefined> {
    const { rows } = await this.q("SELECT * FROM incentive_schemes WHERE id=$1", [id]);
    return rows[0] ? this.mapIncentiveScheme(rows[0]) : undefined;
  }
  async getIncentiveSchemesByMonth(month: string): Promise<IncentiveScheme[]> {
    const { rows } = await this.q("SELECT * FROM incentive_schemes WHERE month=$1 ORDER BY name", [month]);
    return rows.map((r: any) => this.mapIncentiveScheme(r));
  }
  async createIncentiveScheme(data: InsertIncentiveScheme): Promise<IncentiveScheme> {
    const { rows: dupes } = await this.q(
      "SELECT * FROM incentive_schemes WHERE name = $1 AND month = $2",
      [data.name, data.month],
    );
    const existing = dupes.map((r: any) => this.mapIncentiveScheme(r)).find((s: IncentiveScheme) => isSameIncentiveScheme(s, data));
    if (existing) return existing;

    const id = randomUUID();
    await this.q(
      `INSERT INTO incentive_schemes (id, name, month, category, target_id, target_name, metric, threshold, reward_basis, reward_amount, reward_per_amount_unit, is_active, created_by, pos_ids, notes, reward_tiers, tier_mode, store_thresholds, incentive_offset, combo_bonus, target_products)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
      [id, data.name, data.month, data.category, data.targetId ?? null, data.targetName ?? null,
       data.metric, data.threshold ?? 0, data.rewardBasis ?? "fixed", data.rewardAmount ?? 0,
       data.rewardPerAmountUnit ?? null, data.isActive ?? true, data.createdBy ?? null, data.posIds ?? null, data.notes ?? null,
       data.rewardTiers ?? null, data.tierMode ?? null, data.storeThresholds ?? null, data.incentiveOffset ?? null, data.comboBonus ?? null, data.targetProducts ?? null]
    );
    return (await this.getIncentiveScheme(id))!;
  }
  async updateIncentiveScheme(id: string, data: Partial<InsertIncentiveScheme>): Promise<IncentiveScheme | undefined> {
    const fieldMap: Record<string, string> = {
      name: "name", month: "month", category: "category", targetId: "target_id",
      targetName: "target_name", metric: "metric", threshold: "threshold",
      rewardBasis: "reward_basis", rewardAmount: "reward_amount",
      rewardPerAmountUnit: "reward_per_amount_unit", isActive: "is_active",
      createdBy: "created_by", posIds: "pos_ids", notes: "notes",
      rewardTiers: "reward_tiers", tierMode: "tier_mode", storeThresholds: "store_thresholds",
      incentiveOffset: "incentive_offset", comboBonus: "combo_bonus",
      targetProducts: "target_products",
    };
    const sets: string[] = [];
    const vals: any[] = [];
    let idx = 1;
    for (const [k, col] of Object.entries(fieldMap)) {
      if (k in data) { sets.push(`${col}=$${idx++}`); vals.push((data as any)[k]); }
    }
    if (sets.length === 0) return this.getIncentiveScheme(id);
    vals.push(id);
    await this.q(`UPDATE incentive_schemes SET ${sets.join(",")} WHERE id=$${idx}`, vals);
    return this.getIncentiveScheme(id);
  }
  async deleteIncentiveScheme(id: string): Promise<void> {
    await this.q("DELETE FROM incentive_schemes WHERE id=$1", [id]);
  }

  /**
   * Compute net-sales totals for incentive progress by applying the standard
   * promo-deduction allocation. This is slightly heavier than the old SUM()
   * query because we need every sales entry at the affected counter-days to
   * compute each brand's proportional share of the deduction, not just the
   * target brand's rows. But the dataset is a month at most, and the alloc
   * function is linear — cost is negligible next to a single network roundtrip.
   *
   * @param targetCol 'brand_id' | 'counter_id' — what the scheme targets.
   * @returns net-of-deduction HK$ sum across all matching entries.
   */
  private async sumNetAmount(
    targetCol: "brand_id" | "counter_id",
    targetId: string,
    dateStart: string,
    dateEnd: string,
    userId?: string,
  ): Promise<number> {
    // Distinct counter-day pairs hit by this target+user+date window. Needed
    // to fetch every brand's sales at those counter-days for the allocator.
    const keyRows = await this.q(
      `SELECT DISTINCT counter_id, date FROM sales_entries WHERE ${targetCol} = $1 AND date >= $2 AND date <= $3${userId ? " AND submitted_by = $4" : ""}`,
      userId ? [targetId, dateStart, dateEnd, userId] : [targetId, dateStart, dateEnd],
    );
    if (keyRows.rows.length === 0) return 0;

    const counterIds = [...new Set(keyRows.rows.map((r: any) => r.counter_id))];
    const dates = [...new Set(keyRows.rows.map((r: any) => r.date))];

    // Pull ALL sales at these counter-days (all brands, all users) — allocator
    // needs the full basket context.
    const salesRes = await this.q(
      `SELECT counter_id, brand_id, date, amount FROM sales_entries
       WHERE counter_id = ANY($1::text[]) AND date = ANY($2::text[])`,
      [counterIds, dates],
    );
    const entries = salesRes.rows.map((r: any) => ({
      counterId: r.counter_id, brandId: r.brand_id, date: r.date, amount: Number(r.amount ?? 0),
    }));

    // Pull deductions at the same counter-days.
    const dedRes = await this.q(
      `SELECT counter_id, date, total_deduction FROM promotion_deductions
       WHERE counter_id = ANY($1::text[]) AND date = ANY($2::text[])`,
      [counterIds, dates],
    );
    const deductions = dedRes.rows.map((r: any) => ({
      counterId: r.counter_id, date: r.date, totalDeduction: Number(r.total_deduction ?? 0),
    }));

    const alloc = allocateDeductions(entries, deductions);

    // Sum netAmount for rows matching the scheme's target + user filter.
    let total = 0;
    for (const e of alloc.entries) {
      const match = targetCol === "brand_id"
        ? (e as any).brandId === targetId
        : (e as any).counterId === targetId;
      if (match) total += e.netAmount;
    }
    // userId was already applied on keyRows filtering. Since the sum above
    // iterates over all sales at the affected counter-days, we also need to
    // restrict the sum to the userId's rows. Re-pull with a dedicated query
    // only if userId is set — cheap because we can reuse the same counters.
    if (userId) {
      const userIds = await this.q(
        `SELECT id FROM sales_entries WHERE ${targetCol} = $1 AND date >= $2 AND date <= $3 AND submitted_by = $4`,
        [targetId, dateStart, dateEnd, userId],
      );
      // Use direct SUM — we re-apply the allocation ratio per-entry.
      const idSet = new Set(userIds.rows.map((r: any) => r.id));
      // Lightweight fallback: recompute by summing only matching entries.
      // The above total already over-counts (included other BAs), so overwrite.
      total = 0;
      const entryById = await this.q(
        `SELECT id, counter_id, brand_id, date, amount, submitted_by FROM sales_entries
         WHERE ${targetCol} = $1 AND date >= $2 AND date <= $3 AND submitted_by = $4`,
        [targetId, dateStart, dateEnd, userId],
      );
      // For each user entry, look up its netAmount from the allocation.
      const netByKey = new Map<string, number>();
      for (const e of alloc.entries) {
        const k = `${(e as any).counterId}|${(e as any).brandId}|${(e as any).date}`;
        netByKey.set(k, ((netByKey.get(k) ?? 0) + e.netAmount));
      }
      for (const r of entryById.rows) {
        if (!idSet.has(r.id)) continue;
        const gross = Number(r.amount ?? 0);
        const k = `${r.counter_id}|${r.brand_id}|${r.date}`;
        const brandNetTotal = netByKey.get(k) ?? gross;
        // Proportional slice within a (counter,brand,date) group if multiple BAs.
        // Usually just one row per group; in that case ratio is 1.
        const brandGrossTotal = entries.filter(e => e.counterId === r.counter_id && e.brandId === r.brand_id && e.date === r.date).reduce((s, e) => s + e.amount, 0);
        const ratio = brandGrossTotal > 0 ? gross / brandGrossTotal : 0;
        total += brandNetTotal * ratio;
      }
    }
    return +total.toFixed(2);
  }

  async getIncentiveProgress(month: string, userId?: string, _posId?: string): Promise<Record<string, number>> {
    const schemes = await this.getIncentiveSchemesByMonth(month);
    const result: Record<string, number> = {};
    for (const scheme of schemes.filter(s => s.isActive)) {
      let total = 0;
      const monthStart = `${month}-01`;
      const monthEnd = `${month}-31`;

      if (scheme.category === "brand_units" || scheme.category === "product_units") {
        // Unit-based schemes aren't affected by deductions (rebate is in HK$, not units).
        const { rows } = await this.q(
          `SELECT COALESCE(SUM(units), 0) as total FROM sales_entries WHERE brand_id = $1 AND date >= $2 AND date <= $3${userId ? " AND submitted_by = $4" : ""}`,
          userId ? [scheme.targetId, monthStart, monthEnd, userId] : [scheme.targetId, monthStart, monthEnd]
        );
        total = Number(rows[0]?.total || 0);
      } else if (scheme.category === "brand_amount" || scheme.category === "product_amount") {
        // Amount-based schemes use NET sales per business rule (commission is
        // on what the counter actually received, not the pre-deduction gross).
        total = await this.sumNetAmount("brand_id", scheme.targetId, monthStart, monthEnd, userId);
      } else if (scheme.category === "promo_achievement") {
        const { rows } = await this.q(
          `SELECT COALESCE(SUM(gwp_given), 0) as total FROM promotion_results WHERE promotion_id = $1 AND date >= $2 AND date <= $3`,
          [scheme.targetId, monthStart, monthEnd]
        );
        total = Number(rows[0]?.total || 0);
      } else if (scheme.category === "pos_volume") {
        // Counter-level target: counter net = counter gross − counter deduction.
        total = await this.sumNetAmount("counter_id", scheme.targetId, monthStart, monthEnd, userId);
      }
      result[scheme.id] = total;
    }
    return result;
  }

  async getIncentiveProgressDaily(month: string, date: string, userId?: string): Promise<Record<string, number>> {
    const schemes = await this.getIncentiveSchemesByMonth(month);
    const result: Record<string, number> = {};
    for (const scheme of schemes.filter(s => s.isActive)) {
      let total = 0;
      if (scheme.category === "brand_units" || scheme.category === "product_units") {
        const { rows } = await this.q(
          `SELECT COALESCE(SUM(units), 0) as total FROM sales_entries WHERE brand_id = $1 AND date = $2${userId ? " AND submitted_by = $3" : ""}`,
          userId ? [scheme.targetId, date, userId] : [scheme.targetId, date]
        );
        total = Number(rows[0]?.total || 0);
      } else if (scheme.category === "brand_amount" || scheme.category === "product_amount") {
        total = await this.sumNetAmount("brand_id", scheme.targetId, date, date, userId);
      } else if (scheme.category === "promo_achievement") {
        const { rows } = await this.q(
          `SELECT COALESCE(SUM(gwp_given), 0) as total FROM promotion_results WHERE promotion_id = $1 AND date = $2`,
          [scheme.targetId, date]
        );
        total = Number(rows[0]?.total || 0);
      } else if (scheme.category === "pos_volume") {
        total = await this.sumNetAmount("counter_id", scheme.targetId, date, date, userId);
      }
      result[scheme.id] = total;
    }
    return result;
  }

  // ── Incentive daily entries ──
  async getIncentiveEntries(schemeId: string, userId: string, month: string): Promise<{ date: string; value: number }[]> {
    const { rows } = await this.q(
      "SELECT date, value FROM incentive_entries WHERE scheme_id=$1 AND user_id=$2 AND date LIKE $3 ORDER BY date",
      [schemeId, userId, `${month}%`]
    );
    return rows.map((r: any) => ({ date: r.date, value: Number(r.value) }));
  }
  async getIncentiveEntry(schemeId: string, userId: string, date: string): Promise<number> {
    const { rows } = await this.q(
      "SELECT value FROM incentive_entries WHERE scheme_id=$1 AND user_id=$2 AND date=$3",
      [schemeId, userId, date]
    );
    return rows[0] ? Number(rows[0].value) : 0;
  }
  async upsertIncentiveEntry(schemeId: string, userId: string, date: string, value: number, posId?: string): Promise<void> {
    await this.q(
      `INSERT INTO incentive_entries (id, scheme_id, user_id, date, value, pos_id) VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5)
       ON CONFLICT (scheme_id, user_id, date) DO UPDATE SET value = $4`,
      [schemeId, userId, date, value, posId || null]
    );
  }

  async getIncentiveProgressByStore(month: string, schemeId: string): Promise<Record<string, number>> {
    const scheme = await this.getIncentiveScheme(schemeId);
    if (!scheme) return {};
    const monthStart = `${month}-01`;
    const monthEnd = `${month}-31`;
    const metric = (scheme.category === "brand_units" || scheme.category === "product_units") ? "units" : "amount";
    const { rows } = await this.q(
      `SELECT counter_id, COALESCE(SUM(${metric}), 0) as total
       FROM sales_entries
       WHERE brand_id = $1 AND date >= $2 AND date <= $3
       GROUP BY counter_id`,
      [scheme.targetId, monthStart, monthEnd]
    );
    const result: Record<string, number> = {};
    for (const r of rows) {
      result[r.counter_id] = Number(r.total);
    }
    return result;
  }

  async getIncentiveProgressByStoreBulk(month: string): Promise<Record<string, Record<string, number>>> {
    // Pulls the per-store totals for every active scheme in `month` in
    // one DB round-trip. Each scheme's metric (units vs amount) is
    // applied via its own subquery to avoid multiple GROUP BYs.
    const schemes = await this.getIncentiveSchemesByMonth(month);
    const monthStart = `${month}-01`;
    const monthEnd = `${month}-31`;
    const out: Record<string, Record<string, number>> = {};
    for (const s of schemes) {
      if (!s.isActive) continue;
      const metric = (s.category === "brand_units" || s.category === "product_units") ? "units" : "amount";
      const { rows } = await this.q(
        `SELECT counter_id, COALESCE(SUM(${metric}), 0) as total
         FROM sales_entries
         WHERE brand_id = $1 AND date >= $2 AND date <= $3
         GROUP BY counter_id`,
        [s.targetId, monthStart, monthEnd]
      );
      const m: Record<string, number> = {};
      for (const r of rows) m[r.counter_id] = Number(r.total);
      out[s.id] = m;
    }
    return out;
  }

  // POS Daily Figures
  async getPosDailyFigures(filters: { counterId?: string; startDate?: string; endDate?: string; date?: string }): Promise<PosDailyFigure[]> {
    let sql = `SELECT * FROM pos_daily_figures WHERE 1=1`;
    const params: any[] = [];
    let idx = 1;
    if (filters.counterId) { sql += ` AND counter_id = $${idx++}`; params.push(filters.counterId); }
    if (filters.date) { sql += ` AND date = $${idx++}`; params.push(filters.date); }
    if (filters.startDate) { sql += ` AND date >= $${idx++}`; params.push(filters.startDate); }
    if (filters.endDate) { sql += ` AND date <= $${idx++}`; params.push(filters.endDate); }
    sql += ` ORDER BY date ASC`;
    const { rows } = await this.q(sql, params);
    return rows.map((r: any) => ({
      id: r.id,
      counterId: r.counter_id,
      date: r.date,
      posFigure: Number(r.pos_figure),
      submittedBy: r.submitted_by,
    }));
  }

  async upsertPosDailyFigure(counterId: string, date: string, posFigure: number, submittedBy?: string): Promise<PosDailyFigure> {
    const { rows } = await this.q(
      `INSERT INTO pos_daily_figures (id, counter_id, date, pos_figure, submitted_by)
       VALUES (gen_random_uuid()::text, $1, $2, $3, $4)
       ON CONFLICT (counter_id, date) DO UPDATE SET pos_figure = $3, submitted_by = $4
       RETURNING *`,
      [counterId, date, posFigure, submittedBy || null]
    );
    const r = rows[0];
    return { id: r.id, counterId: r.counter_id, date: r.date, posFigure: Number(r.pos_figure), submittedBy: r.submitted_by };
  }
}

// ─── In-Memory Storage (fallback for local dev) ─────────────────
export class MemStorage implements IStorage {
  private counters: Map<string, Counter> = new Map();
  private brands: Map<string, Brand> = new Map();
  private counterBrands: Map<string, CounterBrand> = new Map();
  private salesEntries: Map<string, SalesEntry> = new Map();
  private promotions: Map<string, Promotion> = new Map();
  private promotionResults: Map<string, PromotionResult> = new Map();
  private posLocationsMap: Map<string, PosLocation> = new Map();
  private usersMap: Map<string, User> = new Map();
  private userPosAssignmentsMap: Map<string, UserPosAssignment> = new Map();
  private brandPosAvailabilityMap: Map<string, BrandPosAvailability> = new Map();
  private categoriesMap: Map<string, Category> = new Map();
  private incentiveSchemesMap: Map<string, IncentiveScheme> = new Map();

  constructor() {
    this.seed();
  }

  async init(): Promise<void> {
    const { ensureCommissionMemory } = await import("./commissionRepo");
    ensureCommissionMemory({
      pos: Array.from(this.posLocationsMap.values()),
      brands: Array.from(this.brands.values()).map(b => ({ id: b.id, name: b.name })),
      setPriority: (brandId, posId, value) => {
        for (const row of Array.from(this.brandPosAvailabilityMap.values())) {
          if (row.brandId === brandId && row.posId === posId) row.isPriority = value;
        }
      },
    });
  }

  private seed() {
    // POS Locations seed
    const posData: Array<{ salesChannel: string; storeCode: string; storeName: string }> = [
      { salesChannel: "FACESSS", storeCode: "AD", storeName: "FACESSS Admiralty" },
      { salesChannel: "LOGON", storeCode: "CWB", storeName: "LOG-ON Causeway Bay" },
      { salesChannel: "LOGON", storeCode: "TS", storeName: "LOG-ON TST Harbour City" },
      { salesChannel: "LOGON", storeCode: "MK", storeName: "LOG-ON Mong Kok" },
      { salesChannel: "LOGON", storeCode: "KT", storeName: "LOG-ON Kowloon Tong" },
      { salesChannel: "LOGON", storeCode: "ST", storeName: "LOG-ON Sha Tin" },
      { salesChannel: "SOGO", storeCode: "KT", storeName: "SOGO Kai Tak" },
    ];
    const posIds: string[] = [];
    for (const pd of posData) {
      const id = randomUUID();
      posIds.push(id);
      this.posLocationsMap.set(id, { id, ...pd, siteCode: "", isActive: true });
    }

    // Also seed legacy counters with the same IDs so sales_entries work
    const counterNames = [
      "FACESSS Admiralty",
      "LOG-ON Causeway Bay",
      "LOG-ON TST Harbour City",
      "LOG-ON Mong Kok",
      "LOG-ON Kowloon Tong",
      "LOG-ON Sha Tin",
      "SOGO Kai Tak",
    ];
    const counterIds: string[] = [];
    for (let ci = 0; ci < counterNames.length; ci++) {
      // Use the same ID as the POS location for backward compat
      const id = posIds[ci];
      counterIds.push(id);
      this.counters.set(id, { id, name: counterNames[ci], isActive: true });
    }

    const brandData: Array<{ name: string; category: string }> = [
      { name: "Embryolisse", category: "Skincare" },
      { name: "PHYTO", category: "Haircare" },
      { name: "Novexpert", category: "Skincare" },
      { name: "TALIKA", category: "Skincare" },
      { name: "SAMPAR", category: "Skincare" },
      { name: "Klorane", category: "Haircare" },
      { name: "LADOR", category: "Haircare" },
      { name: "PESTLO", category: "Skincare" },
      { name: "Neutraderm", category: "Skincare" },
      { name: "GESKE", category: "Others" },
      { name: "ASDceuticals", category: "Skincare" },
      { name: "elvis+elvin", category: "Skincare" },
      { name: "Adopt", category: "Body Care" },
      { name: "XPOSOME", category: "Skincare" },
    ];
    const brandIds: string[] = [];
    for (const b of brandData) {
      const id = randomUUID();
      brandIds.push(id);
      this.brands.set(id, { id, name: b.name, category: b.category, isActive: true, initials: seededBrandInitials(b.name) });
    }

    // Legacy counter-brands (all brands at all counters)
    for (const cid of counterIds) {
      for (const bid of brandIds) {
        const id = randomUUID();
        this.counterBrands.set(id, { id, counterId: cid, brandId: bid });
      }
    }

    // Brand-POS availability: all brands at all POS
    for (const posId of posIds) {
      for (const bid of brandIds) {
        const id = randomUUID();
        this.brandPosAvailabilityMap.set(id, { id, brandId: bid, posId, isPriority: false });
      }
    }

    // Seed users with hashed PINs
    const adminId = randomUUID();
    const ba1Id = randomUUID();
    const adminHash = bcrypt.hashSync("1234", 10);
    const ba1Hash = bcrypt.hashSync("1111", 10);
    this.usersMap.set(adminId, { id: adminId, username: "admin", pin: adminHash, name: "Admin", role: "admin", isActive: true, canViewHistory: true });
    this.usersMap.set(ba1Id, { id: ba1Id, username: "ba1", pin: ba1Hash, name: "BA Demo", role: "ba", isActive: true, canViewHistory: false });

    // BA1 assigned to LOGON/TS (index 2)
    const logonTsId = posIds[2];
    const assignId = randomUUID();
    this.userPosAssignmentsMap.set(assignId, { id: assignId, userId: ba1Id, posId: logonTsId });

    // Seed sample promotions
    const embryolisseBrandId = brandIds[0];
    const adoptBrandId = brandIds[12];
    const samplePromos: Promotion[] = [
      makePromotion(randomUUID(), { name: "Embryolisse April GWP", brandId: embryolisseBrandId, type: "GWP", description: "Free gift with purchase of HK$300+", startDate: "2026-03-01", endDate: "2026-04-30", isActive: true, shopLocation: "COUNTERS ALL", mechanics: "Spend HK$300 or more on any Embryolisse product and receive a complimentary Lait-Crème Concentré 30ml.", promoAppliesTo: "Brand-wide", gwpItem: "Lait-Crème Concentré 30ml", gwpValue: 89, gwpQty: 1, conditionMinimumSpend: 300 }),
      makePromotion(randomUUID(), { name: "Adopt - Buy 2 30ml perfumes, for $245", brandId: adoptBrandId, type: "Multi-Buy", description: "Buy any 2 x 30ml perfumes for HK$245", startDate: "2026-03-01", endDate: "2026-04-30", isActive: true, shopLocation: "LOGON ALL", mechanics: "Buy any 2 x 30ml Adopt perfumes for a special price of HK$245.", promoAppliesTo: "Brand-wide", applicableProducts: "Any 30ml Perfume", multiBuyBuyQty: 2, multiBuyFixedPrice: 245 }),
    ];
    for (const promo of samplePromos) this.promotions.set(promo.id, promo);

    // Seed sample sales
    const today = new Date();
    for (let dayOffset = 0; dayOffset < 14; dayOffset++) {
      const d = new Date(today); d.setDate(d.getDate() - dayOffset);
      const dateStr = d.toISOString().split("T")[0];
      for (let ci = 0; ci < 3; ci++) {
        for (let bi = 0; bi < 5; bi++) {
          const id = randomUUID();
          const units = Math.floor(Math.random() * 8) + 1;
          const amount = units * (Math.floor(Math.random() * 300) + 100);
          this.salesEntries.set(id, { id, counterId: counterIds[ci], brandId: brandIds[bi], date: dateStr, units, amount, gwpCount: 0, orders: 0, submittedBy: null });
        }
      }
    }
  }

  async getCounters(): Promise<Counter[]> { return Array.from(this.counters.values()); }
  async getCounter(id: string): Promise<Counter | undefined> { return this.counters.get(id); }
  async createCounter(data: InsertCounter): Promise<Counter> { const id = randomUUID(); const c: Counter = { id, name: data.name, isActive: data.isActive ?? true }; this.counters.set(id, c); return c; }
  async updateCounter(id: string, data: Partial<InsertCounter>): Promise<Counter | undefined> { const c = this.counters.get(id); if (!c) return undefined; const u = { ...c, ...data }; this.counters.set(id, u); return u; }

  async getCategories(): Promise<Category[]> { return Array.from(this.categoriesMap.values()).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)); }
  async createCategory(data: InsertCategory): Promise<Category> { const id = randomUUID(); const c: Category = { id, name: data.name, sortOrder: data.sortOrder ?? 0 }; this.categoriesMap.set(id, c); return c; }
  async updateCategory(id: string, data: Partial<InsertCategory>): Promise<Category | undefined> { const c = this.categoriesMap.get(id); if (!c) return undefined; const u = { ...c, ...data }; this.categoriesMap.set(id, u); return u; }
  async deleteCategory(id: string): Promise<void> { this.categoriesMap.delete(id); }

  async getBrands(): Promise<Brand[]> { return Array.from(this.brands.values()); }
  async getBrand(id: string): Promise<Brand | undefined> { return this.brands.get(id); }
  async createBrand(data: InsertBrand): Promise<Brand> {
    const id = randomUUID();
    const initials = packBrandInitials(String(data.initials ?? "").split(",")) || seededBrandInitials(data.name);
    const clash = Array.from(this.brands.values()).find(item => conflictingInitial(item.initials, initials));
    const clashCode = clash ? conflictingInitial(clash.initials, initials) : null;
    if (clash && clashCode) throw new Error(`${clashCode} is already used by ${clash.name}.`);
    const b: Brand = { id, name: data.name, category: data.category, isActive: data.isActive ?? true, initials };
    this.brands.set(id, b);
    return b;
  }
  async updateBrand(id: string, data: Partial<InsertBrand>): Promise<Brand | undefined> {
    const b = this.brands.get(id);
    if (!b) return undefined;
    const next = { ...b, ...data };
    if (data.initials !== undefined) next.initials = packBrandInitials(String(data.initials).split(","));
    const clash = Array.from(this.brands.values()).find(item => item.id !== id && conflictingInitial(item.initials, next.initials));
    const clashCode = clash ? conflictingInitial(clash.initials, next.initials) : null;
    if (clash && clashCode) throw new Error(`${clashCode} is already used by ${clash.name}.`);
    this.brands.set(id, next);
    return next;
  }

  async getCounterBrands(): Promise<CounterBrand[]> { return Array.from(this.counterBrands.values()); }
  async getCounterBrandsByCounter(counterId: string): Promise<CounterBrand[]> { return Array.from(this.counterBrands.values()).filter(cb => cb.counterId === counterId); }
  async setCounterBrand(counterId: string, brandId: string, enabled: boolean): Promise<void> {
    const existing = Array.from(this.counterBrands.values()).find(cb => cb.counterId === counterId && cb.brandId === brandId);
    if (enabled && !existing) { const id = randomUUID(); this.counterBrands.set(id, { id, counterId, brandId }); }
    else if (!enabled && existing) { this.counterBrands.delete(existing.id); }
  }

  async getSalesEntries(filters?: { counterId?: string; brandId?: string; startDate?: string; endDate?: string; date?: string }): Promise<SalesEntry[]> {
    let entries = Array.from(this.salesEntries.values());
    if (filters) {
      if (filters.counterId) entries = entries.filter(e => e.counterId === filters.counterId);
      if (filters.brandId) entries = entries.filter(e => e.brandId === filters.brandId);
      if (filters.date) entries = entries.filter(e => e.date === filters.date);
      if (filters.startDate) entries = entries.filter(e => e.date >= filters.startDate!);
      if (filters.endDate) entries = entries.filter(e => e.date <= filters.endDate!);
    }
    return entries;
  }
  async createSalesEntry(data: InsertSalesEntry): Promise<SalesEntry> { const id = randomUUID(); const e: SalesEntry = { id, ...data, orders: data.orders ?? 0, units: data.units ?? 0, amount: data.amount ?? 0, gwpCount: data.gwpCount ?? 0, submittedBy: data.submittedBy ?? null }; this.salesEntries.set(id, e); return e; }
  async upsertSalesEntry(data: InsertSalesEntry): Promise<SalesEntry> {
    const existing = Array.from(this.salesEntries.values()).find(e => e.counterId === data.counterId && e.brandId === data.brandId && e.date === data.date);
    if (existing) { const u: SalesEntry = { ...existing, orders: data.orders ?? 0, units: data.units ?? 0, amount: data.amount ?? 0, gwpCount: data.gwpCount ?? 0 }; this.salesEntries.set(existing.id, u); return u; }
    return this.createSalesEntry(data);
  }
  async submitBatchSales(submission: BatchSalesSubmission, submittedBy?: string): Promise<void> {
    const submittedBrandIds = new Set(submission.entries.filter(e => e.orders > 0 || e.units > 0 || e.amount > 0).map(e => e.brandId));
    for (const entry of submission.entries) {
      if (entry.units > 0 || entry.amount > 0) {
        await this.upsertSalesEntry({ counterId: submission.counterId, brandId: entry.brandId, date: submission.date, orders: entry.orders, units: entry.units, amount: entry.amount, gwpCount: entry.gwpCount, submittedBy: submittedBy ?? null });
      }
    }
    // Delete zeroed-out entries
    const existingEntries = await this.getSalesEntries({ startDate: submission.date, endDate: submission.date, counterId: submission.counterId });
    for (const existing of existingEntries) {
      if (!submittedBrandIds.has(existing.brandId)) await this.deleteSalesEntry(existing.id);
    }
    if (submission.promotionResults) {
      for (const pr of submission.promotionResults) {
        if (pr.gwpGiven > 0) {
          await this.upsertPromotionResult({ promotionId: pr.promotionId, counterId: submission.counterId, date: submission.date, gwpGiven: pr.gwpGiven, notes: pr.notes ?? null });
        } else {
          await this.deletePromotionResult(pr.promotionId, submission.counterId, submission.date);
        }
      }
    }
    if (submission.promotionDeductions) {
      for (const pd of submission.promotionDeductions) {
        if ((pd.redemptionCount ?? 0) > 0) {
          await this.upsertPromotionDeduction({
            promotionId: pd.promotionId,
            counterId: submission.counterId,
            date: submission.date,
            redemptionCount: pd.redemptionCount,
            rewardPerRedemption: pd.rewardPerRedemption,
            totalDeduction: +(pd.redemptionCount * pd.rewardPerRedemption).toFixed(2),
            notes: pd.notes ?? null,
            submittedBy: submittedBy ?? null,
          });
        } else {
          await this.deletePromotionDeduction(pd.promotionId, submission.counterId, submission.date);
        }
      }
    }
  }
  async deleteSalesEntry(id: string): Promise<void> { this.salesEntries.delete(id); }
  async bulkUpsertSalesEntries(entries: InsertSalesEntry[]): Promise<number> {
    for (const e of entries) { await this.upsertSalesEntry(e); }
    return entries.length;
  }

  async getPromotions(): Promise<Promotion[]> { return Array.from(this.promotions.values()); }
  async getPromotion(id: string): Promise<Promotion | undefined> { return this.promotions.get(id); }
  async getActivePromotions(date: string): Promise<Promotion[]> { return Array.from(this.promotions.values()).filter(p => p.isActive && p.startDate <= date && p.endDate >= date); }
  async createPromotion(data: InsertPromotion): Promise<Promotion> { const id = randomUUID(); const p = makePromotion(id, data); this.promotions.set(id, p); return p; }
  async updatePromotion(id: string, data: Partial<InsertPromotion>): Promise<Promotion | undefined> { const p = this.promotions.get(id); if (!p) return undefined; const u = { ...p, ...data }; this.promotions.set(id, u as Promotion); return u as Promotion; }
  async deletePromotion(id: string): Promise<void> { this.promotions.delete(id); }
  async deletePromotionBySourceId(sourceScenarioId: string): Promise<number> {
    let count = 0;
    for (const [id, p] of this.promotions) { if (p.sourceScenarioId === sourceScenarioId) { this.promotions.delete(id); count++; } }
    return count;
  }
  async syncPromotionsFromImport(incoming: InsertPromotion[]): Promise<{ created: number; updated: number; total: number }> {
    let created = 0; let updated = 0;
    const existing = Array.from(this.promotions.values());
    for (const data of incoming) {
      const match = existing.find(p => p.name === data.name && p.startDate === data.startDate && p.endDate === data.endDate);
      if (match) { this.promotions.set(match.id, makePromotion(match.id, data)); updated++; }
      else { const id = randomUUID(); this.promotions.set(id, makePromotion(id, data)); created++; }
    }
    return { created, updated, total: incoming.length };
  }

  async getPromotionResults(filters?: { promotionId?: string; counterId?: string; date?: string }): Promise<PromotionResult[]> {
    let results = Array.from(this.promotionResults.values());
    if (filters) {
      if (filters.promotionId) results = results.filter(r => r.promotionId === filters.promotionId);
      if (filters.counterId) results = results.filter(r => r.counterId === filters.counterId);
      if (filters.date) results = results.filter(r => r.date === filters.date);
    }
    return results;
  }
  async createPromotionResult(data: InsertPromotionResult): Promise<PromotionResult> { const id = randomUUID(); const r: PromotionResult = { id, ...data, gwpGiven: data.gwpGiven ?? 0, notes: data.notes ?? null }; this.promotionResults.set(id, r); return r; }
  async upsertPromotionResult(data: InsertPromotionResult): Promise<PromotionResult> {
    const existing = Array.from(this.promotionResults.values()).find(r => r.promotionId === data.promotionId && r.counterId === data.counterId && r.date === data.date);
    if (existing) { const u: PromotionResult = { ...existing, gwpGiven: data.gwpGiven ?? 0, notes: data.notes ?? null }; this.promotionResults.set(existing.id, u); return u; }
    return this.createPromotionResult(data);
  }
  async deletePromotionResult(promotionId: string, counterId: string, date: string): Promise<void> {
    for (const [id, r] of this.promotionResults) {
      if (r.promotionId === promotionId && r.counterId === counterId && r.date === date) { this.promotionResults.delete(id); break; }
    }
  }

  private promotionDeductions: Map<string, PromotionDeduction> = new Map();
  async getPromotionDeductions(filters?: { promotionId?: string; counterId?: string; date?: string; startDate?: string; endDate?: string }): Promise<PromotionDeduction[]> {
    let rows = Array.from(this.promotionDeductions.values());
    if (filters?.promotionId) rows = rows.filter(r => r.promotionId === filters.promotionId);
    if (filters?.counterId) rows = rows.filter(r => r.counterId === filters.counterId);
    if (filters?.date) rows = rows.filter(r => r.date === filters.date);
    if (filters?.startDate) rows = rows.filter(r => r.date >= filters.startDate!);
    if (filters?.endDate) rows = rows.filter(r => r.date <= filters.endDate!);
    return rows;
  }
  async upsertPromotionDeduction(data: InsertPromotionDeduction): Promise<PromotionDeduction> {
    const count = Math.max(0, Math.round(data.redemptionCount ?? 0));
    const reward = Math.max(0, data.rewardPerRedemption ?? 0);
    const total = +(count * reward).toFixed(2);
    const existing = Array.from(this.promotionDeductions.values()).find(r => r.promotionId === data.promotionId && r.counterId === data.counterId && r.date === data.date);
    if (existing) {
      const u: PromotionDeduction = { ...existing, redemptionCount: count, rewardPerRedemption: reward, totalDeduction: total, notes: data.notes ?? null, submittedBy: data.submittedBy ?? null };
      this.promotionDeductions.set(existing.id, u);
      return u;
    }
    const id = randomUUID();
    const rec: PromotionDeduction = { id, promotionId: data.promotionId, counterId: data.counterId, date: data.date, redemptionCount: count, rewardPerRedemption: reward, totalDeduction: total, notes: data.notes ?? null, submittedBy: data.submittedBy ?? null };
    this.promotionDeductions.set(id, rec);
    return rec;
  }
  async deletePromotionDeduction(promotionId: string, counterId: string, date: string): Promise<void> {
    for (const [id, r] of this.promotionDeductions) {
      if (r.promotionId === promotionId && r.counterId === counterId && r.date === date) { this.promotionDeductions.delete(id); break; }
    }
  }

  // ── POS Locations ──
  async getPosLocations(): Promise<PosLocation[]> { return Array.from(this.posLocationsMap.values()); }
  async getPosLocation(id: string): Promise<PosLocation | undefined> { return this.posLocationsMap.get(id); }
  async createPosLocation(data: InsertPosLocation): Promise<PosLocation> {
    const id = randomUUID();
    const pos: PosLocation = { id, salesChannel: data.salesChannel, storeCode: data.storeCode, siteCode: data.siteCode ?? "", storeName: data.storeName, isActive: data.isActive ?? true };
    this.posLocationsMap.set(id, pos);
    // Also create a legacy counter for backward compat
    this.counters.set(id, { id, name: data.storeName, isActive: data.isActive ?? true });
    return pos;
  }
  async updatePosLocation(id: string, data: Partial<InsertPosLocation>): Promise<PosLocation | undefined> {
    const pos = this.posLocationsMap.get(id);
    if (!pos) return undefined;
    const u = { ...pos, ...data };
    this.posLocationsMap.set(id, u);
    // Also update legacy counter
    const counter = this.counters.get(id);
    if (counter) {
      if (data.storeName !== undefined) counter.name = data.storeName;
      if (data.isActive !== undefined) counter.isActive = data.isActive;
      this.counters.set(id, counter);
    }
    return u;
  }

  // ── Users ──
  async getUsers(): Promise<User[]> { return Array.from(this.usersMap.values()); }
  async getUser(id: string): Promise<User | undefined> { return this.usersMap.get(id); }
  async getUserByUsername(username: string): Promise<User | undefined> {
    return Array.from(this.usersMap.values()).find(u => u.username === username);
  }
  async createUser(data: InsertUser): Promise<User> {
    const id = randomUUID();
    const user: User = { id, username: data.username, pin: data.pin, name: data.name, role: data.role ?? "ba", isActive: data.isActive ?? true };
    this.usersMap.set(id, user);
    return user;
  }
  async updateUser(id: string, data: Partial<InsertUser>): Promise<User | undefined> {
    const user = this.usersMap.get(id);
    if (!user) return undefined;
    const u = { ...user, ...data };
    this.usersMap.set(id, u);
    return u;
  }
  async deleteUser(id: string): Promise<boolean> {
    if (!this.usersMap.has(id)) return false;
    this.usersMap.delete(id);
    for (const [key, row] of Array.from(this.userPosAssignmentsMap.entries())) {
      if (row.userId === id) this.userPosAssignmentsMap.delete(key);
    }
    return true;
  }

  // ── User-POS Assignments ──
  async getUserPosAssignments(userId?: string): Promise<UserPosAssignment[]> {
    const all = Array.from(this.userPosAssignmentsMap.values());
    if (userId) return all.filter(a => a.userId === userId);
    return all;
  }
  async setUserPosAssignment(userId: string, posId: string, enabled: boolean): Promise<void> {
    const existing = Array.from(this.userPosAssignmentsMap.values()).find(a => a.userId === userId && a.posId === posId);
    if (enabled && !existing) { const id = randomUUID(); this.userPosAssignmentsMap.set(id, { id, userId, posId }); }
    else if (!enabled && existing) { this.userPosAssignmentsMap.delete(existing.id); }
  }

  // ── Brand-POS Availability ──
  async getBrandPosAvailability(posId?: string): Promise<BrandPosAvailability[]> {
    const all = Array.from(this.brandPosAvailabilityMap.values());
    if (posId) return all.filter(a => a.posId === posId);
    return all;
  }
  async setBrandPosAvailability(brandId: string, posId: string, enabled: boolean): Promise<void> {
    const existing = Array.from(this.brandPosAvailabilityMap.values()).find(a => a.brandId === brandId && a.posId === posId);
    if (enabled && !existing) { const id = randomUUID(); this.brandPosAvailabilityMap.set(id, { id, brandId, posId, isPriority: false }); }
    else if (!enabled && existing) { this.brandPosAvailabilityMap.delete(existing.id); }
  }

  // ── Incentive Schemes ──
  async listIncentiveSchemes(): Promise<IncentiveScheme[]> {
    return Array.from(this.incentiveSchemesMap.values()).sort((a, b) => b.month.localeCompare(a.month) || a.name.localeCompare(b.name));
  }
  async getIncentiveScheme(id: string): Promise<IncentiveScheme | undefined> {
    return this.incentiveSchemesMap.get(id);
  }
  async getIncentiveSchemesByMonth(month: string): Promise<IncentiveScheme[]> {
    return Array.from(this.incentiveSchemesMap.values()).filter(s => s.month === month).sort((a, b) => a.name.localeCompare(b.name));
  }
  async createIncentiveScheme(data: InsertIncentiveScheme): Promise<IncentiveScheme> {
    const existing = Array.from(this.incentiveSchemesMap.values()).find(s => isSameIncentiveScheme(s, data));
    if (existing) return existing;

    const id = randomUUID();
    const fields = incentiveIdentity(data);
    const scheme: IncentiveScheme = {
      id,
      ...fields,
      threshold: fields.threshold,
      rewardAmount: fields.rewardAmount,
      createdBy: data.createdBy ?? null,
    };
    this.incentiveSchemesMap.set(id, scheme);
    return scheme;
  }
  async updateIncentiveScheme(id: string, data: Partial<InsertIncentiveScheme>): Promise<IncentiveScheme | undefined> {
    const existing = this.incentiveSchemesMap.get(id);
    if (!existing) return undefined;
    const updated = { ...existing, ...data } as IncentiveScheme;
    this.incentiveSchemesMap.set(id, updated);
    return updated;
  }
  async deleteIncentiveScheme(id: string): Promise<void> {
    this.incentiveSchemesMap.delete(id);
  }
  async getIncentiveProgress(month: string, userId?: string, _posId?: string): Promise<Record<string, number>> {
    const schemes = await this.getIncentiveSchemesByMonth(month);
    const result: Record<string, number> = {};
    const sales = Array.from(this.salesEntries.values());
    const promoResults = Array.from(this.promotionResults.values());
    const monthStart = `${month}-01`;
    const monthEnd = `${month}-31`;
    for (const scheme of schemes.filter(s => s.isActive)) {
      let total = 0;
      if (scheme.category === "brand_units" || scheme.category === "product_units") {
        total = sales
          .filter(e => e.brandId === scheme.targetId && e.date >= monthStart && e.date <= monthEnd && (!userId || e.submittedBy === userId))
          .reduce((sum, e) => sum + (e.units || 0), 0);
      } else if (scheme.category === "brand_amount" || scheme.category === "product_amount") {
        total = sales
          .filter(e => e.brandId === scheme.targetId && e.date >= monthStart && e.date <= monthEnd && (!userId || e.submittedBy === userId))
          .reduce((sum, e) => sum + (e.amount || 0), 0);
      } else if (scheme.category === "promo_achievement") {
        total = promoResults
          .filter(e => e.promotionId === scheme.targetId && e.date >= monthStart && e.date <= monthEnd)
          .reduce((sum, e) => sum + (e.gwpGiven || 0), 0);
      } else if (scheme.category === "pos_volume") {
        total = sales
          .filter(e => e.counterId === scheme.targetId && e.date >= monthStart && e.date <= monthEnd && (!userId || e.submittedBy === userId))
          .reduce((sum, e) => sum + (e.amount || 0), 0);
      }
      result[scheme.id] = total;
    }
    return result;
  }

  async getIncentiveProgressDaily(month: string, date: string, userId?: string): Promise<Record<string, number>> {
    const schemes = await this.getIncentiveSchemesByMonth(month);
    const result: Record<string, number> = {};
    const sales = Array.from(this.salesEntries.values());
    const promoResults = Array.from(this.promotionResults.values());
    for (const scheme of schemes.filter(s => s.isActive)) {
      let total = 0;
      if (scheme.category === "brand_units" || scheme.category === "product_units") {
        total = sales.filter(e => e.brandId === scheme.targetId && e.date === date && (!userId || e.submittedBy === userId)).reduce((sum, e) => sum + (e.units || 0), 0);
      } else if (scheme.category === "brand_amount" || scheme.category === "product_amount") {
        total = sales.filter(e => e.brandId === scheme.targetId && e.date === date && (!userId || e.submittedBy === userId)).reduce((sum, e) => sum + (e.amount || 0), 0);
      } else if (scheme.category === "promo_achievement") {
        total = promoResults.filter(e => e.promotionId === scheme.targetId && e.date === date).reduce((sum, e) => sum + (e.gwpGiven || 0), 0);
      } else if (scheme.category === "pos_volume") {
        total = sales.filter(e => e.counterId === scheme.targetId && e.date === date && (!userId || e.submittedBy === userId)).reduce((sum, e) => sum + (e.amount || 0), 0);
      }
      result[scheme.id] = total;
    }
    return result;
  }

  private incentiveEntriesMap: Map<string, number> = new Map(); // key: schemeId:userId:date
  async getIncentiveEntries(schemeId: string, userId: string, month: string): Promise<{ date: string; value: number }[]> {
    const entries: { date: string; value: number }[] = [];
    for (const [key, value] of this.incentiveEntriesMap) {
      const [sId, uId, date] = key.split(":");
      if (sId === schemeId && uId === userId && date.startsWith(month)) entries.push({ date, value });
    }
    return entries.sort((a, b) => a.date.localeCompare(b.date));
  }
  async getIncentiveEntry(schemeId: string, userId: string, date: string): Promise<number> {
    return this.incentiveEntriesMap.get(`${schemeId}:${userId}:${date}`) ?? 0;
  }
  async upsertIncentiveEntry(schemeId: string, userId: string, date: string, value: number): Promise<void> {
    this.incentiveEntriesMap.set(`${schemeId}:${userId}:${date}`, value);
  }

  async getIncentiveProgressByStore(_month: string, _schemeId: string): Promise<Record<string, number>> {
    return {};
  }
  async getIncentiveProgressByStoreBulk(_month: string): Promise<Record<string, Record<string, number>>> {
    return {};
  }

  async getPosDailyFigures(_filters: { counterId?: string; startDate?: string; endDate?: string; date?: string }): Promise<PosDailyFigure[]> {
    return [];
  }

  async upsertPosDailyFigure(counterId: string, date: string, posFigure: number, submittedBy?: string): Promise<PosDailyFigure> {
    return { id: randomUUID(), counterId, date, posFigure, submittedBy: submittedBy || null };
  }
}

// ─── Storage selection ──────────────────────────────────────────
const databaseUrl = process.env.DATABASE_URL;
export const isPostgres = !!databaseUrl;
export const storage: IStorage = databaseUrl ? new PgStorage(databaseUrl) : new MemStorage();
