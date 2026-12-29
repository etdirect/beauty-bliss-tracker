import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { channelKey } from "@shared/scheme";
import { ControlCard, Field, OfficeHeader, OfficePage, Stat, StatGrid, touchControl } from "@/components/office/page-shell";

type Channel = "AEON" | "LOGON" | "SOGO";

interface SkuLine {
  siteCode: string;
  brandCode: string;
  sku: string;
  name: string;
  qty: number;
  amount: number;
  amountBasis: "net" | "before-invoice-discount";
  source: "aeon" | "cashier" | "split";
}

interface BrandDoor {
  siteCode: string;
  brandCode: string;
  qty: number;
  amount: number;
}

interface Report {
  channel: Channel;
  month: string;
  uploads: { kind: "aeon" | "cashier" | "split"; filename: string; uploadedAt: string }[];
  brandDoors: BrandDoor[];
  skuLines: SkuLine[];
  motherDoors: { siteCode: string; qty: number; amount: number; label: string }[];
  splitDoors: { siteCode: string; amount: number }[];
  warnings: string[];
}

interface PosRow {
  salesChannel: string;
  storeCode: string;
  siteCode?: string;
  storeName?: string;
  isActive?: boolean;
}

const BRAND_NAMES: Record<string, string> = {
  AD: "Adopt", ASD: "ASDceuticals", AT: "Athe", EM: "Embryolisse", LA: "Lador",
  NE: "Neutraderm", NOVE: "Novexpert", PH: "Phyto", PE: "Pestlo", FN: "Fleurance Nature", TA: "Talika",
  GD: "GD11", GE: "Geske", RF: "Rene Furterer", SAM: "SAMPAR", KL: "Klorane",
  BB: "Beauty Bliss", XP: "Xposome", EE: "elvis+elvin", A18: "Addmino18",
};

const DOOR_FALLBACK: Record<string, { initials: string; name: string }> = {
  "001": { initials: "KH", name: "Kornhill" },
  "002": { initials: "SK", name: "Skyline" },
  "006": { initials: "KB", name: "Kowloon Bay" },
  "007": { initials: "WP", name: "Whampoa" },
  "210": { initials: "YT", name: "Yau Tong" },
  "1106": { initials: "TS", name: "Times Square" },
  "1108": { initials: "FW", name: "Festival Walk" },
  "1112": { initials: "LP", name: "Langham Place" },
  "1128": { initials: "HC", name: "Harbour City" },
  "1131": { initials: "NTP", name: "New Town Plaza" },
  CWB: { initials: "CWB", name: "Causeway Bay" },
  KTK: { initials: "KTK", name: "Kai Tak" },
};


function siteKey(code: string): string {
  const trimmed = code.trim().toUpperCase();
  if (/^\d+$/.test(trimmed) && trimmed.length <= 3) return trimmed.padStart(3, "0");
  return trimmed;
}

function money(n: number): string {
  return `HK$${n.toLocaleString("en-HK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function units(n: number): string {
  return Number.isInteger(n) ? n.toLocaleString("en-HK") : n.toLocaleString("en-HK", { maximumFractionDigits: 2 });
}

function brandLabel(code: string): string {
  const name = BRAND_NAMES[code];
  return name && name !== code ? `${code} · ${name}` : code;
}

export default function ChannelSalesPage() {
  const [channel, setChannel] = useState<Channel>("AEON");
  const [month, setMonth] = useState("2026-10");
  const [door, setDoor] = useState("all");
  const [brand, setBrand] = useState("all");
  const [search, setSearch] = useState("");
  const { data: locations = [] } = useQuery<PosRow[]>({ queryKey: ["/api/pos-locations"] });
  const { data, isLoading, isError } = useQuery<Report>({
    queryKey: ["channel-reports", channel, month],
    queryFn: async () => {
      const res = await fetch(`/api/channel-reports?channel=${channel}&month=${month}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });

  const doors = useMemo(() => {
    const bySite = new Map<string, { key: string; siteCode: string; initials: string; name: string }>();
    for (const pos of locations) {
      if (channelKey(pos.salesChannel || "") !== channel || pos.isActive === false) continue;
      const site = (pos.siteCode || "").trim();
      if (!site) continue;
      const key = siteKey(site);
      bySite.set(key, { key, siteCode: site, initials: pos.storeCode, name: (pos.storeName || "").trim() });
    }
    const codes = new Set<string>([
      ...(data?.brandDoors ?? []).map(row => row.siteCode),
      ...(data?.skuLines ?? []).map(row => row.siteCode),
      ...(data?.motherDoors ?? []).map(row => row.siteCode),
    ]);
    for (const code of Array.from(codes)) {
      const key = siteKey(code);
      if (bySite.has(key)) continue;
      const known = DOOR_FALLBACK[key] ?? DOOR_FALLBACK[code];
      bySite.set(key, { key, siteCode: code, initials: known?.initials ?? code, name: known?.name ?? "" });
    }
    return Array.from(bySite.values()).sort((a, b) => a.initials.localeCompare(b.initials));
  }, [locations, channel, data]);

  const doorByKey = useMemo(() => new Map(doors.map(item => [item.key, item])), [doors]);
  const labelOf = (code: string) => {
    const door = doorByKey.get(siteKey(code));
    if (!door) return code;
    return door.name ? `${door.initials} ${door.name}` : door.initials;
  };

  const filteredLines = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (data?.skuLines ?? []).filter(line => {
      if (door !== "all" && siteKey(line.siteCode) !== door) return false;
      if (brand !== "all" && line.brandCode !== brand) return false;
      if (!needle) return true;
      return [line.name, line.sku, line.brandCode, BRAND_NAMES[line.brandCode] ?? "", line.siteCode, labelOf(line.siteCode)]
        .join(" ").toLowerCase().includes(needle);
    });
  }, [data, door, brand, search, doorByKey]);

  const brandRows = useMemo(() => {
    const codes = Array.from(new Set((data?.brandDoors ?? []).map(row => row.brandCode)));
    return codes.map(code => {
      const cells = (data?.brandDoors ?? []).filter(row => row.brandCode === code && (door === "all" || siteKey(row.siteCode) === door));
      const qty = cells.reduce((sum, row) => sum + row.qty, 0);
      const amount = cells.reduce((sum, row) => sum + row.amount, 0);
      return { code, cells, qty, amount };
    }).filter(row => row.qty !== 0 || row.amount !== 0).sort((a, b) => b.amount - a.amount);
  }, [data, door]);

  const doorsInTable = doors.filter(item => door === "all" ? (data?.brandDoors ?? []).some(row => siteKey(row.siteCode) === item.key) : item.key === door);
  const brands = Array.from(new Set((data?.brandDoors ?? []).map(row => row.brandCode))).sort();
  const totalQty = brandRows.reduce((sum, row) => sum + row.qty, 0);
  const totalAmount = brandRows.reduce((sum, row) => sum + row.amount, 0);

  return (
    <OfficePage>
      <OfficeHeader
        title="Product dynamics"
        description="Upload the channel reports on Monthly Actuals first. Come back here to see units and sales amount by channel, by door, and by product."
      />

      <ControlCard>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Month">
            <Input type="month" value={month} onChange={event => { setMonth(event.target.value); setDoor("all"); setBrand("all"); }} className={touchControl} />
          </Field>
          <Field label="Channel">
            <Select value={channel} onValueChange={value => { setChannel(value as Channel); setDoor("all"); setBrand("all"); }}>
              <SelectTrigger className={touchControl}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="AEON">AEON</SelectItem>
                <SelectItem value="LOGON">LOGON</SelectItem>
                <SelectItem value="SOGO">SOGO</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </div>
      </ControlCard>

      {isError && <p className="rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">The saved reports could not be loaded.</p>}
      {(data?.warnings ?? []).map(warning => (
        <p key={warning} className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{warning}</p>
      ))}

      {(data?.motherDoors?.length ?? 0) > 0 && (
        <div className="space-y-2">
          {data!.motherDoors.map(row => {
            const split = data!.splitDoors.find(item => siteKey(item.siteCode) === siteKey(row.siteCode));
            const gap = split ? split.amount - row.amount : null;
            return (
              <article key={row.siteCode} className="rounded-xl border border-border/80 bg-card p-3 shadow-2xs">
                <div className="font-semibold">{labelOf(row.siteCode)}</div>
                <div className="text-xs text-muted-foreground">{row.label}</div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-sm">
                  <div><div className="text-[11px] text-muted-foreground">Sales report</div><div className="tabular-nums font-medium">{money(row.amount)}</div></div>
                  <div><div className="text-[11px] text-muted-foreground">Adjusted file</div><div className="tabular-nums font-medium">{split ? money(split.amount) : "Not uploaded"}</div></div>
                  <div><div className="text-[11px] text-muted-foreground">Difference</div><div className="tabular-nums font-medium">{gap == null ? "—" : money(gap)}</div></div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {!isLoading && (data?.uploads.length ?? 0) === 0 && (
        <p className="text-sm text-muted-foreground">No report has been saved for {channel} in {month}.</p>
      )}

      {(data?.brandDoors.length ?? 0) > 0 && (
        <>
          <ControlCard>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <Field label="Door">
                <Select value={door} onValueChange={setDoor}>
                  <SelectTrigger className={touchControl}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All doors</SelectItem>
                    {doors.map(item => <SelectItem key={item.key} value={item.key}>{item.name ? `${item.initials} ${item.name}` : item.initials}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Brand">
                <Select value={brand} onValueChange={setBrand}>
                  <SelectTrigger className={touchControl}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All brands</SelectItem>
                    {brands.map(code => <SelectItem key={code} value={code}>{brandLabel(code)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Search" className="sm:col-span-2 lg:col-span-1">
                <Input value={search} onChange={event => setSearch(event.target.value)} placeholder="Product name or product code" className={touchControl} aria-label="Search products" />
              </Field>
            </div>
          </ControlCard>
          <StatGrid>
            <Stat label="Units" value={units(totalQty)} hint="Brand grid" />
            <Stat label="Sales amount" value={money(totalAmount)} />
          </StatGrid>
          <Tabs defaultValue="brand">
            <div className="overflow-x-auto">
              <TabsList className="inline-flex h-auto w-max justify-start gap-1 rounded-xl bg-muted/60 p-1">
                <TabsTrigger value="brand" className="min-h-10 shrink-0 rounded-lg px-3">By brand and door</TabsTrigger>
                <TabsTrigger value="product" className="min-h-10 shrink-0 rounded-lg px-3">By product</TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value="brand" className="mt-4 space-y-2">
              <div className="space-y-2 lg:hidden">
                {brandRows.map(row => (
                  <article key={row.code} className="rounded-xl border border-border/80 bg-card p-3 shadow-2xs">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="font-semibold">{brandLabel(row.code)}</h3>
                      <div className="text-right text-sm tabular-nums">
                        <div className="font-medium">{units(row.qty)}</div>
                        <div className="text-xs text-muted-foreground">{money(row.amount)}</div>
                      </div>
                    </div>
                    <div className="mt-2 divide-y">
                      {doorsInTable.map(item => {
                        const cell = row.cells.find(entry => siteKey(entry.siteCode) === item.key);
                        return (
                          <div key={item.key} className="flex items-center justify-between gap-3 py-2 text-sm">
                            <div>
                              <div className="font-medium">{item.initials}</div>
                              <div className="text-xs text-muted-foreground">{item.name || item.siteCode}</div>
                            </div>
                            {cell ? (
                              <div className="text-right tabular-nums">
                                <div>{cell.qty ? units(cell.qty) : "—"}</div>
                                <div className="text-xs text-muted-foreground">{money(cell.amount)}</div>
                              </div>
                            ) : <span className="text-muted-foreground">—</span>}
                          </div>
                        );
                      })}
                    </div>
                  </article>
                ))}
              </div>
              <div className="hidden lg:block overflow-x-auto rounded-xl border border-border/80">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="text-left p-2">Brand</th>
                      {doorsInTable.map(item => <th key={item.key} className="text-right p-2">{item.initials}<div className="font-normal text-muted-foreground">{item.siteCode}</div></th>)}
                      <th className="text-right p-2">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {brandRows.map(row => (
                      <tr key={row.code} className="border-t">
                        <td className="p-2 whitespace-nowrap">{brandLabel(row.code)}</td>
                        {doorsInTable.map(item => {
                          const cell = row.cells.find(entry => siteKey(entry.siteCode) === item.key);
                          return (
                            <td key={item.key} className="p-2 text-right tabular-nums">
                              {cell ? <><div>{cell.qty ? units(cell.qty) : "—"}</div><div className="text-xs text-muted-foreground">{money(cell.amount)}</div></> : <span className="text-muted-foreground">—</span>}
                            </td>
                          );
                        })}
                        <td className="p-2 text-right tabular-nums">
                          <div className="font-medium">{units(row.qty)}</div>
                          <div className="text-xs text-muted-foreground">{money(row.amount)}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">The amount is the figure for brand targets. Units on this grid are only from lines that name a product. The adjusted workbook adds the rest of the amount. Open By product to see units from both files.</p>
            </TabsContent>
            <TabsContent value="product" className="mt-4">
              <p className="text-xs text-muted-foreground mb-2">
                Product amounts from the adjusted workbook are before that invoice’s discount is shared across brands. The brand grid above is the figure to use for targets. {filteredLines.length} rows.
              </p>
              <div className="space-y-2 md:hidden">
                {filteredLines.slice(0, 400).map((line, index) => (
                  <article key={`${line.siteCode}-${line.sku}-${line.name}-${index}`} className="rounded-xl border border-border/80 bg-card p-3 shadow-2xs">
                    <div className="font-medium">{line.name || "—"}</div>
                    <div className="text-xs text-muted-foreground">{labelOf(line.siteCode)} · {BRAND_NAMES[line.brandCode] ?? line.brandCode}</div>
                    <div className="mt-2 flex items-end justify-between text-sm">
                      <span className="font-mono text-xs">{line.sku || "—"}</span>
                      <span className="text-right tabular-nums">
                        <span className="font-medium">{units(line.qty)}</span>
                        <span className="block text-xs text-muted-foreground">{money(line.amount)}</span>
                      </span>
                    </div>
                  </article>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto rounded-xl border border-border/80 max-h-[32rem]">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 sticky top-0">
                    <tr>
                      <th className="text-left p-2">Door</th>
                      <th className="text-left p-2">Brand</th>
                      <th className="text-left p-2">Product</th>
                      <th className="text-left p-2">Code</th>
                      <th className="text-right p-2">Units</th>
                      <th className="text-right p-2">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLines.slice(0, 400).map((line, index) => (
                      <tr key={`${line.siteCode}-${line.sku}-${line.name}-${index}`} className="border-t">
                        <td className="p-2 whitespace-nowrap">{labelOf(line.siteCode)}</td>
                        <td className="p-2 whitespace-nowrap">{BRAND_NAMES[line.brandCode] ?? line.brandCode}</td>
                        <td className="p-2">{line.name || "—"}</td>
                        <td className="p-2 font-mono text-xs">{line.sku || "—"}</td>
                        <td className="p-2 text-right tabular-nums">{units(line.qty)}</td>
                        <td className="p-2 text-right tabular-nums">{money(line.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {filteredLines.length > 400 && <p className="text-xs text-muted-foreground mt-2">Showing the first 400 rows. Use the door, brand, or search to narrow the list.</p>}
            </TabsContent>
          </Tabs>
        </>
      )}
    </OfficePage>
  );
}
