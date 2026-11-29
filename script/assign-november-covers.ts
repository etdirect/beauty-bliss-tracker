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

const MONTH = "2026-11";
const HOW_MANY: Record<string, number> = {
  FW: 1,
  HC: 1,
  LP: 2,
  NTP: 1,
  TS: 2,
  CWB: 1,
  KTK: 2,
  AEON: 2,
};

const { storage } = await import("../server/storage");
const { commissionRepo } = await import("../server/commissionRepo");
const { activeCounters, shopsForCounterMonth } = await import("../server/commissionCompute");

await storage.init();
const users = await storage.getUsers();
const admin = users.find(user => user.isActive && user.role === "admin");
if (!admin) throw new Error("No admin");
const assignments = await storage.getUserPosAssignments();
const partTimers = users
  .filter(user => user.isActive && user.role === "ba" && !user.canViewHistory && user.name.trim().toLowerCase() !== "batest")
  .sort((a, b) => a.name.localeCompare(b.name));
const counters = await activeCounters();
let cursor = 0;

for (const counter of counters) {
  const shops = await shopsForCounterMonth(counter, MONTH);
  const want = HOW_MANY[counter.code] ?? 1;
  const linked = partTimers.filter(person => assignments.some(link => link.userId === person.id && shops.includes(link.posId)));
  const chosen = [];
  for (const person of linked) {
    if (chosen.length >= want) break;
    chosen.push(person);
  }
  while (chosen.length < want && chosen.length < partTimers.length) {
    const person = partTimers[cursor % partTimers.length];
    cursor += 1;
    if (!chosen.some(item => item.id === person.id)) chosen.push(person);
  }
  const saved = await commissionRepo().listDuty(counter.id, MONTH);
  const rest = saved.filter(day => day.status === "REST").sort((a, b) => a.date.localeCompare(b.date));
  if (counter.code === "AEON" && chosen.length >= 2) {
    const doors = Array.from(new Set(rest.map(day => day.posId)));
    doors.forEach((posId, index) => {
      const person = chosen[index % chosen.length];
      for (const day of rest) if (day.posId === posId) day.partTimeUserId = person.id;
    });
  } else {
    rest.forEach((day, index) => {
      day.partTimeUserId = chosen[index % chosen.length].id;
    });
  }
  await commissionRepo().saveDuty(counter.id, MONTH, saved, admin.id);
  const summary = chosen.map(person => {
    const days = rest.filter(day => day.partTimeUserId === person.id).length;
    return `${person.name} ${days}`;
  });
  console.log(`${counter.code}: ${summary.join(", ")}`);
}

process.exit(0);
