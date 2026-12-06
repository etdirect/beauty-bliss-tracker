import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { hkMonth } from "@shared/hkTime";

export default function CommissionSettings() {
  const { toast } = useToast();
  const { data, refetch } = useQuery<any>({ queryKey: ["/api/commission/settings"] });
  const { data: pos = [] } = useQuery<any[]>({ queryKey: ["/api/pos-locations"] });
  const { data: brands = [] } = useQuery<any[]>({ queryKey: ["/api/brands"] });
  const [form, setForm] = useState<any>(null);
  const [tiers, setTiers] = useState<any[]>([]);
  const [table, setTable] = useState<"L" | "S">("L");

  useEffect(() => {
    if (!data?.settings) return;
    const s = data.settings;
    setForm({
      guaranteedRate: String(s.guaranteedRate * 100),
      defaultBasicSalary: String(s.defaultBasicSalary),
      partTimePlannedRate: String(s.partTimePlannedRate * 100),
      partTimeUnexpectedRate: String(s.partTimeUnexpectedRate * 100),
      consecutiveDaysThreshold: String(s.consecutiveDaysThreshold),
      reconciliationGapThreshold: String(s.reconciliationGapThreshold * 100),
      defaultRestDays: String(s.defaultRestDays),
    });
    setTiers(data.tiers ?? []);
  }, [data]);

  const saveSettings = useMutation({
    mutationFn: async () => {
      await apiRequest("PUT", "/api/commission/settings", {
        guaranteedRate: Number(form.guaranteedRate) / 100,
        defaultBasicSalary: Number(form.defaultBasicSalary),
        partTimePlannedRate: Number(form.partTimePlannedRate) / 100,
        partTimeUnexpectedRate: Number(form.partTimeUnexpectedRate) / 100,
        consecutiveDaysThreshold: Number(form.consecutiveDaysThreshold),
        reconciliationGapThreshold: Number(form.reconciliationGapThreshold) / 100,
        defaultRestDays: Number(form.defaultRestDays),
      });
    },
    onSuccess: () => { refetch(); toast({ title: "Commission settings saved" }); },
    onError: (err: Error) => toast({ title: "Could not save", description: err.message, variant: "destructive" }),
  });

  const saveTiers = useMutation({
    mutationFn: async () => {
      const rows = tiers.filter(t => t.tierTable === table).map(t => ({
        lower: Number(t.lower),
        upper: t.upper === "" || t.upper == null ? null : Number(t.upper),
        rate: Number(t.rate),
      }));
      await apiRequest("PUT", "/api/commission/tiers", { tierTable: table, rows });
    },
    onSuccess: () => { refetch(); toast({ title: "Tiers saved" }); },
    onError: (err: Error) => toast({ title: "Could not save tiers", description: err.message, variant: "destructive" }),
  });

  if (!form) return null;
  const setField = (key: string, value: string) => setForm({ ...form, [key]: value });

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Full-time BA</CardTitle>
          <CardDescription>Payout = basic salary + commission. The salary is the amount saved for that person. If none is saved, the fallback below is used.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>Fallback basic salary</span>
            <RateBox label="Fallback basic salary in HK dollars" value={form.defaultBasicSalary} onChange={v => setField("defaultBasicSalary", v)} suffix="HK$" wide />
          </div>

          <div className="space-y-2 text-sm">
            <p className="font-medium">1. Counted sales</p>
            <p>Counted sales = sales on days she worked + her share of sales on the other days. The tier table is read on this amount. Store minimum targets, in the next section, set the floor for next month’s brand targets.</p>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">Her share of a day’s sales</span>
              <span className="text-muted-foreground">Long leave starts at</span>
              <RateBox label="Long leave starts at this many days in a row" value={form.consecutiveDaysThreshold} onChange={v => setField("consecutiveDaysThreshold", v)} suffix="days in a row" />
            </div>
            <p className="text-xs text-muted-foreground">Days in a row are calendar days with no break. Rest, irregular rest, and annual leave are one group for that count. An irregular rest day is always 40% of that day’s sales, even when the run is shorter than the long-leave length. Sick leave and maternity leave are another group. A worked day, or a different group, starts the count again.</p>
            <Table className="[&_td]:px-3 [&_td]:py-2 [&_th]:h-9 [&_th]:px-3">
              <TableHeader>
                <TableRow>
                  <TableHead>Day type</TableHead>
                  <TableHead>Length</TableHead>
                  <TableHead>Her share</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>Worked</TableCell>
                  <TableCell>—</TableCell>
                  <TableCell>100%</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Rest day or annual leave</TableCell>
                  <TableCell>Shorter than the long-leave length</TableCell>
                  <TableCell>50%</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Long leave: rest day or annual leave</TableCell>
                  <TableCell>The long-leave length, or longer</TableCell>
                  <TableCell>40%</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Irregular rest</TableCell>
                  <TableCell>Any length</TableCell>
                  <TableCell>40%. She did not come in as expected, so this day is always 40% of that day’s sales.</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Sick leave or maternity leave</TableCell>
                  <TableCell>Shorter than the long-leave length</TableCell>
                  <TableCell>50%</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Long leave: sick leave or maternity leave</TableCell>
                  <TableCell>The long-leave length, or longer</TableCell>
                  <TableCell>0%. Those days’ sales are left out of counted sales. Basic salary stays the full amount.</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Unpaid leave</TableCell>
                  <TableCell>Any length</TableCell>
                  <TableCell>0%</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>

          <div className="space-y-1 text-sm">
            <p className="font-medium">Before the duty record is saved</p>
            <p className="flex flex-wrap items-center gap-2">
              Counted sales are estimated as counter sales × (1 −
              <RateBox label="Estimated rest days in a standard month" value={form.defaultRestDays} onChange={v => setField("defaultRestDays", v)} suffix="rest days" />
              / days in the month × 50%).
            </p>
          </div>

          <div className="space-y-2 rounded-lg border p-3 text-sm">
            <p className="font-medium">2. Commission</p>
            <p>Commission = guaranteed part + extra × overall brand achievement.</p>
            <p className="flex flex-wrap items-center gap-2">
              Guaranteed part = counted sales ×
              <RateBox label="Guaranteed commission rate percent" value={form.guaranteedRate} onChange={v => setField("guaranteedRate", v)} suffix="%" />
            </p>
            <p>Tier amount = the tier bands below, each slice paid at its own rate, read on counted sales.</p>
            <p>Extra = tier amount − guaranteed part. When the tier amount is not higher, extra is 0.</p>
            <p>Overall brand achievement is the weighted result of the priority brands, each capped at 100%. It scales only the extra. The guaranteed part is always paid.</p>
            <p>Inside the first tier band, extra is 0, so commission is the guaranteed rate on counted sales, whatever the brand results.</p>
          </div>

          <p className="flex flex-wrap items-center gap-2 text-sm">
            Flag the month when typed actual sales and daily sales differ by more than
            <RateBox label="Reconciliation gap flag percent" value={form.reconciliationGapThreshold} onChange={v => setField("reconciliationGapThreshold", v)} suffix="%" />
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Part-time BA</CardTitle>
          <CardDescription>Pay for one cover day = wage + commission. A part-timer does not use the tier table or brand achievement.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p>Wage = hours worked that day × her hourly rate. Hours are 1 to 10, entered on the duty record. The hourly rate is saved on her user record.</p>
          <p>One part-timer’s commission is that day’s whole counter sales × the cover rate, on every day she covers, including a long sick or maternity run. When two part-timers cover the same day, they share that one commission by hours. Six hours and four hours means the first receives 6/10 of the day’s commission and the second receives 4/10. Each person is still paid her own wage. If either person’s hours are missing, that day’s commission waits until both hour counts are saved.</p>
          <div className="overflow-x-auto">
            <Table className="[&_td]:px-3 [&_td]:py-2 [&_th]:h-9 [&_th]:px-3">
              <TableHeader>
                <TableRow>
                  <TableHead>Cover</TableHead>
                  <TableHead>When</TableHead>
                  <TableHead>Rate</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>Planned</TableCell>
                  <TableCell>Rest day, irregular rest</TableCell>
                  <TableCell>
                    <RateBox label="Planned cover commission percent" value={form.partTimePlannedRate} onChange={v => setField("partTimePlannedRate", v)} suffix="%" />
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Unexpected</TableCell>
                  <TableCell>Annual leave, sick leave, maternity leave, or any other unplanned cover</TableCell>
                  <TableCell>
                    <RateBox label="Unexpected cover commission percent" value={form.partTimeUnexpectedRate} onChange={v => setField("partTimeUnexpectedRate", v)} suffix="%" />
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
          <Button className="h-11 w-full sm:h-9 sm:w-auto" onClick={() => saveSettings.mutate()} disabled={saveSettings.isPending}>Save these rates</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Minimum targets and shop links</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {(data?.counters ?? []).map((c: any) => (
            <div key={c.id} className="border rounded-lg p-3 space-y-2">
              <div className="flex flex-wrap gap-2 items-center">
                <span className="font-medium text-sm w-40">{c.name}</span>
                <MinTargetInput
                  value={Number(c.minTarget) || 0}
                  onSave={amount => {
                    apiRequest("PATCH", `/api/commission/counters/${c.id}`, { minTarget: amount }).then(() => refetch());
                  }}
                />
                {(c.code === "FW" || c.code === "LP") && (
                  <StepToggle counterId={c.id} plans={data.steps ?? []} onDone={refetch} />
                )}
              </div>
              {c.members?.map((m: any) => (
                <div key={m.shopCode} className="flex flex-wrap gap-2 items-center text-sm">
                  <span className="w-16">{m.shopCode}</span>
                  <span className="text-muted-foreground">{m.posId ? (m.storeName || m.storeCode) : "Not linked"}</span>
                  {!m.posId && (
                    <Select onValueChange={posId => apiRequest("POST", `/api/commission/counters/${c.id}/link`, { shopCode: m.shopCode, posId }).then(() => refetch())}>
                      <SelectTrigger className="w-64"><SelectValue placeholder="Choose the live shop" /></SelectTrigger>
                      <SelectContent>
                        {pos.map((p: any) => <SelectItem key={p.id} value={p.id}>{p.salesChannel} {p.storeCode} · {p.storeName}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              ))}
              <PriorityList counter={c} brands={brands} onDone={refetch} />
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2 flex-row items-center justify-between">
          <CardTitle className="text-sm">Tier bands</CardTitle>
          <Select value={table} onValueChange={v => setTable(v as "L" | "S")}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="L">LOGON / AEON</SelectItem>
              <SelectItem value="S">SOGO</SelectItem>
            </SelectContent>
          </Select>
        </CardHeader>
        <CardContent className="space-y-2">
          {tiers.filter(t => t.tierTable === table).map((t, i) => (
            <div key={t.id ?? i} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Input className="h-11 sm:h-9" aria-label="Lower" value={t.lower} onChange={e => setTiers(prev => prev.map(x => x === t ? { ...x, lower: e.target.value } : x))} />
              <Input className="h-11 sm:h-9" aria-label="Upper" value={t.upper ?? ""} placeholder="No upper limit" onChange={e => setTiers(prev => prev.map(x => x === t ? { ...x, upper: e.target.value } : x))} />
              <Input className="h-11 sm:h-9" aria-label="Rate" value={t.rate} onChange={e => setTiers(prev => prev.map(x => x === t ? { ...x, rate: e.target.value } : x))} />
            </div>
          ))}
          <Button variant="outline" onClick={() => saveTiers.mutate()} disabled={saveTiers.isPending}>Save {table === "L" ? "LOGON / AEON" : "SOGO"} tiers</Button>
        </CardContent>
      </Card>
    </div>
  );
}

function RateBox({ label, value, onChange, suffix, wide }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  suffix?: string;
  wide?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Input
        aria-label={label}
        className={`h-9 tabular-nums text-center ${wide ? "w-28" : "w-16"}`}
        inputMode="decimal"
        value={value}
        onChange={e => onChange(e.target.value)}
      />
      {suffix && <span className="text-sm text-muted-foreground whitespace-nowrap">{suffix}</span>}
    </span>
  );
}

function formatTarget(n: number): string {
  return Math.round(n).toLocaleString("en-HK");
}

function MinTargetInput({ value, onSave }: { value: number; onSave: (amount: number) => void }) {
  const [text, setText] = useState(formatTarget(value));
  useEffect(() => { setText(formatTarget(value)); }, [value]);
  return (
    <Input
      className="h-11 w-full tabular-nums sm:h-9 sm:w-32"
      inputMode="numeric"
      value={text}
      onChange={e => setText(e.target.value)}
      onBlur={() => {
        const amount = Number(text.replace(/,/g, "").trim());
        if (!Number.isFinite(amount) || amount < 0) {
          setText(formatTarget(value));
          return;
        }
        setText(formatTarget(amount));
        if (amount !== value) onSave(amount);
      }}
    />
  );
}

function StepToggle({ counterId, plans, onDone }: { counterId: string; plans: any[]; onDone: () => void }) {
  const plan = plans.find(p => p.counterId === counterId);
  const [start, setStart] = useState(plan?.startMonth || hkMonth());
  return (
    <div className="flex items-center gap-2 text-xs">
      <Checkbox checked={!!plan?.enabled} onCheckedChange={checked => {
        apiRequest("PUT", "/api/commission/step-plan", { counterId, enabled: !!checked, startMonth: start }).then(onDone);
      }} />
      <span>3-month step from</span>
      <Input type="month" className="w-36 h-8" value={start} onChange={e => setStart(e.target.value)} />
    </div>
  );
}

function PriorityList({ counter, brands, onDone }: { counter: any; brands: any[]; onDone: () => void }) {
  const { data: avail = [] } = useQuery<any[]>({ queryKey: ["/api/brand-pos-availability"] });
  const ids = new Set((counter.members ?? []).map((m: any) => m.posId).filter(Boolean));
  const rows = avail.filter(a => ids.has(a.posId));
  const seen = new Set<string>();
  const brandsOnShop = rows.flatMap(row => {
    if (seen.has(row.brandId)) return [];
    seen.add(row.brandId);
    const brand = brands.find(b => b.id === row.brandId);
    return [{ ...row, name: brand?.name ?? row.brandId }];
  }).sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  return (
    <div className="flex flex-wrap gap-2">
      {brandsOnShop.map(row => (
        <label key={row.brandId} className="flex items-center gap-1 text-xs border rounded px-2 py-1">
          <Checkbox checked={!!row.isPriority} onCheckedChange={checked => {
            const jobs = rows.filter(r => r.brandId === row.brandId).map(r =>
              apiRequest("PUT", "/api/commission/priority", { brandId: r.brandId, posId: r.posId, isPriority: !!checked }),
            );
            Promise.all(jobs).then(() => {
              queryClient.invalidateQueries({ queryKey: ["/api/brand-pos-availability"] });
              onDone();
            });
          }} />
          {row.name}
        </label>
      ))}
    </div>
  );
}
