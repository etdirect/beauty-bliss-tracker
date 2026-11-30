import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { hkMonth, monthDates } from "@shared/hkTime";
import { counterLabel, matchPos, type PosLike } from "@shared/scheme";

const PREFILL_FROM = "2026-10";

const STATUSES = [
  ["WORKED", "Worked"],
  ["REST", "Rest day"],
  ["IRREGULAR_REST", "Irregular rest"],
  ["ANNUAL_LEAVE", "Annual leave"],
  ["SICK_LEAVE", "Sick leave"],
  ["MATERNITY_LEAVE", "Maternity leave"],
  ["UNPAID_LEAVE", "Unpaid leave"],
] as const;

// Full-time BA = "Can view past sales data" is on. Part-time BA = that box is off.
const FULL_TIME_TEXT = "text-teal-800 dark:text-teal-300";
const PART_TIME_TEXT = "text-violet-800 dark:text-violet-300";

type Day = {
  date: string;
  posId: string | null;
  status: string;
  regularUserId: string | null;
  partTimeUserId: string | null;
  substitutionType: string | null;
  coverHours: number | null;
  note: string | null;
};

export default function DutyPage() {
  const { toast } = useToast();
  const [month, setMonth] = useState(hkMonth());
  const [counterId, setCounterId] = useState("");
  const [days, setDays] = useState<Day[]>([]);
  const [bulkFrom, setBulkFrom] = useState("");
  const [bulkTo, setBulkTo] = useState("");
  const [bulkStatus, setBulkStatus] = useState("ANNUAL_LEAVE");
  const [doorId, setDoorId] = useState("");

  const { data: counters = [] } = useQuery<any[]>({ queryKey: ["/api/commission/counters"] });
  const counter = counters.find(c => c.id === counterId) ?? counters[0];
  const activeId = counter?.id ?? "";

  useEffect(() => { if (!counterId && counters[0]) setCounterId(counters[0].id); }, [counters, counterId]);

  const { data } = useQuery<{ days: any[]; status: string; stationedUserId?: string | null; stationedName?: string | null; shopLabels?: string[]; fullTimeOnShop?: string[]; shops?: { posId: string; shopCode: string; storeName?: string }[]; mixSet?: boolean }>({
    queryKey: ["commission-duty", month, activeId],
    enabled: !!activeId,
    queryFn: async () => {
      const res = await fetch(`/api/commission/duty?month=${month}&counterId=${activeId}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });
  const monthShops = data?.shops ?? [];
  const multi = monthShops.length > 1;
  const selectedDoor = monthShops.find(shop => shop.posId === doorId) ?? (multi ? monthShops[0] : undefined);

  useEffect(() => {
    if (!multi) return;
    if (!monthShops.some(shop => shop.posId === doorId)) setDoorId(monthShops[0]?.posId || "");
  }, [multi, monthShops, doorId]);
  const { data: people = [] } = useQuery<any[]>({ queryKey: ["/api/commission/roster-users"] });
  const { data: locations = [] } = useQuery<PosLike[]>({ queryKey: ["/api/pos-locations"] });
  const { data: assignments = [] } = useQuery<{ userId: string; posId: string }[]>({ queryKey: ["/api/user-pos-assignments"] });

  const shopIds = useMemo(() => monthShops.map(shop => shop.posId), [data]);

  const shopLabel = (shop: { shopCode: string; storeName?: string }) => {
    const name = (shop.storeName || "").trim();
    if (!name || name.toUpperCase() === shop.shopCode.toUpperCase()) return shop.shopCode;
    return `${shop.shopCode} ${name}`;
  };

  const doorsFor = (c: any) => {
    if (c.id === counter?.id && monthShops.length > 0) return monthShops.length > 1 ? monthShops : [];
    const members = (c.members ?? []).filter((m: any) => m.posId);
    if (c.id === counter?.id && monthShops.length === 1) return [];
    if (c.code === "AEON" || members.length > 1) {
      return members.map((m: any) => ({ posId: m.posId as string, shopCode: m.shopCode as string, storeName: m.storeName as string | undefined }));
    }
    return [];
  };

  const labelFor = (c: any) => {
    const named = (c.members ?? []).find((m: any) => m.storeName);
    if (named?.storeName) return counterLabel(c.channel, named.storeName, c.name);
    const loc = (c.members ?? [])
      .map((m: any) => matchPos(locations, c.channel, m.shopCode))
      .find((item: PosLike | undefined) => item?.storeName);
    return loc ? counterLabel(c.channel, loc.storeName, c.name) : c.name;
  };

  const stationedId = useMemo(() => {
    if (!counter || month < PREFILL_FROM) return null;
    if (data?.stationedUserId) return data.stationedUserId;
    if (counter.stationedUserId) return counter.stationedUserId as string;
    if (shopIds.length === 0) return null;
    const shopSet = new Set(shopIds);
    const posIdsFor = (person: any) => {
      const fromRoster = person.posIds as string[] | undefined;
      const fromAssignments = assignments.filter(a => a.userId === person.id).map(a => a.posId);
      return Array.from(new Set([...(fromRoster ?? []), ...fromAssignments]));
    };
    const stationed = people.filter((p: any) => {
      const label = `${p.name || ""} ${p.username || ""}`.trim().toLowerCase();
      return p.role === "ba" && p.canViewHistory && !label.split(/\s+/).includes("batest") && posIdsFor(p).some(id => shopSet.has(id));
    });
    return stationed.length === 1 ? stationed[0].id : null;
  }, [data?.stationedUserId, counter, people, month, shopIds, assignments]);

  useEffect(() => {
    if (!counter) return;
    const saved = new Map((data?.days ?? []).map((d: any) => [d.date, d]));
    const onlyShop = monthShops.length === 1 ? monthShops[0].posId : null;
    setDays(monthDates(month).map(date => {
      const row = saved.get(date);
      if (row) {
        return {
          date,
          posId: monthShops.some(shop => shop.posId === row.posId) ? row.posId : (multi ? null : onlyShop),
          status: row.status,
          regularUserId: row.regularUserId || stationedId,
          partTimeUserId: row.partTimeUserId,
          substitutionType: row.substitutionType,
          coverHours: row.coverHours ?? null,
          note: row.note,
        };
      }
      return {
        date,
        posId: multi ? null : onlyShop,
        status: multi ? "" : "WORKED",
        regularUserId: multi ? null : stationedId,
        partTimeUserId: null,
        substitutionType: null,
        coverHours: null,
        note: null,
      };
    }));
  }, [data, counter, month, multi, stationedId, shopIds]);

  const bas = people.filter(p => p.role === "ba").slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const fullTimeBas = bas.filter(p => p.canViewHistory);
  const partTimeBas = bas.filter(p => !p.canViewHistory);
  const partTimers = [
    ...partTimeBas,
    ...people.filter((p: any) => p.role === "part_time" && !partTimeBas.some(person => person.id === p.id)),
  ].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const baById = new Map(bas.map(p => [p.id, p]));

  const fullTimeOnDoor = (posId: string | null) => {
    if (!posId) return fullTimeBas;
    return fullTimeBas.filter(person => (person.posIds as string[] | undefined)?.includes(posId));
  };
  const soleFullTime = (posId: string | null) => {
    const list = fullTimeOnDoor(posId);
    return list.length === 1 ? list[0].id : null;
  };

  const weeks = useMemo(() => days.map(day => {
    let next = day;
    if (!multi && stationedId && month >= PREFILL_FROM && !day.regularUserId) {
      next = { ...day, regularUserId: stationedId, status: day.status || "WORKED", posId: day.posId || shopIds[0] || null };
    }
    const sole = soleFullTime(next.posId);
    if (sole && !next.regularUserId) next = { ...next, regularUserId: sole };
    return next;
  }), [days, stationedId, month, shopIds, multi, fullTimeBas]);

  const save = useMutation({
    mutationFn: async () => {
      const payload = weeks.filter(d => multi || d.status).map(d => ({ ...d, status: d.status || "" }));
      await apiRequest("PUT", "/api/commission/duty", { counterId: activeId, month, days: payload });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["commission-duty"] });
      toast({ title: "Duty record saved" });
    },
    onError: (err: Error) => toast({ title: "Could not save", description: err.message, variant: "destructive" }),
  });

  const locked = data?.status === "locked";
  const unset = multi ? days.filter(d => !d.posId).length : 0;

  const update = (date: string, patch: Partial<Day>) => {
    setDays(prev => prev.map(d => d.date === date ? { ...d, ...patch } : d));
  };

  const applyBulk = () => {
    if (!bulkFrom || !bulkTo) return;
    setDays(prev => prev.map(d => {
      if (d.date < bulkFrom || d.date > bulkTo) return d;
      if (bulkStatus === "away") return { ...d, posId: null, status: "", substitutionType: null };
      const shop = multi ? (selectedDoor?.posId || null) : (monthShops[0]?.posId || d.posId);
      return { ...d, posId: shop, status: bulkStatus, regularUserId: d.regularUserId || stationedId, substitutionType: bulkStatus === "WORKED" ? null : (d.substitutionType || "planned") };
    }));
  };

  const fullTimeDays = weeks.filter(d => (multi ? d.posId === selectedDoor?.posId : true) && d.regularUserId && (baById.get(d.regularUserId)?.canViewHistory || d.regularUserId === stationedId)).length;
  const partTimeDays = days.filter(d => {
    const person = d.regularUserId ? baById.get(d.regularUserId) : null;
    return !!person && !person.canViewHistory;
  }).length;

  const stationedName = data?.stationedName || (counter?.stationedName as string | undefined) || bas.find(p => p.id === stationedId)?.name;
  const serverKnowsShop = !!data && Array.isArray(data.shopLabels);
  const fillNote = stationedName || !serverKnowsShop
    ? null
    : (data?.fullTimeOnShop?.length ?? 0) > 1
      ? `More than one full-time BA is assigned here: ${data?.fullTimeOnShop?.join(", ")}.`
      : (data?.shopLabels?.length ?? 0) === 0
        ? "This store is not linked to a shop, so the full-time BA cannot be filled in."
        : "No full-time BA with “Can view past sales data” is assigned to this shop.";
  const isFullTime = (userId: string | null) => {
    if (!userId) return false;
    if (userId === stationedId) return true;
    return !!baById.get(userId)?.canViewHistory;
  };
  const baTextClass = (userId: string | null) => {
    const person = userId ? baById.get(userId) : null;
    if (!person && userId !== stationedId) return "";
    return isFullTime(userId) ? FULL_TIME_TEXT : PART_TIME_TEXT;
  };

  const dayCardClass = (userId: string | null) => {
    const person = userId ? baById.get(userId) : null;
    if (!person && userId !== stationedId) return "bg-card";
    return isFullTime(userId)
      ? "bg-teal-50 border-teal-200 dark:bg-teal-950/40 dark:border-teal-800"
      : "bg-violet-50 border-violet-200 dark:bg-violet-950/40 dark:border-violet-800";
  };

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h2 className="text-xl font-semibold">Duty record</h2>
          <p className="text-sm text-muted-foreground">From October 2026, each day starts as Worked for the full-time BA assigned to that store. Change only the rest days, name the part-timer covering them, and choose how many hours she worked. Until you save, commission uses the 6-rest-day estimate.</p>
          {multi && (
            <p className="text-sm text-muted-foreground">Each AEON door is its own counter. Choose the door above, then mark the days she is there. {data?.mixSet ? "Doors come from Store combination." : "These are her usual doors. Change a month on Store combination."}</p>
          )}
        </div>
        <Input type="month" value={month} onChange={e => setMonth(e.target.value)} className="w-40" />
        <Select
          value={multi && selectedDoor ? `${activeId}::${selectedDoor.posId}` : activeId}
          onValueChange={value => {
            const [nextCounter, nextDoor] = value.split("::");
            setCounterId(nextCounter);
            if (nextDoor) setDoorId(nextDoor);
          }}
        >
          <SelectTrigger className="w-72"><SelectValue placeholder="Counter" /></SelectTrigger>
          <SelectContent>
            {counters.flatMap(c => {
              const doors = doorsFor(c);
              if (doors.length > 1) {
                return doors.map(shop => (
                  <SelectItem key={`${c.id}::${shop.posId}`} value={`${c.id}::${shop.posId}`}>
                    {counterLabel(c.channel, shopLabel(shop), c.name)}
                  </SelectItem>
                ));
              }
              return [<SelectItem key={c.id} value={c.id}>{labelFor(c)}</SelectItem>];
            })}
          </SelectContent>
        </Select>
        {stationedName && <span className={`text-sm font-medium ${FULL_TIME_TEXT}`}>Full-time BA: {stationedName}</span>}
        {fillNote && <span className="text-sm text-amber-700">{fillNote}</span>}
        {locked && <span className="text-sm text-amber-700">This month is locked</span>}
        {unset > 0 && <span className="text-sm text-amber-700">{unset} days still need a shop</span>}
      </div>

      <div className="flex flex-wrap items-center gap-4 text-xs">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-teal-600 dark:bg-teal-400" />
          <span className={`font-medium ${FULL_TIME_TEXT}`}>Full-time BA</span>
          <span className="text-muted-foreground">{fullTimeDays} {fullTimeDays === 1 ? "day" : "days"}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-violet-600 dark:bg-violet-400" />
          <span className={`font-medium ${PART_TIME_TEXT}`}>Part-time BA</span>
          <span className="text-muted-foreground">{partTimeDays} {partTimeDays === 1 ? "day" : "days"}</span>
        </span>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Mark a range</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap gap-2 items-end">
          <div><Label className="text-xs">From</Label><Input type="date" value={bulkFrom} onChange={e => setBulkFrom(e.target.value)} className="w-40" /></div>
          <div><Label className="text-xs">To</Label><Input type="date" value={bulkTo} onChange={e => setBulkTo(e.target.value)} className="w-40" /></div>
          <div>
            <Label className="text-xs">Status</Label>
            <Select value={bulkStatus} onValueChange={setBulkStatus}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                {multi && <SelectItem value="away">Not at this door</SelectItem>}
                {STATUSES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <Button type="button" variant="outline" onClick={applyBulk} disabled={locked}>Apply</Button>
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
        {weeks.map(day => {
          const elsewhere = multi && !!day.posId && day.posId !== selectedDoor?.posId;
          const otherDoor = monthShops.find(shop => shop.posId === day.posId);
          const here = !multi || day.posId === selectedDoor?.posId;
          return (
          <div key={day.date} className={`rounded-lg border p-2 space-y-1 ${elsewhere ? "bg-muted/40" : dayCardClass(here ? day.regularUserId : null)}`}>
            <div className="text-xs font-medium">{day.date.slice(8)}</div>
            {elsewhere ? (
              <p className="text-xs text-muted-foreground">At {otherDoor ? shopLabel(otherDoor) : "the other door"}</p>
            ) : (
            <Select
              value={multi ? ((here && day.posId) ? (day.status || "away") : "away") : (day.status || "WORKED")}
              onValueChange={v => update(day.date, v === "away" ? {
                status: "",
                posId: null,
                substitutionType: null,
              } : {
                status: v,
                posId: multi ? (selectedDoor?.posId || null) : (day.posId || monthShops[0]?.posId || null),
                regularUserId: day.regularUserId || stationedId,
                substitutionType: v === "WORKED" ? null : (day.substitutionType || "planned"),
                coverHours: v === "WORKED" ? null : day.coverHours,
              })}
            >
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {multi && <SelectItem value="away">Not at this door</SelectItem>}
                {STATUSES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
            )}
            {!elsewhere && day.status && day.status !== "WORKED" && day.posId && (
              <>
                <Select value={day.substitutionType || "planned"} onValueChange={v => update(day.date, { substitutionType: v })}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="planned">Planned cover</SelectItem>
                    <SelectItem value="unexpected">Unexpected</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={day.partTimeUserId || "none"} onValueChange={v => update(day.date, { partTimeUserId: v === "none" ? null : v })}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Part-timer" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Part-timer</SelectItem>
                    {partTimers.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                {!soleFullTime(day.posId) && (bas.length > 0 || stationedId) && (
                  <Select value={day.regularUserId || "none"} onValueChange={v => update(day.date, { regularUserId: v === "none" ? null : v })}>
                    <SelectTrigger className={`h-8 text-xs font-medium ${baTextClass(day.regularUserId)}`}><SelectValue placeholder="BA" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Regular BA</SelectItem>
                      {fullTimeBas.map(p => <SelectItem key={p.id} value={p.id} className={FULL_TIME_TEXT}>{p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
                <Select value={day.coverHours ? String(day.coverHours) : "none"} onValueChange={v => update(day.date, { coverHours: v === "none" ? null : Number(v) })}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="No. of hours" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No. of hours</SelectItem>
                    {Array.from({ length: 10 }, (_, i) => i + 1).map(n => <SelectItem key={n} value={String(n)}>{n} {n === 1 ? "hr" : "hrs"}</SelectItem>)}
                  </SelectContent>
                </Select>
              </>
            )}
            {!elsewhere && (here && day.posId) && (bas.length > 0 || stationedId) && (!day.status || day.status === "WORKED") && (
              <Select value={day.regularUserId || "none"} onValueChange={v => update(day.date, { regularUserId: v === "none" ? null : v })}>
                <SelectTrigger className={`h-8 text-xs font-medium ${baTextClass(day.regularUserId)}`}><SelectValue placeholder="BA" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Regular BA</SelectItem>
                  {stationedId && stationedName && !bas.some(p => p.id === stationedId) && (
                    <SelectItem value={stationedId} className={FULL_TIME_TEXT}>{stationedName}</SelectItem>
                  )}
                  {fullTimeBas.length > 0 && (
                    <SelectGroup>
                      <SelectLabel className={`pl-2 text-xs uppercase tracking-wide ${FULL_TIME_TEXT}`}>Full time</SelectLabel>
                      {fullTimeBas.map(p => <SelectItem key={p.id} value={p.id} className={FULL_TIME_TEXT}>{p.name}</SelectItem>)}
                    </SelectGroup>
                  )}
                  {partTimeBas.length > 0 && (
                    <SelectGroup>
                      <SelectLabel className={`pl-2 text-xs uppercase tracking-wide ${PART_TIME_TEXT}`}>Part time</SelectLabel>
                      {partTimeBas.map(p => <SelectItem key={p.id} value={p.id} className={PART_TIME_TEXT}>{p.name}</SelectItem>)}
                    </SelectGroup>
                  )}
                </SelectContent>
              </Select>
            )}
          </div>
          );
        })}
      </div>
      <Button onClick={() => save.mutate()} disabled={locked || save.isPending}>Save duty record</Button>
    </div>
  );
}
