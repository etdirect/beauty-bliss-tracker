/** Counters in the December 2026 commission scheme. Shops are not created here. */

export interface SchemeSeed {
  code: string;
  name: string;
  channel: string;
  tierTable: "L" | "S";
  tradeMargin: number;
  minTarget: number;
  shops: string[];
}

export const SCHEME_COUNTERS: SchemeSeed[] = [
  { code: "HC", name: "LOGON Harbour City", channel: "LOGON", tierTable: "L", tradeMargin: 0.37, minTarget: 83086, shops: ["HC"] },
  { code: "FW", name: "LOGON Fashion Walk", channel: "LOGON", tierTable: "L", tradeMargin: 0.37, minTarget: 83086, shops: ["FW"] },
  { code: "LP", name: "LOGON Langham Place", channel: "LOGON", tierTable: "L", tradeMargin: 0.37, minTarget: 83086, shops: ["LP"] },
  { code: "NTP", name: "LOGON New Town Plaza", channel: "LOGON", tierTable: "L", tradeMargin: 0.37, minTarget: 83086, shops: ["NTP"] },
  { code: "TS", name: "LOGON Times Square", channel: "LOGON", tierTable: "L", tradeMargin: 0.37, minTarget: 83086, shops: ["TS"] },
  { code: "CWB", name: "SOGO Causeway Bay", channel: "SOGO", tierTable: "S", tradeMargin: 0.28, minTarget: 57031, shops: ["CWB"] },
  { code: "KTK", name: "SOGO Kai Tak", channel: "SOGO", tierTable: "S", tradeMargin: 0.16, minTarget: 40216, shops: ["KTK"] },
  { code: "AEON", name: "AEON", channel: "AEON", tierTable: "L", tradeMargin: 0.35, minTarget: 75429, shops: ["KH", "SK"] },
];

export const PRIORITY_CODES: Record<string, string[]> = {
  LOGON: ["AD", "ATHE", "EM", "GD11", "TA", "PH", "PE", "LA", "NOVE", "NE"],
  SOGO: ["AD", "ATHE", "EM", "GD11", "TA", "PH", "PE", "LA", "NOVE", "NE"],
  AEON: ["AD", "EM", "LA", "PH", "NE", "NOVE"],
};

const BRAND_ALIASES: Record<string, string[]> = {
  AD: ["adopt"],
  ATHE: ["athe"],
  EM: ["embryolisse"],
  GD11: ["gd11"],
  TA: ["talika"],
  PH: ["phyto"],
  PE: ["pestlo"],
  LA: ["lador"],
  NOVE: ["novexpert"],
  NE: ["neutraderm"],
};

/** Short codes written in channel reports, folded to the code stored on the brand. */
const REPORT_CODE_ALIAS: Record<string, string> = {
  AD: "AD",
  ASD: "ASD",
  AS: "ASD",
  AT: "AT",
  ATHE: "AT",
  EM: "EM",
  LA: "LA",
  NE: "NE",
  NO: "NOVE",
  NOVE: "NOVE",
  PH: "PH",
  PE: "PE",
  TA: "TA",
  GD: "GD",
  GD11: "GD",
  GE: "GE",
  RF: "RF",
  SAM: "SAM",
  BG: "BG",
  BH: "BH",
  BS: "BS",
  CP: "CP",
  KL: "KL",
  BB: "BB",
  XP: "XP",
  EE: "EE",
  A18: "A18",
};

/** Names already tied to a report code. Used once, to fill an empty Initials box. */
const SEEDED_BRAND_INITIALS: Record<string, string> = {
  addmino18: "A18",
  adopt: "AD",
  asdceuticals: "ASD",
  athe: "AT",
  beautybliss: "BB",
  benestem: "BS",
  bringgreen: "BG",
  careplus: "CP",
  elviselvin: "EE",
  embryolisse: "EM",
  gd11: "GD",
  geske: "GE",
  klorane: "KL",
  lador: "LA",
  neutraderm: "NE",
  novexpert: "NOVE",
  pestlo: "PE",
  phyto: "PH",
  renefurterer: "RF",
  sampar: "SAM",
  talika: "TA",
  xposome: "XP",
};

/** Old report-code labels, used only when a brand has no initials yet. */
const LEGACY_REPORT_NAMES: Record<string, string> = {
  AD: "Adopt",
  ASD: "ASDceuticals",
  AT: "Athe",
  EM: "Embryolisse",
  LA: "Lador",
  NE: "Neutraderm",
  NOVE: "Novexpert",
  PH: "Phyto",
  PE: "Pestlo",
  TA: "Talika",
  GD: "GD11",
  GE: "Geske",
  RF: "Rene Furterer",
  SAM: "SAMPAR",
  BG: "BG",
  BH: "BH",
  BS: "BS",
  CP: "CP",
  KL: "Klorane",
  BB: "Beauty Bliss",
  XP: "Xposome",
  EE: "elvis+elvin",
  A18: "Addmino18",
};

export function normToken(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** The code a channel report uses for this brand, such as AT. Blank if it was never mapped. */
export function seededBrandInitials(name: string): string {
  return SEEDED_BRAND_INITIALS[normToken(name)] ?? "";
}

export function canonicalBrandCode(value: string): string {
  const raw = tidyBrandInitial(value);
  if (!raw || raw === "0") return "";
  return REPORT_CODE_ALIAS[raw] ?? raw;
}

/** Letters and digits only, so "nov" and "NOV" are the same code. */
export function tidyBrandInitial(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Up to three codes, kept in the order they were typed. Stored as NV,NOV,NOVE. */
export function packBrandInitials(slots: string[]): string {
  const codes: string[] = [];
  for (const slot of slots) {
    const code = tidyBrandInitial(slot);
    if (!code || code === "0" || codes.includes(code)) continue;
    codes.push(code);
    if (codes.length === 3) break;
  }
  return codes.join(",");
}

export function brandInitialSlots(value: string | null | undefined): [string, string, string] {
  const parts = String(value ?? "").split(",");
  return [tidyBrandInitial(parts[0] ?? ""), tidyBrandInitial(parts[1] ?? ""), tidyBrandInitial(parts[2] ?? "")];
}

/** The code from another brand that clashes with this list, if any. */
export function conflictingInitial(existing: string, incoming: string): string | null {
  const taken = new Set<string>();
  for (const code of brandInitialSlots(existing)) {
    if (!code) continue;
    taken.add(code);
    taken.add(canonicalBrandCode(code));
  }
  for (const code of brandInitialSlots(incoming)) {
    if (!code) continue;
    if (taken.has(code) || taken.has(canonicalBrandCode(code))) return code;
  }
  return null;
}

export function brandMatchesCode(brandName: string, code: string): boolean {
  const name = normToken(brandName);
  const aliases = BRAND_ALIASES[code] ?? [code.toLowerCase()];
  return aliases.some(alias => name === normToken(alias));
}

/** True when a channel-report code belongs to this brand. Any of the three saved initials wins. */
export function brandMatchesReportCode(brand: { name: string; initials?: string | null }, code: string): boolean {
  const wanted = canonicalBrandCode(code);
  if (!wanted) return false;
  const saved = brandInitialSlots(brand.initials).filter(Boolean);
  if (saved.length > 0) {
    return saved.some(slot => slot === tidyBrandInitial(code) || canonicalBrandCode(slot) === wanted);
  }
  const label = LEGACY_REPORT_NAMES[wanted] || wanted;
  return brandMatchesCode(brand.name, wanted) || normToken(brand.name) === normToken(label);
}

export interface PosLike {
  id: string;
  salesChannel: string;
  storeCode: string;
  storeName?: string;
  /** Missing means the shop is still in use. Settings only shows shops that are in use. */
  isActive?: boolean;
}

/** LOG and LOGON are the same channel. The settings screen shows the first three letters (SOG/CWB). */
export function channelKey(value: string): string {
  const letters = value.toUpperCase().replace(/[^A-Z]/g, "");
  if (letters.startsWith("LOG")) return "LOGON";
  if (letters.startsWith("SOG")) return "SOGO";
  if (letters.startsWith("AEO")) return "AEON";
  return letters;
}

const SHOP_NAME_HINTS: Record<string, RegExp> = {
  TS: /times?\s*square/i,
  HC: /harbour\s*city|harbor\s*city/i,
  FW: /fashion\s*walk/i,
  LP: /langham/i,
  NTP: /new\s*town\s*plaza/i,
  CWB: /causeway/i,
  KTK: /kai\s*tak/i,
};

function shopCodeOf(storeCode: string): string {
  const code = storeCode.toUpperCase().trim();
  return code.split(/[/_\s-]+/).filter(Boolean).pop() ?? code;
}

/** Match a live shop. Does not create shops. */
export function matchPos(locations: PosLike[], channel: string, shopCode: string): PosLike | undefined {
  const wantChannel = channelKey(channel);
  const wantShop = shopCode.toUpperCase();
  const inChannel = locations.filter(pos => channelKey(pos.salesChannel) === wantChannel);
  const byCode = inChannel.find(pos => shopCodeOf(pos.storeCode) === wantShop || pos.storeCode.toUpperCase().trim() === wantShop);
  if (byCode) return byCode;
  const hint = SHOP_NAME_HINTS[wantShop];
  if (!hint) return undefined;
  return inChannel.find(pos => hint.test(pos.storeName ?? ""));
}

export function counterLabel(channel: string, storeName: string | null | undefined, fallback: string): string {
  const name = (storeName ?? "").trim();
  if (!name) return fallback;
  if (channelKey(name) === channelKey(channel)) return name;
  return `${channel} ${name}`;
}

/** Shops still in use. Settings hides a shop once it is switched off. */
function liveShops(locations: PosLike[]): PosLike[] {
  return locations.filter(loc => loc.isActive !== false);
}

/**
 * Shop ids for this counter that match the ticks in Settings → Users.
 * An old, switched-off copy of the same shop is ignored, so Duty Record
 * cannot name a BA who is not ticked on the shop you can see.
 */
export function posIdsForCounter(
  counter: { code: string; channel: string; members?: { shopCode?: string | null; posId?: string | null }[] },
  locations: PosLike[],
): string[] {
  const live = liveShops(locations);
  const codes = new Set<string>();
  for (const member of counter.members ?? []) {
    if (member.shopCode) codes.add(member.shopCode);
  }
  if (codes.size === 0 && counter.code && counter.code !== "AEON") codes.add(counter.code);
  const ids = new Set<string>();
  for (const code of codes) {
    const want = code.toUpperCase();
    const byCode = live.filter(loc => {
      const one = matchPos([loc], counter.channel || "", code);
      return !!one && shopCodeOf(one.storeCode) === want;
    });
    if (byCode.length > 0) {
      for (const loc of byCode) ids.add(loc.id);
      continue;
    }
    const hinted = matchPos(live, counter.channel || "", code);
    if (hinted) ids.add(hinted.id);
  }
  if (ids.size === 0) {
    for (const member of counter.members ?? []) {
      if (member.posId && live.some(loc => loc.id === member.posId)) ids.add(member.posId);
    }
  }
  return Array.from(ids);
}

export function isAeonCounter(code: string, shopCount: number): boolean {
  return code === "AEON" || shopCount > 1;
}
