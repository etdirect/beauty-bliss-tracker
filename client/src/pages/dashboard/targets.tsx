import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatHk, hkMonth, previousMonths } from "@shared/hkTime";
import { median } from "@shared/commission";
import { ControlCard, Field, OfficeHeader, OfficePage, Stat, StatGrid, StickyActions, touchControl } from "@/components/office/page-shell";

type OverviewBrand = { brandId: string; name: string; initials: string; final: number };
type OverviewStore = {
  counterId: string;
  code: string;
  name: string;
  channel: string;
  confirmed: boolean;
  saved: boolean;
  median: number;
  starting: number;
  final: number;
  priority: OverviewBrand[];
  other: OverviewBrand[];
};

function brandColumns(stores: OverviewStore[], key: "priority" | "other") {
  const brands = new Map<string, OverviewBrand>();
  for (const store of stores) {
    for (const brand of store[key]) brands.set(brand.brandId, brand);
  }
  return Array.from(brands.values()).sort((a, b) => (a.initials || a.name).localeCompare(b.initials || b.name));
}

function storeShort(store: OverviewStore) {
  const channel = (store.channel || "").toUpperCase();
  const prefix = channel.startsWith("LOG") ? "LOG" : channel.startsWith("SOG") ? "SOG" : channel.startsWith("AEO") ? "AEO" : channel.slice(0, 3);
  const shop = store.code === "AEON" ? "KH/SK" : store.code;
  return `${prefix}-${shop}`;
}

function confirmClass(confirmed: boolean) {
  return confirmed
    ? "bg-emerald-100 text-emerald-950 dark:bg-emerald-400/25 dark:text-emerald-50"
    : "bg-amber-100 text-amber-950 dark:bg-amber-400/25 dark:text-amber-50";
}

function statusLabel(store: OverviewStore) {
  if (store.confirmed) return "Confirmed";
  if (store.saved) return "Draft";
  return "Not set";
}

function AllStoresBoard({ stores, onOpen }: { stores: OverviewStore[]; onOpen: (counterId: string) => void }) {
  const priority = brandColumns(stores, "priority");
  const other = brandColumns(stores, "other");
  const amount = (list: OverviewBrand[], brandId: string) => list.find(brand => brand.brandId === brandId)?.final;
  const sumBrand = (key: "priority" | "other", brandId: string) => stores.reduce((sum, store) => sum + (amount(store[key], brandId) ?? 0), 0);
  const groups = [
    { title: "Priority brands", brands: priority, key: "priority" as const },
    { title: "Non-priority brands", brands: other, key: "other" as const },
  ];
  return (
    <div className="overflow-x-auto rounded-xl border border-border/80">
      <table className="w-full text-sm">
        <thead className="bg-muted/50">
          <tr>
            <th rowSpan={2} className="sticky left-0 z-10 bg-muted/50 text-left p-2">Store</th>
            <th rowSpan={2} className="text-left p-2">Status</th>
            <th rowSpan={2} className="text-right p-2">Median</th>
            <th rowSpan={2} className="text-right p-2">Starting target</th>
            <th rowSpan={2} className="text-right p-2 border-l">Store target</th>
            {groups.map(group => (
              <th key={group.title} colSpan={Math.max(1, group.brands.length)} className="text-center p-2 border-l">{group.title}</th>
            ))}
          </tr>
          <tr>
            {groups.map(group => group.brands.length === 0
              ? <th key={group.title} className="text-right p-2 border-l text-muted-foreground font-normal">None</th>
              : group.brands.map((brand, index) => (
                <th key={brand.brandId} title={brand.name} className={`text-right p-2 whitespace-nowrap ${index === 0 ? "border-l" : ""}`}>{brand.initials || brand.name}</th>
              )))}
          </tr>
        </thead>
        <tbody>
          {stores.map(store => (
            <tr key={store.counterId} className="border-t">
              <td className="sticky left-0 z-10 bg-card p-2">
                <button type="button" title={store.name} className="text-left font-medium underline-offset-2 hover:underline" onClick={() => onOpen(store.counterId)}>
                  {storeShort(store)}
                </button>
              </td>
              <td className="p-2">
                <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${confirmClass(store.confirmed)}`}>{statusLabel(store)}</span>
              </td>
              <td className="p-2 text-right tabular-nums">{formatHk(store.median)}</td>
              <td className="p-2 text-right tabular-nums">{formatHk(store.starting)}</td>
              <td className={`p-2 text-right tabular-nums border-l font-medium ${confirmClass(store.confirmed)}`}>{formatHk(store.final)}</td>
              {groups.map(group => group.brands.length === 0
                ? <td key={group.title} className="p-2 border-l text-muted-foreground">—</td>
                : group.brands.map((brand, index) => {
                  const value = amount(store[group.key], brand.brandId);
                  const edge = index === 0 ? "border-l" : "";
                  if (value == null) return <td key={brand.brandId} className={`p-2 text-right text-muted-foreground ${edge}`}>—</td>;
                  return <td key={brand.brandId} className={`p-2 text-right tabular-nums ${edge} ${confirmClass(store.confirmed)}`}>{formatHk(value)}</td>;
                }))}
            </tr>
          ))}
          {stores.length === 0 && (
            <tr><td colSpan={6} className="p-2 text-muted-foreground">No stores yet.</td></tr>
          )}
          {stores.length > 0 && (
            <tr className="border-t bg-muted/30 font-semibold">
              <td className="sticky left-0 z-10 bg-muted/30 p-2">All stores</td>
              <td />
              <td />
              <td className="p-2 text-right tabular-nums">{formatHk(stores.reduce((sum, store) => sum + store.starting, 0))}</td>
              <td className="p-2 text-right tabular-nums border-l">{formatHk(stores.reduce((sum, store) => sum + store.final, 0))}</td>
              {groups.map(group => group.brands.length === 0
                ? <td key={group.title} className="border-l" />
                : group.brands.map((brand, index) => (
                  <td key={brand.brandId} className={`p-2 text-right tabular-nums ${index === 0 ? "border-l" : ""}`}>{formatHk(sumBrand(group.key, brand.brandId))}</td>
                )))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function stripAmount(value: string) {
  return value.replace(/,/g, "").trim();
}

function parseAmount(value: string | undefined) {
  const cleaned = stripAmount(value ?? "");
  if (cleaned === "" || Number.isNaN(Number(cleaned))) return null;
  return Number(cleaned);
}

function formatAmountInput(value: string) {
  const cleaned = stripAmount(value);
  if (cleaned === "") return "";
  if (!/^\d*\.?\d*$/.test(cleaned)) return value;
  const [whole, fraction] = cleaned.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction != null ? `${grouped}.${fraction}` : grouped;
}

function brandFinal(starting: number, allMultiplier: number, multiplier: string, amount: string) {
  const typed = parseAmount(amount);
  if (typed != null) return typed;
  const brandMul = Number(multiplier);
  const allMul = Number(allMultiplier);
  return starting * (Number.isFinite(allMul) ? allMul : 1) * (Number.isFinite(brandMul) ? brandMul : 1);
}

function typedAmount(value: string | undefined) {
  return parseAmount(value);
}

type OverwriteAsk =
  | { kind: "store"; publish: boolean }
  | { kind: "brand" };

export default function TargetsPage() {
  const { toast } = useToast();
  const [month, setMonth] = useState(hkMonth());
  const [counterId, setCounterId] = useState("");
  const [monthCount, setMonthCount] = useState("3");
  const [fromMonth, setFromMonth] = useState("");
  const [toMonth, setToMonth] = useState("");
  const [allAdj, setAllAdj] = useState("1");
  const [brandAdj, setBrandAdj] = useState<Record<string, string>>({});
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [seededKey, setSeededKey] = useState("");
  const [doorKey, setDoorKey] = useState("");
  const [brandId, setBrandId] = useState("");
  const [doorAmounts, setDoorAmounts] = useState<Record<string, string>>({});
  const [overwriteAsk, setOverwriteAsk] = useState<OverwriteAsk | null>(null);
  const [overwriteAck, setOverwriteAck] = useState(false);
  const historyMonths = useMemo(() => {
    if (/^\d{4}-\d{2}$/.test(fromMonth) && /^\d{4}-\d{2}$/.test(toMonth) && fromMonth <= toMonth) {
      const out: string[] = [];
      let cursor = fromMonth;
      while (cursor <= toMonth && out.length < 24) {
        out.push(cursor);
        const [y, m] = cursor.split("-").map(Number);
        const next = new Date(Date.UTC(y, m, 1));
        cursor = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
      }
      return out;
    }
    return previousMonths(month, Math.min(24, Math.max(1, Number(monthCount) || 3)));
  }, [month, monthCount, fromMonth, toMonth]);
  const doorMonths = useMemo(() => Array.from(new Set([month, ...historyMonths])), [month, historyMonths]);
  const { data: counters = [] } = useQuery<any[]>({ queryKey: ["/api/commission/counters"] });
  const { data: brands = [] } = useQuery<any[]>({ queryKey: ["/api/brands"] });
  const { data: reportDoors = [] } = useQuery<any[]>({
    queryKey: ["channel-doors", doorMonths.join(",")],
    queryFn: async () => {
      const params = new URLSearchParams({ month: doorMonths[0], months: doorMonths.join(",") });
      const res = await fetch(`/api/channel-reports/doors?${params}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });
  const counter = counters.find(c => c.id === counterId) ?? counters[0];
  const activeId = counter?.id ?? "";
  useEffect(() => {
    if (doorKey || reportDoors.length === 0) {
      if (!counterId && counters[0] && reportDoors.length === 0) setCounterId(counters[0].id);
      return;
    }
    const first = reportDoors.find((door: any) => door.counterId) ?? reportDoors[0];
    setDoorKey(`${first.channel}|${first.siteCode}`);
    if (first.counterId) setCounterId(first.counterId);
  }, [reportDoors, counters, doorKey, counterId]);

  const { data } = useQuery<any>({
    queryKey: ["commission-targets", month, activeId, historyMonths.join(",")],
    enabled: !!activeId,
    queryFn: async () => {
      const params = new URLSearchParams({ month, counterId: activeId, months: monthCount });
      if (fromMonth && toMonth) {
        params.set("from", fromMonth);
        params.set("to", toMonth);
      }
      const res = await fetch(`/api/commission/targets?${params}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });

  useEffect(() => {
    if (!data?.ref) return;
    setAllAdj(String(data.allAdj ?? 1));
    const nextAdj: Record<string, string> = {};
    const nextAmt: Record<string, string> = {};
    for (const row of data.ref.rows ?? []) {
      nextAdj[row.brandId] = String(data.brandAdjustments?.[row.brandId] ?? 1);
      const manual = data.manualAmounts?.[row.brandId];
      nextAmt[row.brandId] = manual == null ? "" : formatAmountInput(String(manual));
    }
    setBrandAdj(nextAdj);
    setAmounts(nextAmt);
    setSeededKey(`${month}|${activeId}`);
  }, [data, month, activeId]);

  const rows = data?.ref?.rows ?? [];
  const priorityRows = rows.filter((r: any) => r.priority);
  const otherRows = rows.filter((r: any) => !r.priority);
  const allMultiplier = Number(allAdj);
  const liveFinal = (row: any) => {
    const built = data?.built?.brands?.find((b: any) => b.brandId === row.brandId);
    const starting = row.priority ? (built?.startingTarget ?? 0) : row.median;
    return { starting, final: brandFinal(starting, Number.isFinite(allMultiplier) ? allMultiplier : 1, brandAdj[row.brandId] ?? "1", amounts[row.brandId] ?? "") };
  };
  const liveCounter = rows.reduce((sum: number, row: any) => sum + liveFinal(row).final, 0);

  const save = useMutation({
    mutationFn: async (publish: boolean) => {
      const adjustments: Record<string, number> = {};
      const manualAmounts: Record<string, string> = {};
      for (const row of rows) {
        adjustments[row.brandId] = Number(brandAdj[row.brandId] || 1);
        const typed = parseAmount(amounts[row.brandId]);
        manualAmounts[row.brandId] = typed == null ? "" : String(typed);
      }
      const res = await apiRequest("PUT", "/api/commission/targets", {
        counterId: activeId,
        month,
        publish,
        allBrandsAdjustment: Number.isFinite(allMultiplier) ? allMultiplier : 1,
        brandAdjustments: adjustments,
        manualAmounts,
        historyMonths,
      });
      return res.json();
    },
    onSuccess: (body: any) => {
      queryClient.invalidateQueries({ queryKey: ["commission-targets"] });
      queryClient.invalidateQueries({ queryKey: ["commission-targets-overview"] });
      toast({ title: body?.belowMinimum ? "Saved. The counter target is below the minimum." : "Targets saved" });
    },
    onError: (err: Error) => toast({ title: "Could not save", description: err.message, variant: "destructive" }),
  });

  const savedManuals = (data?.manualAmounts ?? {}) as Record<string, number | null>;
  const clearedTyped = rows.filter((row: any) => savedManuals[row.brandId] != null && typedAmount(amounts[row.brandId]) == null);
  const storeHasSaved = !!data?.saved;

  const askStoreSave = (publish: boolean) => {
    if (storeHasSaved) {
      setOverwriteAck(false);
      setOverwriteAsk({ kind: "store", publish });
      return;
    }
    save.mutate(publish);
  };

  const { data: byBrand, isFetching: brandLoading } = useQuery<any>({
    queryKey: ["commission-targets-by-brand", month, brandId, historyMonths.join(",")],
    enabled: !!brandId,
    queryFn: async () => {
      const params = new URLSearchParams({ month, brandId, months: monthCount });
      if (fromMonth && toMonth) {
        params.set("from", fromMonth);
        params.set("to", toMonth);
      }
      const res = await fetch(`/api/commission/targets/by-brand?${params}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });

  useEffect(() => { setDoorAmounts({}); }, [brandId, month, historyMonths.join(",")]);

  const brandRows = byBrand?.rows ?? [];
  const typedStores = () => {
    const stores: { counterId: string; amount: number }[] = [];
    const seen = new Set<string>();
    for (const row of brandRows) {
      if (!row.canEdit || !row.counterId || seen.has(row.counterId)) continue;
      const typed = stripAmount(doorAmounts[row.counterId] ?? "");
      if (typed === "") continue;
      const amount = parseAmount(doorAmounts[row.counterId]);
      if (amount == null || amount < 0) return null;
      seen.add(row.counterId);
      stores.push({ counterId: row.counterId, amount });
    }
    return stores;
  };

  const saveBrand = useMutation({
    mutationFn: async () => {
      const stores = typedStores();
      if (!stores || stores.length === 0) throw new Error("Type an amount for at least one store.");
      const res = await apiRequest("PUT", "/api/commission/targets/by-brand", {
        brandId,
        month,
        historyMonths,
        stores,
      });
      return res.json();
    },
    onSuccess: (body: any) => {
      queryClient.invalidateQueries({ queryKey: ["commission-targets"] });
      queryClient.invalidateQueries({ queryKey: ["commission-targets-overview"] });
      queryClient.invalidateQueries({ queryKey: ["commission-targets-by-brand"] });
      const skipped = (body?.skipped ?? []).map((row: any) => row.name).filter(Boolean);
      toast({
        title: "Brand targets saved",
        description: skipped.length > 0 ? `Left unchanged: ${skipped.join(", ")}` : undefined,
      });
      setDoorAmounts({});
    },
    onError: (err: Error) => toast({ title: "Could not save", description: err.message, variant: "destructive" }),
  });

  const askBrandSave = () => {
    const stores = typedStores();
    if (!stores || stores.length === 0) {
      saveBrand.mutate();
      return;
    }
    const wouldOverwrite = stores.some(store => brandRows.some((row: any) => row.counterId === store.counterId && row.savedTarget != null));
    if (wouldOverwrite) {
      setOverwriteAck(false);
      setOverwriteAsk({ kind: "brand" });
      return;
    }
    saveBrand.mutate();
  };

  const setPriority = useMutation({
    mutationFn: async ({ brandId, isPriority }: { brandId: string; isPriority: boolean }) => {
      const shops = (counter?.members ?? []).filter((m: any) => m.posId);
      await Promise.all(shops.map((m: any) => apiRequest("PUT", "/api/commission/priority", { brandId, posId: m.posId, isPriority })));
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["commission-targets"] }),
    onError: (err: Error) => toast({ title: "Could not update priority", description: err.message, variant: "destructive" }),
  });

  const monthSource = (index: number) => data?.ref?.monthSources?.[index] === "actual" ? "actual" : "entered";
  const monthClass = (index: number) => monthSource(index) === "actual"
    ? "bg-amber-100 text-amber-950 dark:bg-amber-400/25 dark:text-amber-50"
    : "bg-sky-100 text-sky-950 dark:bg-sky-400/25 dark:text-sky-50";
  const renderRows = (list: any[], title: string) => (
    <>
      <tr className="bg-muted/70">
        <td colSpan={8 + (data?.ref?.months?.length ?? 0)} className="p-2 text-xs font-semibold uppercase tracking-wide">{title}</td>
      </tr>
      {list.map((row: any) => {
        const figures = liveFinal(row);
        const prev = data?.prev?.find?.((p: any) => p.brandId === row.brandId && p.status === "published");
        return (
          <tr key={row.brandId} className="border-t">
            <td className="p-2">
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={!!row.priority}
                  onCheckedChange={checked => setPriority.mutate({ brandId: row.brandId, isPriority: !!checked })}
                />
                <span>{row.name}</span>
              </label>
            </td>
            {row.months.map((n: number, i: number) => <td key={i} className={`p-2 text-right tabular-nums ${monthClass(i)}`}>{formatHk(n)}</td>)}
            <td className="p-2 text-right tabular-nums">{formatHk(row.median)}</td>
            <td className="p-2 text-right tabular-nums">{formatHk(figures.starting)}</td>
            <td className="p-2 text-right">
              <Input className="h-8 w-20 ml-auto text-right" value={brandAdj[row.brandId] ?? "1"} onChange={e => setBrandAdj(prevMap => ({ ...prevMap, [row.brandId]: e.target.value }))} />
            </td>
            <td className="p-2 text-right">
              <Input className="h-8 w-28 ml-auto text-right tabular-nums" inputMode="decimal" placeholder="Optional" value={amounts[row.brandId] ?? ""} onChange={e => setAmounts(prevMap => ({ ...prevMap, [row.brandId]: formatAmountInput(e.target.value) }))} />
            </td>
            <td className="p-2 text-right tabular-nums">{formatHk(figures.final)}</td>
            <td className="p-2 text-right tabular-nums">{prev ? formatHk(prev.finalTarget) : "—"}</td>
          </tr>
        );
      })}
      {list.length === 0 && (
        <tr><td colSpan={8} className="p-2 text-muted-foreground">None</td></tr>
      )}
      {list.length > 0 && (() => {
        const monthCount = data?.ref?.months?.length ?? 0;
        const monthSums = Array.from({ length: monthCount }, (_, i) => list.reduce((sum: number, row: any) => sum + (row.months[i] ?? 0), 0));
        const startingSum = list.reduce((sum: number, row: any) => sum + liveFinal(row).starting, 0);
        const finalSum = list.reduce((sum: number, row: any) => sum + liveFinal(row).final, 0);
        return (
          <tr className="border-t bg-muted/30 font-semibold">
            <td className="p-2">Subtotal</td>
            {monthSums.map((n, i) => <td key={i} className={`p-2 text-right tabular-nums ${monthClass(i)}`}>{formatHk(n)}</td>)}
            <td className="p-2 text-right tabular-nums">{formatHk(median(monthSums))}</td>
            <td className="p-2 text-right tabular-nums">{formatHk(startingSum)}</td>
            <td />
            <td />
            <td className="p-2 text-right tabular-nums">{formatHk(finalSum)}</td>
            <td />
          </tr>
        );
      })()}
    </>
  );

  const { data: overview, isFetching: overviewLoading, isError: overviewError } = useQuery<{ stores: OverviewStore[] }>({
    queryKey: ["commission-targets-overview", month, historyMonths.join(",")],
    queryFn: async () => {
      const params = new URLSearchParams({ month, months: monthCount });
      if (fromMonth && toMonth) {
        params.set("from", fromMonth);
        params.set("to", toMonth);
      }
      const res = await fetch(`/api/commission/targets/overview?${params}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });

  const openStore = (id: string) => {
    const door = reportDoors.find((item: any) => item.counterId === id);
    if (door) setDoorKey(`${door.channel}|${door.siteCode}`);
    setCounterId(id);
    document.getElementById("store-target-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const readyStores = typedStores();

  const brandCards = (list: any[], title: string) => (
    <section className="space-y-2 lg:hidden">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {list.length === 0 && <p className="text-sm text-muted-foreground">None</p>}
      {list.map((row: any) => {
        const figures = liveFinal(row);
        const prev = data?.prev?.find?.((p: any) => p.brandId === row.brandId && p.status === "published");
        return (
          <article key={row.brandId} className="rounded-xl border border-border/80 bg-card p-3 space-y-3 shadow-2xs">
            <label className="flex items-center gap-3 min-h-11">
              <Checkbox
                className="h-5 w-5"
                checked={!!row.priority}
                onCheckedChange={checked => setPriority.mutate({ brandId: row.brandId, isPriority: !!checked })}
              />
              <span className="font-semibold">{row.name}</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              {row.months.map((n: number, i: number) => (
                <div key={i} className={`rounded-lg px-2 py-1.5 text-sm ${monthClass(i)}`}>
                  <div className="text-[11px] opacity-80">{data?.ref?.months?.[i]}</div>
                  <div className="font-medium tabular-nums">{formatHk(n)}</div>
                </div>
              ))}
              <div className="rounded-lg bg-muted/50 px-2 py-1.5 text-sm">
                <div className="text-[11px] text-muted-foreground">Median</div>
                <div className="font-medium tabular-nums">{formatHk(row.median)}</div>
              </div>
              <div className="rounded-lg bg-muted/50 px-2 py-1.5 text-sm">
                <div className="text-[11px] text-muted-foreground">Starting</div>
                <div className="font-medium tabular-nums">{formatHk(figures.starting)}</div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Multiplier">
                <Input className={`${touchControl} text-right tabular-nums`} value={brandAdj[row.brandId] ?? "1"} onChange={e => setBrandAdj(prevMap => ({ ...prevMap, [row.brandId]: e.target.value }))} />
              </Field>
              <Field label="Amount">
                <Input className={`${touchControl} text-right tabular-nums`} inputMode="decimal" placeholder="Optional" value={amounts[row.brandId] ?? ""} onChange={e => setAmounts(prevMap => ({ ...prevMap, [row.brandId]: formatAmountInput(e.target.value) }))} />
              </Field>
            </div>
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-muted-foreground">Final</span>
              <span className="font-semibold tabular-nums">{formatHk(figures.final)}</span>
            </div>
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-muted-foreground">Previous</span>
              <span className="tabular-nums">{prev ? formatHk(prev.finalTarget) : "—"}</span>
            </div>
          </article>
        );
      })}
    </section>
  );

  return (
    <OfficePage>
      <OfficeHeader
        title="Target setting"
        description="Tick a brand to make it a priority brand. A multiplier of 1.2 raises the final by 20%. If you type an amount, that amount is the final."
      />
      <ControlCard>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Target month">
            <Input type="month" value={month} onChange={e => setMonth(e.target.value)} className={touchControl} />
          </Field>
          <Field label="Store">
            <Select
              value={reportDoors.length ? doorKey : activeId}
              onValueChange={value => {
                if (!reportDoors.length) { setCounterId(value); return; }
                setDoorKey(value);
                const door = reportDoors.find((item: any) => `${item.channel}|${item.siteCode}` === value);
                setCounterId(door?.counterId ?? "");
              }}
            >
              <SelectTrigger className={touchControl}><SelectValue placeholder="Store" /></SelectTrigger>
              <SelectContent>
                {reportDoors.length === 0 && counters.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                {["LOGON", "SOGO", "AEON"].map(channel => {
                  const group = reportDoors.filter((door: any) => door.channel === channel);
                  if (group.length === 0) return null;
                  return (
                    <SelectGroup key={channel}>
                      <SelectLabel>{channel}</SelectLabel>
                      {group.map((door: any) => (
                        <SelectItem key={`${door.channel}|${door.siteCode}`} value={`${door.channel}|${door.siteCode}`}>
                          {`${door.initials} | ${door.siteCode} | ${door.name || door.initials}`}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  );
                })}
              </SelectContent>
            </Select>
          </Field>
          <Field label="How many months">
            <Select value={monthCount} onValueChange={setMonthCount}>
              <SelectTrigger className={touchControl}><SelectValue /></SelectTrigger>
              <SelectContent>
                {["1", "3", "6", "12"].map(n => <SelectItem key={n} value={n}>{n}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="All-brand multiplier">
            <Input className={`${touchControl} tabular-nums`} inputMode="decimal" value={allAdj} onChange={e => setAllAdj(e.target.value)} />
          </Field>
          <Field label="Or from">
            <Input type="month" value={fromMonth} onChange={e => setFromMonth(e.target.value)} className={touchControl} />
          </Field>
          <Field label="To">
            <Input type="month" value={toMonth} onChange={e => setToMonth(e.target.value)} className={touchControl} />
          </Field>
        </div>
        {reportDoors.length > 0 && doorKey && !reportDoors.find((door: any) => `${door.channel}|${door.siteCode}` === doorKey)?.counterId && (
          <p className="mt-3 text-xs text-muted-foreground">This store is in the sales reports. Brand targets are set on the stores that belong to a commission counter.</p>
        )}
      </ControlCard>

      <div id="store-target-editor" className="scroll-mt-4 space-y-4">
      {data?.ref && (
        <>
          <StatGrid>
            <Stat label="Counter median" value={formatHk(data.ref.counterMedian)} />
            <Stat label="Starting target" value={formatHk(data.starting)} />
            <Stat label="Final counter target" value={formatHk(liveCounter)} warn={!!counter && liveCounter < counter.minTarget} />
            <Stat
              label="Versus last month"
              value={data.lastMonthSales > 0 ? `${Math.round((liveCounter / data.lastMonthSales) * 100)}%` : "—"}
              hint={data.lastMonthSales > 0
                ? `${data.lastMonth} ${data.lastMonthBasis === "actual" ? "actual" : "typed sales"} (${formatHk(data.lastMonthSales)})`
                : `No sales recorded for ${data.lastMonth ?? "last month"}`}
            />
          </StatGrid>
          {counter && liveCounter < counter.minTarget && <p className="text-sm text-amber-700">This is below the minimum target. You can still save it.</p>}
          {data.built?.poolNegative && <p className="text-sm text-amber-700">The priority pool is negative, so this cannot be published yet.</p>}
        </>
      )}

      <div className="flex flex-col gap-2 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
        <span className="inline-flex items-center gap-2"><span className="inline-block h-3 w-6 rounded-sm bg-amber-100 dark:bg-amber-400/40" /> Actual sales from the channel report</span>
        <span className="inline-flex items-center gap-2"><span className="inline-block h-3 w-6 rounded-sm bg-sky-100 dark:bg-sky-400/40" /> Sales the BA typed</span>
      </div>
      <div className="space-y-4 lg:hidden">
        {brandCards(priorityRows, "Priority brands")}
        {brandCards(otherRows, "Non-priority brands")}
      </div>
      <div className="hidden lg:block overflow-x-auto rounded-xl border border-border/80">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th className="text-left p-2">Brand</th>
              {(data?.ref?.months ?? []).map((m: string, i: number) => <th key={m} className={`text-right p-2 ${monthClass(i)}`}>{m}</th>)}
              <th className="text-right p-2">Median</th>
              <th className="text-right p-2">Starting</th>
              <th className="text-right p-2">Multiplier</th>
              <th className="text-right p-2">Amount</th>
              <th className="text-right p-2">Final</th>
              <th className="text-right p-2">Previous</th>
            </tr>
          </thead>
          <tbody>
            {renderRows(priorityRows, "Priority brands")}
            {renderRows(otherRows, "Non-priority brands")}
          </tbody>
        </table>
      </div>
      <StickyActions>
        <Button className="h-11 sm:h-9" variant="outline" onClick={() => askStoreSave(false)} disabled={data?.status === "locked" || save.isPending || seededKey !== `${month}|${activeId}`}>Save draft</Button>
        <Button className="h-11 sm:h-9" onClick={() => askStoreSave(true)} disabled={data?.status === "locked" || save.isPending || data?.built?.poolNegative || seededKey !== `${month}|${activeId}`}>Publish</Button>
      </StickyActions>
      </div>

      <section className="space-y-3">
        <OfficeHeader
          level={3}
          title="Every store"
          description="Green numbers are confirmed. Amber numbers are not confirmed yet. Click a store code to edit it in the table above. Median is recent sales. Starting target is the floor this store begins from."
        />
        <div className="flex flex-col gap-2 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
          <span className="inline-flex items-center gap-2"><span className="inline-block h-3 w-6 rounded-sm bg-emerald-100 dark:bg-emerald-400/40" /> Confirmed</span>
          <span className="inline-flex items-center gap-2"><span className="inline-block h-3 w-6 rounded-sm bg-amber-100 dark:bg-amber-400/40" /> Draft or not set</span>
        </div>
        {overviewLoading && !overview && <p className="text-sm text-muted-foreground">Loading every store…</p>}
        {overviewError && <p className="text-sm text-amber-700">The store table could not be loaded.</p>}
        {overview && <AllStoresBoard stores={overview.stores ?? []} onOpen={openStore} />}
      </section>

      <div className="space-y-3 border-t pt-4">
        <OfficeHeader
          level={3}
          title="One brand, every store"
          description="Pick a brand to see its sales at each store. Type a monthly amount and save. A blank box leaves that store as it is. Other brands are not changed."
        />
        <Field label="Brand" className="max-w-md">
          <Select value={brandId || undefined} onValueChange={setBrandId}>
            <SelectTrigger className={touchControl}><SelectValue placeholder="Choose a brand" /></SelectTrigger>
            <SelectContent>
              {brands.filter((brand: any) => brand.isActive !== false).sort((a: any, b: any) => a.name.localeCompare(b.name)).map((brand: any) => (
                <SelectItem key={brand.id} value={brand.id}>{brand.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {brandId && brandRows.some((row: any) => row.reason === "no-counter") && (
          <p className="text-xs text-muted-foreground">Stores without a commission counter show sales only. Their amount box stays off.</p>
        )}
        {brandId && (
          <div className="space-y-2 lg:hidden">
            {brandRows.map((row: any) => {
              const shares = row.counterId && brandRows.filter((item: any) => item.counterId === row.counterId).length > 1;
              const amountLabel = row.reason === "locked" ? "Month locked" : row.reason === "not-on-door" ? "Brand is not on this store" : "Sales only";
              return (
                <article key={`${row.channel}|${row.siteCode}`} className="rounded-xl border border-border/80 bg-card p-3 space-y-3 shadow-2xs">
                  <div>
                    <div className="font-semibold">{row.channel} · {row.initials}</div>
                    <div className="text-sm text-muted-foreground">{row.siteCode} · {row.name || row.initials}</div>
                    {shares && <div className="text-xs text-muted-foreground">Shares one target with the other doors on this counter.</div>}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {row.months.map((n: number, i: number) => (
                      <div key={i} className={`rounded-lg px-2 py-1.5 text-sm ${row.monthSources?.[i] === "actual" ? "bg-amber-100 text-amber-950 dark:bg-amber-400/25 dark:text-amber-50" : "bg-sky-100 text-sky-950 dark:bg-sky-400/25 dark:text-sky-50"}`}>
                        <div className="text-[11px] opacity-80">{byBrand?.months?.[i]}</div>
                        <div className="font-medium tabular-nums">{formatHk(n)}</div>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-between text-sm"><span className="text-muted-foreground">Median</span><span className="tabular-nums">{formatHk(row.median)}</span></div>
                  <div className="flex justify-between text-sm"><span className="text-muted-foreground">Saved target</span><span className="tabular-nums">{row.savedTarget == null ? "—" : formatHk(row.savedTarget)}</span></div>
                  <Field label="Amount">
                    <Input
                      className={`${touchControl} text-right tabular-nums`}
                      inputMode="decimal"
                      placeholder={row.canEdit ? "Optional" : amountLabel}
                      disabled={!row.canEdit}
                      value={row.counterId ? (doorAmounts[row.counterId] ?? "") : ""}
                      onChange={e => {
                        if (!row.counterId) return;
                        setDoorAmounts(prev => ({ ...prev, [row.counterId]: formatAmountInput(e.target.value) }));
                      }}
                    />
                  </Field>
                </article>
              );
            })}
            {brandRows.length === 0 && !brandLoading && (
              <p className="text-sm text-muted-foreground">This brand is not on any store in this period.</p>
            )}
          </div>
        )}
        {brandId && (
          <div className="hidden lg:block overflow-x-auto rounded-xl border border-border/80">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className="text-left p-2">Store</th>
                  {(byBrand?.months ?? []).map((m: string) => <th key={m} className="text-right p-2">{m}</th>)}
                  <th className="text-right p-2">Median</th>
                  <th className="text-right p-2">Saved target</th>
                  <th className="text-right p-2">Amount</th>
                </tr>
              </thead>
              <tbody>
                {brandRows.map((row: any) => {
                  const shares = row.counterId && brandRows.filter((item: any) => item.counterId === row.counterId).length > 1;
                  const amountLabel = row.reason === "locked" ? "Month locked" : row.reason === "not-on-door" ? "Brand is not on this store" : "Sales only";
                  return (
                    <tr key={`${row.channel}|${row.siteCode}`} className="border-t">
                      <td className="p-2">
                        <div>{row.channel} · {row.initials} | {row.siteCode} | {row.name || row.initials}</div>
                        {shares && <div className="text-xs text-muted-foreground">Shares one target with the other doors on this counter.</div>}
                      </td>
                      {row.months.map((n: number, i: number) => (
                        <td key={i} className={`p-2 text-right tabular-nums ${row.monthSources?.[i] === "actual" ? "bg-amber-100 text-amber-950 dark:bg-amber-400/25 dark:text-amber-50" : "bg-sky-100 text-sky-950 dark:bg-sky-400/25 dark:text-sky-50"}`}>{formatHk(n)}</td>
                      ))}
                      <td className="p-2 text-right tabular-nums">{formatHk(row.median)}</td>
                      <td className="p-2 text-right tabular-nums">{row.savedTarget == null ? "—" : formatHk(row.savedTarget)}</td>
                      <td className="p-2 text-right">
                        <Input
                          className="h-8 w-28 ml-auto text-right"
                          inputMode="decimal"
                          placeholder={row.canEdit ? "Optional" : amountLabel}
                          disabled={!row.canEdit}
                          value={row.counterId ? (doorAmounts[row.counterId] ?? "") : ""}
                          onChange={e => {
                            if (!row.counterId) return;
                            setDoorAmounts(prev => ({ ...prev, [row.counterId]: formatAmountInput(e.target.value) }));
                          }}
                        />
                      </td>
                    </tr>
                  );
                })}
                {brandRows.length === 0 && !brandLoading && (
                  <tr><td colSpan={4 + (byBrand?.months?.length ?? 0)} className="p-2 text-muted-foreground">This brand is not on any store in this period.</td></tr>
                )}
                {brandRows.length > 0 && (
                  <tr className="border-t bg-muted/30 font-semibold">
                    <td className="p-2">Total</td>
                    {(byBrand?.months ?? []).map((m: string, i: number) => (
                      <td key={m} className="p-2 text-right tabular-nums">{formatHk(brandRows.reduce((sum: number, row: any) => sum + (row.months[i] ?? 0), 0))}</td>
                    ))}
                    <td />
                    <td className="p-2 text-right tabular-nums">{formatHk(brandRows.reduce((sum: number, row: any) => {
                      if (!row.counterId) return sum;
                      if (brandRows.find((item: any) => item.counterId === row.counterId) !== row) return sum;
                      return sum + (row.savedTarget ?? 0);
                    }, 0))}</td>
                    <td className="p-2 text-right tabular-nums">{formatHk(brandRows.reduce((sum: number, row: any) => {
                      if (!row.counterId) return sum;
                      const seen = brandRows.find((item: any) => item.counterId === row.counterId);
                      if (seen !== row) return sum;
                      const typed = parseAmount(doorAmounts[row.counterId]);
                      if (typed != null) return sum + typed;
                      return sum + (row.savedTarget ?? 0);
                    }, 0))}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {brandId && readyStores == null && (
          <p className="text-sm text-amber-700">Use a number that is zero or more.</p>
        )}
        {brandId && (
          <Button className="h-11 w-full sm:h-9 sm:w-auto" onClick={() => askBrandSave()} disabled={saveBrand.isPending || !readyStores || readyStores.length === 0}>Save this brand</Button>
        )}
      </div>

      <AlertDialog
        open={!!overwriteAsk}
        onOpenChange={open => {
          if (!open) {
            setOverwriteAsk(null);
            setOverwriteAck(false);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Overwrite the existing targets?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm text-muted-foreground">
                {overwriteAsk?.kind === "store" && (
                  <>
                    <p>
                      {counter?.name ?? "This store"} already has {month} targets saved
                      {data?.saved?.status === "published" ? " and confirmed" : data?.saved?.status === "draft" ? " as a draft" : ""}.
                      {" "}
                      {overwriteAsk.publish ? "Publishing" : "Saving"} now will replace those figures.
                    </p>
                    <p>
                      Saved store target: {formatHk(Number(data?.saved?.finalCounterTarget ?? 0))}.
                      New store target on this screen: {formatHk(liveCounter)}.
                    </p>
                    {clearedTyped.length > 0 && (
                      <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-950 dark:border-amber-400/40 dark:bg-amber-400/15 dark:text-amber-50">
                        <p className="font-medium">These typed amounts are blank on this screen and will be removed:</p>
                        <ul className="mt-2 list-disc space-y-1 pl-5">
                          {clearedTyped.map((row: any) => (
                            <li key={row.brandId}>{row.name}: {formatHk(Number(savedManuals[row.brandId]))}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
                {overwriteAsk?.kind === "brand" && (
                  <>
                    <p>
                      {(brands.find((brand: any) => brand.id === brandId)?.name) ?? "This brand"} already has a saved {month} target at one or more of these stores.
                      Saving now will replace those figures.
                    </p>
                    <ul className="list-disc space-y-1 pl-5">
                      {(readyStores ?? []).map(store => {
                        const row = brandRows.find((item: any) => item.counterId === store.counterId);
                        if (row?.savedTarget == null) return null;
                        return (
                          <li key={store.counterId}>
                            {row.counterName || row.name || row.initials}: saved {formatHk(row.savedTarget)}, new {formatHk(store.amount)}
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
                <p>Please confirm a second time before the saved targets are replaced.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <label className="flex items-start gap-3 text-sm">
            <Checkbox
              className="mt-0.5"
              checked={overwriteAck}
              onCheckedChange={checked => setOverwriteAck(!!checked)}
            />
            <span>I confirm I want to overwrite the existing targets.</span>
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={save.isPending || saveBrand.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={!overwriteAck || save.isPending || saveBrand.isPending}
              onClick={event => {
                event.preventDefault();
                if (!overwriteAck || !overwriteAsk) return;
                const pending = overwriteAsk;
                setOverwriteAsk(null);
                setOverwriteAck(false);
                if (pending.kind === "store") save.mutate(pending.publish);
                else saveBrand.mutate();
              }}
            >
              Overwrite targets
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </OfficePage>
  );
}
