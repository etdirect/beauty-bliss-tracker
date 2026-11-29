import fs from "fs";
import path from "path";

const envFile = path.resolve(import.meta.dirname, "../.env");
const candidates = fs.readFileSync(envFile, "utf8").split(/\r?\n/).flatMap(line => {
  const match = line.match(/^DATABASE_URL=(.*)$/);
  if (!match) return [];
  return [match[1].trim().replace(/^["']|["']$/g, "")];
}).filter(Boolean);
const usable = candidates.filter(value => {
  try {
    const host = new URL(value).hostname;
    return host !== "base" && !host.endsWith(".railway.internal");
  } catch {
    return false;
  }
});
process.env.DATABASE_URL = usable.at(-1) ?? candidates.at(-1) ?? "";
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is missing from .env");
  process.exit(1);
}

const MONTH = "2026-11";
const APPLY = process.argv.includes("--apply");

const { storage } = await import("../server/storage");
const { commissionRepo } = await import("../server/commissionRepo");
const { activeCounters, shopsForCounterMonth, targetPreview } = await import("../server/commissionCompute");
const { monthDates } = await import("../shared/hkTime");

await storage.init();

const users = await storage.getUsers();
const admin = users.find(user => user.isActive && user.role === "admin") ?? users.find(user => user.role === "admin");
const partTimers = users.filter(user => user.isActive && (user.role === "part_time" || (user.role === "ba" && !user.canViewHistory)));
console.log(JSON.stringify({
  staff: users.filter(user => user.isActive).map(user => ({ name: user.name, role: user.role, fullTime: !!user.canViewHistory })),
}, null, 2));
const assignments = await storage.getUserPosAssignments();
const counters = await activeCounters();

console.log(JSON.stringify({
  apply: APPLY,
  admin: admin ? { id: admin.id, name: admin.name } : null,
  partTimers: partTimers.map(user => ({ id: user.id, name: user.name })),
  counters: counters.map(counter => ({
    id: counter.id,
    code: counter.code,
    name: counter.name,
    members: counter.members.map(member => ({ shopCode: member.shopCode, posId: member.posId })),
  })),
}, null, 2));

if (!admin) {
  console.error("No admin user to record the change");
  process.exit(1);
}
const partTimer = partTimers[0];
void partTimer;

const dates = monthDates(MONTH);
const singleRest = [4, 8, 12, 16, 20, 24];
const secondRest = [5, 9, 13, 17, 21, 25];

for (const counter of counters) {
  const status = await commissionRepo().monthStatus(counter.id, MONTH);
  const locations = await storage.getPosLocations();
  const shops = (await shopsForCounterMonth(counter, MONTH)).sort((a, b) =>
    (locations.find(loc => loc.id === a)?.storeCode ?? "").localeCompare(locations.find(loc => loc.id === b)?.storeCode ?? ""),
  );
  const shopLabels = shops.map(id => locations.find(loc => loc.id === id)?.storeCode ?? id);
  const stationed = users.filter(user =>
    user.isActive && user.role === "ba" && user.canViewHistory &&
    assignments.some(link => link.userId === user.id && shops.includes(link.posId)),
  );
  const preview = await targetPreview(counter, MONTH);
  const brandRows = preview.ref.rows.map(row => {
    const built = preview.built.brands.find(item => item.brandId === row.brandId);
    const starting = row.priority ? (built?.startingTarget ?? 0) : row.median;
    return {
      brandId: row.brandId,
      brand: row.name,
      priority: row.priority,
      median: Math.round(row.median),
      target: Math.round(starting),
      startingTarget: starting,
      brandAdjustment: 1,
      finalTarget: starting,
      manualAmount: null,
    };
  });
  const finalCounterTarget = brandRows.reduce((sum, row) => sum + row.finalTarget, 0);
  console.log(JSON.stringify({
    counter: counter.code,
    name: counter.name,
    monthStatus: status,
    doors: shopLabels,
    ba: stationed.map(user => user.name),
    counterStarting: Math.round(preview.starting),
    finalCounterTarget: Math.round(finalCounterTarget),
    poolNegative: preview.built.poolNegative,
    brands: brandRows.map(row => ({ brand: row.brand, priority: row.priority, median: row.median, target: row.target })),
  }, null, 2));

  if (!APPLY || status === "locked") continue;

  await commissionRepo().saveTargets({
    counterId: counter.id,
    month: MONTH,
    status: "published",
    reason: "November simulation: priority target = starting, other brands = median",
    counter: {
      startingTarget: preview.starting,
      allBrandsAdjustment: 1,
      nonPriorityExpected: brandRows.filter(row => !row.priority).reduce((sum, row) => sum + row.finalTarget, 0),
      finalCounterTarget,
      belowMinimumWarning: finalCounterTarget < counter.minTarget,
      status: "published",
    },
    brands: brandRows,
  }, admin.id);

  const regular = stationed[0] ?? null;
  const cover = users
    .filter(user => user.isActive && user.role === "ba" && !user.canViewHistory && assignments.some(link => link.userId === user.id && shops.includes(link.posId)))
    .sort((a, b) => a.name.localeCompare(b.name))[0] ?? null;
  const restSets = [singleRest, secondRest];
  const days = dates.map(date => {
    const day = Number(date.slice(8));
    let posId = shops[0] ?? null;
    let rest = false;
    if (shops.length <= 1) {
      rest = singleRest.includes(day);
    } else {
      for (let i = 0; i < shops.length && i < restSets.length; i++) {
        if (restSets[i].includes(day)) {
          posId = shops[i];
          rest = true;
        }
      }
      if (!rest) posId = shops[day % 2 === 0 ? 1 : 0] ?? posId;
    }
    return {
      date,
      posId,
      status: rest ? "REST" : "WORKED",
      regularUserId: regular?.id ?? null,
      partTimeUserId: rest ? (cover?.id ?? null) : null,
      substitutionType: rest ? "planned" : null,
      note: rest ? "November simulation rest day" : null,
    };
  });
  console.log(`cover ${counter.code}: ${cover?.name ?? "none assigned"}`);
  await commissionRepo().saveDuty(counter.id, MONTH, days, admin.id);
  const restCount = days.filter(day => day.status === "REST").length;
  console.log(`saved ${counter.code}: ${brandRows.length} targets, ${restCount} rest days`);
}
