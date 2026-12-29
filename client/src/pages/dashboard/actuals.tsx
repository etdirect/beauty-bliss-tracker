import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatHk, hkMonth } from "@shared/hkTime";
import { ControlCard, Field, OfficeHeader, OfficePage, Stat, StatGrid, StickyActions, touchControl } from "@/components/office/page-shell";

function formatActual(n: number): string {
  return n.toLocaleString("en-HK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function parseActual(value: string): number {
  const n = Number(value.replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : NaN;
}

const UPLOAD_CHANNELS = ["LOGON", "SOGO", "AEON"] as const;

const FILE_SLOTS = [
  { channel: "AEON", kind: "cashier", label: "Sales report" },
  { channel: "AEON", kind: "split", label: "Adjusted workbook" },
  { channel: "LOGON", kind: "cashier", label: "Sales report" },
  { channel: "LOGON", kind: "split", label: "Adjusted workbook" },
  { channel: "SOGO", kind: "cashier", label: "Sales report" },
  { channel: "SOGO", kind: "split", label: "Adjusted workbook" },
] as const;

const UPLOADS: Record<string, { kind: "aeon" | "cashier" | "split"; title: string; body: string }[]> = {
  AEON: [
    {
      kind: "cashier",
      title: "1. AEON Sales report",
      body: "Upload the raw AEON file from the sales channel. It has sales by day and sales by item by day. Those daily figures, with the Duty Record, give the sales made on the days the BA worked.",
    },
    {
      kind: "split",
      title: "2. AEON Adjusted workbook",
      body: "Upload the AEON workbook used before. It maps each item to a brand and gives the month’s brand and door totals.",
    },
  ],
  LOGON: [
    {
      kind: "cashier",
      title: "1. Sales report",
      body: "Lines that name a product are kept. A line headed HAIR CARE PROMOTION is a mother code. It is held back and is not treated as a brand.",
    },
    {
      kind: "split",
      title: "2. Adjusted brand workbook",
      body: "Upload the LOGON file whose name says adjusted. It puts the products back into the mother code. Do not upload the before-adjustment file.",
    },
  ],
  SOGO: [
    {
      kind: "cashier",
      title: "1. Sales report",
      body: "Lines that name a product are kept. A line called BEAUTY BLISS-N1 is a mother code. It is held back and is not treated as a brand.",
    },
    {
      kind: "split",
      title: "2. Adjusted brand workbook",
      body: "Upload the SOGO file whose name says adjusted. It puts the products back into the mother code. Do not upload the before-adjustment file.",
    },
  ],
};

interface ReportDoor {
  channel: string;
  siteCode: string;
  initials: string;
  name: string;
  hasBa: boolean;
  baNames: string[];
  counterId: string | null;
  counterName: string | null;
}

export default function ActualsPage() {
  const { toast } = useToast();
  const [month, setMonth] = useState(hkMonth());
  const [counterId, setCounterId] = useState("");
  const [doorKey, setDoorKey] = useState("");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const { data: counters = [] } = useQuery<any[]>({ queryKey: ["/api/commission/counters"] });
  const { data: uploadedFiles = [] } = useQuery<{ channel: string; kind: string; filename: string; uploadedAt: string; productLines: number; amountRead: number }[]>({
    queryKey: ["channel-files", month],
    queryFn: async () => {
      const res = await fetch(`/api/channel-reports/files?month=${month}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });
  const { data: doors = [] } = useQuery<ReportDoor[]>({
    queryKey: ["channel-doors", month],
    queryFn: async () => {
      const res = await fetch(`/api/channel-reports/doors?month=${month}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });
  const selectedDoor = doors.find(door => `${door.channel}|${door.siteCode}` === doorKey);
  const reportOnly = !!selectedDoor && !selectedDoor.counterId;
  const counter = counters.find(c => c.id === (selectedDoor?.counterId || counterId)) ?? (doors.length ? undefined : counters[0]);
  const activeId = counter?.id ?? "";
  useEffect(() => { if (!doorKey && !counterId && counters[0] && doors.length === 0) setCounterId(counters[0].id); }, [counters, counterId, doorKey, doors.length]);

  const { data } = useQuery<any>({
    queryKey: ["commission-actuals", month, activeId],
    enabled: !!activeId && !reportOnly,
    queryFn: async () => {
      const res = await fetch(`/api/commission/actuals?month=${month}&counterId=${activeId}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });
  const { data: doorSales, isLoading: doorSalesLoading } = useQuery<{ rows: { brandCode: string; brandId: string | null; name: string; qty: number; amount: number }[]; total: number }>({
    queryKey: ["door-sales", month, selectedDoor?.channel, selectedDoor?.siteCode],
    enabled: reportOnly && !!selectedDoor,
    queryFn: async () => {
      const params = new URLSearchParams({
        month,
        channel: selectedDoor!.channel,
        siteCode: selectedDoor!.siteCode,
      });
      const res = await fetch(`/api/channel-reports/door-sales?${params}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const row of data?.rows ?? []) {
      for (const shop of row.byShop ?? []) {
        if (shop.actual != null) next[`${row.brandId}|${shop.posId}`] = formatActual(Number(shop.actual));
      }
    }
    setDraft(next);
  }, [data]);

  const save = useMutation({
    mutationFn: async () => {
      const rows: { brandId: string; posId: string; actualAmount: number }[] = [];
      for (const [key, value] of Object.entries(draft)) {
        if (value.trim() === "") continue;
        const amount = parseActual(value);
        if (!Number.isFinite(amount)) continue;
        const [brandId, posId] = key.split("|");
        rows.push({ brandId, posId, actualAmount: amount });
      }
      await apiRequest("PUT", "/api/commission/actuals", { counterId: activeId, month, rows });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["commission-actuals"] });
      toast({ title: "Actual sales saved" });
    },
    onError: (err: Error) => toast({ title: "Could not save", description: err.message, variant: "destructive" }),
  });

  const uploadReport = useMutation({
    mutationFn: async ({ channel, kind, file }: { channel: string; kind: string; file: File }) => {
      const body = new FormData();
      body.append("file", file);
      body.append("channel", channel);
      body.append("kind", kind);
      body.append("month", month);
      const res = await fetch("/api/channel-reports", { method: "POST", body, credentials: "same-origin" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "The file could not be read.");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["channel-doors", month] });
      queryClient.invalidateQueries({ queryKey: ["channel-reports"] });
      queryClient.invalidateQueries({ queryKey: ["channel-files", month] });
      queryClient.invalidateQueries({ queryKey: ["commission-actuals"] });
      queryClient.invalidateQueries({ queryKey: ["commission-targets"] });
      toast({ title: "Report saved", description: "Doors from the file are now in the dropdown. Doors with a BA can be used for brand targets." });
    },
    onError: (err: Error) => toast({ title: "The file was not saved", description: err.message, variant: "destructive" }),
  });

  const removeReport = useMutation({
    mutationFn: async ({ channel, kind }: { channel: string; kind: string }) => {
      const params = new URLSearchParams({ channel, kind, month });
      const res = await fetch(`/api/channel-reports?${params}`, { method: "DELETE", credentials: "same-origin" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "The file could not be removed.");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["channel-doors"] });
      queryClient.invalidateQueries({ queryKey: ["channel-reports"] });
      queryClient.invalidateQueries({ queryKey: ["channel-files", month] });
      queryClient.invalidateQueries({ queryKey: ["commission-actuals"] });
      queryClient.invalidateQueries({ queryKey: ["commission-targets"] });
      toast({ title: "Report removed", description: "That file is no longer used for this month." });
    },
    onError: (err: Error) => toast({ title: "Could not remove the file", description: err.message, variant: "destructive" }),
  });

  const rec = data?.reconciliation;
  const gapPct = rec?.gapPct == null ? null : `${(rec.gapPct * 100).toFixed(1)}%`;
  const rows = data?.rows ?? [];
  const shops = (data?.shops?.length ? data.shops : (counter?.members ?? [])) as { posId?: string; shopCode: string }[];
  const typedTotal = rows.reduce((sum: number, row: any) => sum + (Number(row.provisional) || 0), 0);
  const shopTotal = (posId: string) => rows.reduce((sum: number, row: any) => {
    const shop = (row.byShop ?? []).find((s: any) => s.posId === posId);
    if (!shop?.available) return sum;
    const raw = draft[`${row.brandId}|${posId}`];
    const amount = raw === undefined || raw.trim() === "" ? (shop.actual ?? 0) : parseActual(raw);
    return sum + (Number.isFinite(amount) ? amount : 0);
  }, 0);
  const dutyTotal = (posId: string) => rows.reduce((sum: number, row: any) => {
    const shop = (row.byShop ?? []).find((s: any) => s.posId === posId);
    if (!shop?.available || shop.onDuty == null) return sum;
    return sum + (Number(shop.onDuty) || 0);
  }, 0);
  const dutyReady = !!data?.dutyReady;
  const reportRows = doorSales?.rows ?? [];

  const amountField = (row: any, shop: any) => (
    <Input
      className={`${touchControl} text-right tabular-nums`}
      inputMode="decimal"
      value={draft[`${row.brandId}|${shop.posId}`] ?? ""}
      onChange={e => setDraft(prev => ({ ...prev, [`${row.brandId}|${shop.posId}`]: e.target.value }))}
      onBlur={e => {
        const typed = e.target.value.trim();
        if (typed === "") return;
        const amount = parseActual(typed);
        if (!Number.isFinite(amount)) return;
        setDraft(prev => ({ ...prev, [`${row.brandId}|${shop.posId}`]: formatActual(amount) }));
      }}
      disabled={!shop.posId || data?.status === "locked"}
    />
  );

  return (
    <OfficePage>
      <OfficeHeader
        title="Monthly actuals"
        description="Brands shown are the ones ticked for that shop under Settings, Brand-POS. On duty columns add sales for days marked Worked at that shop. AEON uses the sales report when it is uploaded."
      />
      <Tabs defaultValue="enter">
        <ControlCard className="mb-3">
          <Field label="Month" className="max-w-xs">
            <Input type="month" value={month} onChange={e => { setMonth(e.target.value); setDoorKey(""); }} className={touchControl} />
          </Field>
        </ControlCard>

        <div className="grid gap-2 sm:grid-cols-2 mb-3">
          {FILE_SLOTS.map(slot => {
            const saved = uploadedFiles.find(file => file.channel === slot.channel && (
              file.kind === slot.kind || (slot.channel === "AEON" && slot.kind === "split" && file.kind === "aeon")
            ));
            return (
              <article key={`${slot.channel}-${slot.kind}`} className="rounded-xl border border-border/80 bg-card p-3 shadow-2xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{slot.channel}</div>
                    <div className="text-sm font-medium">{slot.label}</div>
                  </div>
                  {saved && (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-9 shrink-0"
                      disabled={removeReport.isPending}
                      onClick={() => {
                        const ok = window.confirm(`Remove ${saved.filename} from ${month}? The actual sales taken from it will be removed too.`);
                        if (ok) removeReport.mutate({ channel: slot.channel, kind: saved.kind });
                      }}
                    >
                      Remove
                    </Button>
                  )}
                </div>
                {saved ? (
                  <div className="mt-2 text-sm">
                    <div className="break-all">{saved.filename}</div>
                    <div className="text-xs text-muted-foreground">{new Date(saved.uploadedAt).toLocaleString("en-HK", { hour12: false })}</div>
                    <div className="mt-1 text-xs tabular-nums">{saved.productLines.toLocaleString("en-HK")} products · {formatHk(saved.amountRead)}</div>
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-muted-foreground">Not uploaded</p>
                )}
              </article>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground mb-3">This is the latest file the app successfully read for each slot in {month}. Uploading the same slot again replaces it.</p>
        <div className="overflow-x-auto -mx-3 px-3 sm:mx-0 sm:px-0">
          <TabsList className="inline-flex h-auto w-max min-w-full justify-start gap-1 rounded-xl bg-muted/60 p-1">
            <TabsTrigger value="enter" className="min-h-10 shrink-0 rounded-lg px-3">Enter by store</TabsTrigger>
            {UPLOAD_CHANNELS.map(channel => (
              <TabsTrigger key={channel} value={`upload-${channel}`} className="min-h-10 shrink-0 rounded-lg px-3">Upload {channel}</TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="enter" className="space-y-4 mt-4">
          <Field label={doors.length ? "Door from the report" : "Counter"}>
            <Select
              value={doors.length ? doorKey : activeId}
              onValueChange={value => {
                if (!doors.length) { setCounterId(value); return; }
                setDoorKey(value);
                const door = doors.find(item => `${item.channel}|${item.siteCode}` === value);
                setCounterId(door?.counterId ?? "");
              }}
            >
              <SelectTrigger className={touchControl}><SelectValue placeholder={doors.length ? "Door from the report" : "Counter"} /></SelectTrigger>
              <SelectContent>
                {doors.length === 0 && counters.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                {doors.map(door => (
                  <SelectItem key={`${door.channel}|${door.siteCode}`} value={`${door.channel}|${door.siteCode}`}>
                    {door.channel} · {door.initials} {door.name} · {door.hasBa ? `BA: ${door.baNames.join(", ")}` : "No BA"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {selectedDoor && !selectedDoor.hasBa && (
            <p className="text-sm text-muted-foreground">No BA is stationed at this door, so it is not used for a brand target. Sales from the uploaded report are still shown below.</p>
          )}
          {selectedDoor && selectedDoor.counterId && !dutyReady && data && (
            <p className="text-sm text-muted-foreground">Fill the duty record for this month to see sales on the days the BA worked.</p>
          )}
          {selectedDoor && selectedDoor.channel === "AEON" && selectedDoor.counterId && dutyReady && data?.dutySource === "typed" && (
            <p className="text-sm text-muted-foreground">Upload the AEON sales report to use channel sales on the days the BA worked. Until then, on duty figures are typed BA sales.</p>
          )}

          {reportOnly && (
            <>
              <div className="space-y-2 md:hidden">
                {reportRows.map(row => (
                  <article key={row.brandCode} className="rounded-xl border border-border/80 bg-card p-3 shadow-2xs">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="font-semibold">{row.name}</h3>
                      <div className="text-sm tabular-nums">{formatHk(row.amount)}</div>
                    </div>
                  </article>
                ))}
                {reportRows.length > 0 && (
                  <div className="rounded-xl border bg-muted/40 p-3 text-sm font-semibold">Total {formatHk(doorSales?.total ?? 0)}</div>
                )}
                {doorSalesLoading && (
                  <p className="text-sm text-muted-foreground">Reading sales for this door…</p>
                )}
                {!doorSalesLoading && reportRows.length === 0 && (
                  <p className="text-sm text-muted-foreground">No sales were read for this door in {month}.</p>
                )}
              </div>
              <div className="hidden md:block overflow-x-auto rounded-xl border border-border/80">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="text-left p-2">Brand</th>
                      <th className="text-right p-2">Report sales</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reportRows.map(row => (
                      <tr key={row.brandCode} className="border-t">
                        <td className="p-2">{row.name}</td>
                        <td className="p-2 text-right tabular-nums">{formatHk(row.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t bg-muted/40 font-semibold">
                      <td className="p-2">Total</td>
                      <td className="p-2 text-right tabular-nums">{formatActual(doorSales?.total ?? 0)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </>
          )}

          {!reportOnly && rec && (
            <StatGrid>
              <Stat label="Typed sales" value={formatHk(rec.provisional)} />
              <Stat label="Channel total" value={rec.actual == null ? "Not entered" : formatHk(rec.actual)} />
              <Stat label="Gap" value={rec.gap == null ? "—" : formatHk(rec.gap)} hint={gapPct ?? undefined} warn={!!rec.flagged} />
              <Stat label="POS till" value={formatHk(rec.posTill)} hint={rec.flagged ? "Gap is above the cutoff" : "Within the cutoff"} warn={!!rec.flagged} />
            </StatGrid>
          )}

          {!reportOnly && (
          <>
          <div className="space-y-2 md:hidden">
            {rows.map((row: any) => (
              <article key={row.brandId} className="rounded-xl border border-border/80 bg-card p-3 space-y-3 shadow-2xs">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="font-semibold">{row.name}</h3>
                  <div className="text-xs text-muted-foreground tabular-nums">Typed {formatHk(row.provisional)}</div>
                </div>
                {shops.map((m: any) => {
                  const shop = (row.byShop ?? []).find((s: any) => s.posId === m.posId);
                  return (
                    <div key={m.shopCode} className="space-y-2">
                      <Field label={`Actual ${m.shopCode}`}>
                        {shop?.available ? amountField(row, shop) : <span className="text-sm text-muted-foreground">—</span>}
                      </Field>
                      <Field label={`On duty ${m.shopCode}`}>
                        <span className="text-sm tabular-nums">{shop?.available && shop.onDuty != null ? formatHk(shop.onDuty) : "—"}</span>
                      </Field>
                    </div>
                  );
                })}
              </article>
            ))}
            {rows.length > 0 && (
              <div className="rounded-xl border bg-muted/40 p-3 text-sm">
                <div className="font-semibold">Total typed {formatHk(typedTotal)}</div>
                {shops.map((m: any) => (
                  <div key={m.shopCode} className="tabular-nums">
                    {m.shopCode}: {m.posId ? formatActual(shopTotal(m.posId)) : "—"}
                    {m.posId && dutyReady ? ` · on duty ${formatActual(dutyTotal(m.posId))}` : ""}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="hidden md:block overflow-x-auto rounded-xl border border-border/80">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className="text-left p-2">Brand</th>
                  <th className="text-right p-2">Typed</th>
                  {shops.map((m: any) => (
                    <th key={`actual-${m.shopCode}`} className="text-right p-2">Actual {m.shopCode}</th>
                  ))}
                  {shops.map((m: any) => (
                    <th key={`duty-${m.shopCode}`} className="text-right p-2">On duty {m.shopCode}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row: any) => (
                  <tr key={row.brandId} className="border-t">
                    <td className="p-2">{row.name}</td>
                    <td className="p-2 text-right tabular-nums">{formatHk(row.provisional)}</td>
                    {shops.map((m: any) => {
                      const shop = (row.byShop ?? []).find((s: any) => s.posId === m.posId);
                      return (
                        <td key={`actual-${m.shopCode}`} className="p-2 text-right">
                          {shop?.available ? amountField(row, shop) : <span className="text-muted-foreground">—</span>}
                        </td>
                      );
                    })}
                    {shops.map((m: any) => {
                      const shop = (row.byShop ?? []).find((s: any) => s.posId === m.posId);
                      return (
                        <td key={`duty-${m.shopCode}`} className="p-2 text-right tabular-nums">
                          {shop?.available && shop.onDuty != null ? formatHk(shop.onDuty) : <span className="text-muted-foreground">—</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t bg-muted/40 font-semibold">
                  <td className="p-2">Total</td>
                  <td className="p-2 text-right tabular-nums">{formatHk(typedTotal)}</td>
                  {shops.map((m: any) => (
                    <td key={`actual-total-${m.shopCode}`} className="p-2 text-right tabular-nums">{m.posId ? formatActual(shopTotal(m.posId)) : "—"}</td>
                  ))}
                  {shops.map((m: any) => (
                    <td key={`duty-total-${m.shopCode}`} className="p-2 text-right tabular-nums">{m.posId && dutyReady ? formatActual(dutyTotal(m.posId)) : "—"}</td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
          <StickyActions>
            <Button className="h-11 sm:h-9" onClick={() => save.mutate()} disabled={data?.status === "locked" || save.isPending || rows.length === 0}>Save actuals</Button>
          </StickyActions>
          </>
          )}
        </TabsContent>
        {UPLOAD_CHANNELS.map(channel => (
          <TabsContent key={channel} value={`upload-${channel}`} className="mt-4 space-y-3">
            {UPLOADS[channel].map(guide => (
              <Card key={guide.kind} className="rounded-xl border border-border/80 shadow-2xs">
                <CardHeader className="p-3 sm:p-4 pb-2"><CardTitle className="text-base">{guide.title}</CardTitle></CardHeader>
                <CardContent className="p-3 sm:p-4 pt-0 space-y-3 text-sm text-muted-foreground">
                  <p>{guide.body}</p>
                  <Input
                    type="file"
                    accept=".xlsx,.xlsm,.xls"
                    className={`${touchControl} file:mr-3 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-sm file:text-primary-foreground`}
                    disabled={uploadReport.isPending}
                    onChange={event => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) uploadReport.mutate({ channel, kind: guide.kind, file });
                    }}
                  />
                </CardContent>
              </Card>
            ))}
          </TabsContent>
        ))}
      </Tabs>
    </OfficePage>
  );
}
