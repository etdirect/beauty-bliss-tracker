import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { countDutyRoster } from "@shared/commission";
import { hkMonth, monthDates } from "@shared/hkTime";
import { counterLabel, matchPos, type PosLike } from "@shared/scheme";
import { ControlCard, Field, OfficeHeader, OfficePage, StickyActions, touchControl } from "@/components/office/page-shell";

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

const dayControl = "h-7 px-2 py-0 text-xs [&>svg]:h-3 [&>svg]:w-3";

type Day = {
  date: string;
  posId: string | null;
  status: string;
  regularUserId: string | null;
  partTimeUserId: string | null;
  substitutionType: string | null;
  coverHours: number | null;
  partTimeUserId2: string | null;
  coverHours2: number | null;
  note: string | null;
};

function CoverPick({
  people, userId, hours, userPlaceholder, hoursPlaceholder, onUser, onHours,
}: {
  people: { id: string; name: string }[];
  userId: string | null;
  hours: number | null;
  userPlaceholder: string;
  hoursPlaceholder: string;
  onUser: (id: string | null) => void;
  onHours: (hours: number | null) => void;
}) {
  return (
    <>
      <Select value={userId || "none"} onValueChange={v => onUser(v === "none" ? null : v)}>
        <SelectTrigger className={dayControl}><SelectValue placeholder={userPlaceholder} /></SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{userPlaceholder}</SelectItem>
          {people.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
        </SelectContent>
      </Select>
      <Select value={hours ? String(hours) : "none"} onValueChange={v => onHours(v === "none" ? null : Number(v))}>
        <SelectTrigger className={dayControl}><SelectValue placeholder={hoursPlaceholder} /></SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{hoursPlaceholder}</SelectItem>
          {Array.from({ length: 10 }, (_, i) => i + 1).map(n => <SelectItem key={n} value={String(n)}>{n} {n === 1 ? "hr" : "hrs"}</SelectItem>)}
        </SelectContent>
      </Select>
    </>
  );
}

// Full-time BA = "Can view past sales data" is on. Part-time BA = that box is off.
const FULL_TIME_TEXT = "text-teal-800 dark:text-teal-300";
const PART_TIME_TEXT = "text-violet-800 dark:text-violet-300";

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function shiftIsoDate(date: string, deltaDays: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/** 0 = Monday … 6 = Sunday, from the calendar date itself. */
function mondayIndex(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const sundayBased = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return (sundayBased + 6) % 7;
}

function weekdayLabel(date: string) {
  return WEEKDAY_LABELS[mondayIndex(date)];
}

type CalendarCell = { date: string; day: Day | null };

/** Current month, plus grey leading/trailing days so each column is one weekday. */
function calendarCells(days: Day[]): CalendarCell[] {
  if (days.length === 0) return [];
  const first = days[0].date;
  const last = days[days.length - 1].date;
  const cells: CalendarCell[] = [];
  for (let i = mondayIndex(first); i > 0; i--) cells.push({ date: shiftIsoDate(first, -i), day: null });
  for (const day of days) cells.push({ date: day.date, day });
  const trailing = (7 - (cells.length % 7)) % 7;
  for (let i = 1; i <= trailing; i++) cells.push({ date: shiftIsoDate(last, i), day: null });
  return cells;
}

function OutsideDay({ date }: { date: string }) {
  return (
    <div
      className="h-full min-w-0 rounded-lg border bg-muted/70 p-2 text-muted-foreground"
      aria-label={`${weekdayLabel(date)} ${date}, outside this month`}
    >
      <div className="flex items-baseline justify-between gap-1">
        <div className="text-xs font-semibold">{weekdayLabel(date)} {date.slice(8)}</div>
        <div className="text-[10px]">{date.slice(5)}</div>
      </div>
    </div>
  );
}

function DayCard({
  day, elsewhere, otherLabel, here, multi, shopPosId, fallbackShopId,
  stationedId, stationedName, bas, fullTimeBas, partTimeBas, partTimers, textClass, cardClass, onChange,
}: {
  day: Day;
  elsewhere: boolean;
  otherLabel: string;
  here: boolean;
  multi: boolean;
  shopPosId: string | null;
  fallbackShopId: string | null;
  stationedId: string | null;
  stationedName?: string;
  bas: any[];
  fullTimeBas: any[];
  partTimeBas: any[];
  partTimers: any[];
  textClass: string;
  cardClass: string;
  onChange: (date: string, patch: Partial<Day>) => void;
}) {
  const [secondOpen, setSecondOpen] = useState(false);
  const showSecond = secondOpen || !!day.partTimeUserId2 || day.coverHours2 != null;
  const others = (chosen: string | null) => partTimers.filter(p => p.id !== chosen);
  return (
    <div className={`h-full min-w-0 rounded-lg border p-2 space-y-1 ${elsewhere ? "bg-muted/40" : cardClass}`}>
      <div className="flex items-baseline justify-between gap-1">
        <div className="text-xs font-semibold">{weekdayLabel(day.date)} {day.date.slice(8)}</div>
        <div className="text-[10px] text-muted-foreground">{day.date.slice(5)}</div>
      </div>
      {elsewhere ? (
        <p className="text-sm text-muted-foreground">At {otherLabel}</p>
      ) : (
        <Select
          value={multi ? ((here && day.posId) ? (day.status || "away") : "away") : (day.status || "WORKED")}
          onValueChange={v => onChange(day.date, v === "away" ? {
            status: "",
            posId: null,
            substitutionType: null,
            partTimeUserId2: null,
            coverHours2: null,
          } : {
            status: v,
            posId: multi ? shopPosId : (day.posId || fallbackShopId),
            regularUserId: day.regularUserId || stationedId,
            substitutionType: v === "WORKED" ? null : (day.substitutionType || "planned"),
            coverHours: v === "WORKED" ? null : day.coverHours,
            partTimeUserId2: v === "WORKED" ? null : day.partTimeUserId2,
            coverHours2: v === "WORKED" ? null : day.coverHours2,
          })}
        >
          <SelectTrigger className={dayControl} aria-label={`${weekdayLabel(day.date)} ${day.date.slice(8)} status`}><SelectValue /></SelectTrigger>
          <SelectContent>
            {multi && <SelectItem value="away">Not at this door</SelectItem>}
            {STATUSES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
      {!elsewhere && day.status && day.status !== "WORKED" && day.posId && (
        <>
          <Select value={day.substitutionType || "planned"} onValueChange={v => onChange(day.date, { substitutionType: v })}>
            <SelectTrigger className={dayControl}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="planned">Planned cover</SelectItem>
              <SelectItem value="unexpected">Unexpected</SelectItem>
            </SelectContent>
          </Select>
          <CoverPick
            people={others(day.partTimeUserId2)}
            userId={day.partTimeUserId}
            hours={day.coverHours}
            userPlaceholder="Part-timer"
            hoursPlaceholder="No. of hours"
            onUser={id => onChange(day.date, {
              partTimeUserId: id,
              ...(id && id === day.partTimeUserId2 ? { partTimeUserId2: null } : {}),
            })}
            onHours={coverHours => onChange(day.date, { coverHours })}
          />
          {showSecond ? (
            <div className="space-y-1 rounded-md border border-dashed p-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">Second part-timer</span>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-8 px-2 text-xs"
                  onClick={() => {
                    setSecondOpen(false);
                    onChange(day.date, { partTimeUserId2: null, coverHours2: null });
                  }}
                >
                  Remove
                </Button>
              </div>
              <CoverPick
                people={others(day.partTimeUserId)}
                userId={day.partTimeUserId2}
                hours={day.coverHours2}
                userPlaceholder="Second part-timer"
                hoursPlaceholder="Her hours"
                onUser={id => onChange(day.date, { partTimeUserId2: id })}
                onHours={coverHours2 => onChange(day.date, { coverHours2 })}
              />
            </div>
          ) : (
            <Button type="button" variant="outline" className="h-7 w-full px-2 text-xs" onClick={() => setSecondOpen(true)}>
              Add a second part-timer
            </Button>
          )}
        </>
      )}
      {!elsewhere && (here && day.posId) && (bas.length > 0 || stationedId) && (!day.status || day.status === "WORKED") && (
        <Select value={day.regularUserId || "none"} onValueChange={v => onChange(day.date, { regularUserId: v === "none" ? null : v })}>
          <SelectTrigger className={`${dayControl} font-medium ${textClass}`}><SelectValue placeholder="BA" /></SelectTrigger>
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
}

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
          partTimeUserId2: row.partTimeUserId2 ?? null,
          coverHours2: row.coverHours2 ?? null,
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
        partTimeUserId2: null,
        coverHours2: null,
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
      if (bulkStatus === "away") return { ...d, posId: null, status: "", substitutionType: null, partTimeUserId2: null, coverHours2: null };
      const shop = multi ? (selectedDoor?.posId || null) : (monthShops[0]?.posId || d.posId);
      return { ...d, posId: shop, status: bulkStatus, regularUserId: d.regularUserId || stationedId, substitutionType: bulkStatus === "WORKED" ? null : (d.substitutionType || "planned") };
    }));
  };

  const isFullTimeUser = (userId: string) => userId === stationedId || !!baById.get(userId)?.canViewHistory;
  const isPartTimeRegular = (userId: string) => {
    const person = baById.get(userId);
    return !!person && !person.canViewHistory;
  };
  const { fullTimeDays, partTimeDays } = countDutyRoster(
    weeks,
    isFullTimeUser,
    isPartTimeRegular,
    multi ? selectedDoor?.posId : null,
  );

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
    <OfficePage className="w-full min-w-0">
      <OfficeHeader
        title="Duty record"
        description="From October 2026, each day starts as Worked for the full-time BA assigned to that store. Change only the rest days, name the part-timer covering them, and choose how many hours she worked. If the day is split, add a second part-timer and her hours. Until you save, commission uses the 6-rest-day estimate."
      >
        {multi && (
          <p className="text-sm text-muted-foreground">Each AEON door is its own counter. Choose the door above, then mark the days she is there. Who is assigned follows the ticks in Settings → Users.</p>
        )}
      </OfficeHeader>

      <ControlCard>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Month">
            <Input type="month" value={month} onChange={e => setMonth(e.target.value)} className={touchControl} />
          </Field>
          <Field label="Counter">
            <Select
              value={multi && selectedDoor ? `${activeId}::${selectedDoor.posId}` : activeId}
              onValueChange={value => {
                const [nextCounter, nextDoor] = value.split("::");
                setCounterId(nextCounter);
                if (nextDoor) setDoorId(nextDoor);
              }}
            >
              <SelectTrigger className={touchControl}><SelectValue placeholder="Counter" /></SelectTrigger>
              <SelectContent>
                {counters.flatMap(c => {
                  const doors = doorsFor(c);
                  if (doors.length > 1) {
                    return doors.map((shop: { posId: string; shopCode: string; storeName?: string }) => (
                      <SelectItem key={`${c.id}::${shop.posId}`} value={`${c.id}::${shop.posId}`}>
                        {counterLabel(c.channel, shopLabel(shop), c.name)}
                      </SelectItem>
                    ));
                  }
                  return [<SelectItem key={c.id} value={c.id}>{labelFor(c)}</SelectItem>];
                })}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-sm">
          {stationedName && <span className={`font-medium ${FULL_TIME_TEXT}`}>Full-time BA: {stationedName}</span>}
          {fillNote && <span className="text-amber-700">{fillNote}</span>}
          {locked && <span className="text-amber-700">This month is locked</span>}
          {unset > 0 && <span className="text-amber-700">{unset} days still need a shop</span>}
        </div>
      </ControlCard>

      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-teal-200 bg-teal-50 p-3 dark:border-teal-800 dark:bg-teal-950/40">
          <div className={`text-xs font-medium ${FULL_TIME_TEXT}`}>Full-time BA</div>
          <div className="text-lg font-semibold tabular-nums">{fullTimeDays} {fullTimeDays === 1 ? "day" : "days"}</div>
        </div>
        <div className="rounded-xl border border-violet-200 bg-violet-50 p-3 dark:border-violet-800 dark:bg-violet-950/40">
          <div className={`text-xs font-medium ${PART_TIME_TEXT}`}>Part-time BA</div>
          <div className="text-lg font-semibold tabular-nums">{partTimeDays} {partTimeDays === 1 ? "day" : "days"}</div>
        </div>
      </div>

      <ControlCard>
        <div className="text-sm font-semibold mb-3">Mark a range</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Field label="From"><Input type="date" value={bulkFrom} onChange={e => setBulkFrom(e.target.value)} className={touchControl} /></Field>
          <Field label="To"><Input type="date" value={bulkTo} onChange={e => setBulkTo(e.target.value)} className={touchControl} /></Field>
          <Field label="Status">
            <Select value={bulkStatus} onValueChange={setBulkStatus}>
              <SelectTrigger className={touchControl}><SelectValue /></SelectTrigger>
              <SelectContent>
                {multi && <SelectItem value="away">Not at this door</SelectItem>}
                {STATUSES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <div className="flex items-end">
            <Button type="button" variant="outline" className="h-11 w-full sm:h-9" onClick={applyBulk} disabled={locked}>Apply</Button>
          </div>
        </div>
      </ControlCard>

      <div className="overflow-x-auto">
        <div className="grid w-full min-w-[42rem] grid-cols-7 items-stretch gap-1.5">
          {WEEKDAY_LABELS.map(label => (
            <div key={label} className="px-1 pb-1 text-center text-xs font-semibold tracking-wide text-muted-foreground">
              {label}
            </div>
          ))}
          {calendarCells(weeks).map(cell => {
            if (!cell.day) return <OutsideDay key={cell.date} date={cell.date} />;
            const day = cell.day;
            const elsewhere = multi && !!day.posId && day.posId !== selectedDoor?.posId;
            const otherDoor = monthShops.find(shop => shop.posId === day.posId);
            const here = !multi || day.posId === selectedDoor?.posId;
            return (
              <DayCard
                key={day.date}
                day={day}
                elsewhere={elsewhere}
                otherLabel={otherDoor ? shopLabel(otherDoor) : "the other door"}
                here={here}
                multi={multi}
                shopPosId={selectedDoor?.posId || null}
                fallbackShopId={monthShops[0]?.posId || null}
                stationedId={stationedId}
                stationedName={stationedName}
                bas={bas}
                fullTimeBas={fullTimeBas}
                partTimeBas={partTimeBas}
                partTimers={partTimers}
                textClass={baTextClass(day.regularUserId)}
                cardClass={dayCardClass(here ? day.regularUserId : null)}
                onChange={update}
              />
            );
          })}
        </div>
      </div>
      <StickyActions>
        <Button className="h-11 sm:h-9" onClick={() => save.mutate()} disabled={locked || save.isPending}>Save duty record</Button>
      </StickyActions>
    </OfficePage>
  );
}
