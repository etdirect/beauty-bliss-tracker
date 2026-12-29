/** Duty-day typed sales, and report sales for a door that has no BA. */

export interface DutyLike {
  date: string;
  status: string;
  posId: string | null;
}

export interface TypedSaleLike {
  counterId: string;
  brandId: string;
  date: string;
  amount: number;
}

export interface ReportBrandDoor {
  siteCode: string;
  brandCode: string;
  qty: number;
  amount: number;
}

export interface DailyReportSale {
  date: string;
  siteCode: string;
  brandCode: string;
  amount: number;
}

export interface BrandLike {
  id: string;
  name: string;
  initials?: string | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function siteKey(code: string): string {
  const trimmed = code.trim().toUpperCase();
  if (/^\d+$/.test(trimmed) && trimmed.length <= 3) return trimmed.padStart(3, "0");
  return trimmed;
}

/** Dates the regular BA worked at this shop. Rest days and cover days are left out. */
export function workedDatesForShop(duty: DutyLike[], posId: string): Set<string> {
  const dates = new Set<string>();
  for (const day of duty) {
    if (day.status !== "WORKED" || day.posId !== posId) continue;
    dates.add(day.date);
  }
  return dates;
}

/** Channel-report sales for one door on the given dates. Brand matching is done by the caller. */
export function reportSalesOnDates(
  lines: DailyReportSale[],
  siteCode: string,
  dates: Set<string>,
  brandOk: (brandCode: string) => boolean,
): number {
  const want = siteKey(siteCode);
  let sum = 0;
  for (const line of lines) {
    if (siteKey(line.siteCode) !== want || !dates.has(line.date) || !brandOk(line.brandCode)) continue;
    sum += Number(line.amount) || 0;
  }
  return round2(sum);
}

/** Typed BA sales for one brand at one shop, on the given dates. */
export function typedSalesOnDates(
  entries: TypedSaleLike[],
  brandId: string,
  posId: string,
  dates: Set<string>,
): number {
  let sum = 0;
  for (const entry of entries) {
    if (entry.counterId !== posId || entry.brandId !== brandId || !dates.has(entry.date)) continue;
    sum += Number(entry.amount) || 0;
  }
  return round2(sum);
}

export function doorSalesQuery(query: { month?: unknown; channel?: unknown; siteCode?: unknown }):
  | { ok: true; month: string; channel: "AEON" | "LOGON" | "SOGO"; siteCode: string }
  | { ok: false; error: string } {
  const month = String(query.month ?? "");
  const channel = String(query.channel ?? "") as "AEON" | "LOGON" | "SOGO";
  const siteCode = String(query.siteCode ?? "").trim();
  if (!/^\d{4}-\d{2}$/.test(month)) return { ok: false, error: "Choose a month." };
  if (!["AEON", "LOGON", "SOGO"].includes(channel)) return { ok: false, error: "Choose AEON, LOGON, or SOGO." };
  if (!siteCode) return { ok: false, error: "Choose a door." };
  return { ok: true, month, channel, siteCode };
}

/** Brand totals from the uploaded report for one door. Unmatched codes stay visible. */
export function reportSalesForDoor(
  brandDoors: ReportBrandDoor[],
  siteCode: string,
  brands: BrandLike[],
  matches: (brand: BrandLike, code: string) => boolean,
): { brandCode: string; brandId: string | null; name: string; qty: number; amount: number }[] {
  const want = siteKey(siteCode);
  return brandDoors
    .filter(row => siteKey(row.siteCode) === want)
    .map(row => {
      const brand = brands.find(item => matches(item, row.brandCode));
      return {
        brandCode: row.brandCode,
        brandId: brand?.id ?? null,
        name: brand?.name ?? row.brandCode,
        qty: row.qty,
        amount: round2(row.amount),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
