import { useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, Redirect } from "wouter";
import { useAuth } from "@/App";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { overallAchievement } from "@shared/commission";
import { formatHk, hkMonth } from "@shared/hkTime";

type BrandRow = {
  brandId: string;
  name: string;
  target: number;
  actual: number;
  priority: boolean;
};

function money(n: number) {
  return Math.round(n);
}

function triedAchievement(brands: BrandRow[], sim: Record<string, number>): number | null {
  const counted = brands.filter(b => b.target > 0);
  const moved = counted.some(b => b.priority && (sim[b.brandId] ?? b.actual) > Math.min(b.actual, b.target) + 0.5);
  if (!moved) return null;
  return overallAchievement(counted.map(b => ({
    target: b.target,
    actual: b.priority ? Math.min(sim[b.brandId] ?? b.actual, b.target) : b.actual,
  })));
}

function paceTone(actualPct: number): { fill: string; extend: string; edge: string } {
  if (actualPct >= 100) return { fill: "bg-green-600", extend: "bg-green-600/35", edge: "border-green-700" };
  if (actualPct >= 70) return { fill: "bg-yellow-400", extend: "bg-yellow-400/80", edge: "border-yellow-600" };
  if (actualPct >= 30) return { fill: "bg-orange-500", extend: "bg-orange-500/40", edge: "border-orange-600" };
  return { fill: "bg-red-600", extend: "bg-red-600/35", edge: "border-red-700" };
}

function BrandProgressBar({
  brand,
  value,
  onChange,
  paceColor,
}: {
  brand: BrandRow;
  value: number;
  onChange: (next: number) => void;
  paceColor?: boolean;
}) {
  const target = brand.target;
  const actual = Math.max(0, brand.actual);
  const trackRef = useRef<HTMLDivElement>(null);
  const extendRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const pctRef = useRef<HTMLSpanElement>(null);
  const captionRef = useRef<HTMLParagraphElement>(null);
  const latest = useRef(value);
  const dragging = useRef(false);
  const live = useRef({ floor: 0, target, actual, over: false, onChange });
  const listeners = useRef<{ move: (e: PointerEvent) => void; up: (e: PointerEvent) => void } | null>(null);

  const floor = Math.min(actual, target);
  const over = actual >= target;
  live.current = { floor, target, actual, over, onChange };

  if (!listeners.current) {
    const paint = (amount: number) => {
      const m = live.current;
      const shown = Math.min(Math.max(amount, m.floor), m.target);
      latest.current = shown;
      const shownPct = !(m.target > 0) || m.over ? 100 : (shown / m.target) * 100;
      const actualPct = m.over || !(m.target > 0) ? 100 : (m.actual / m.target) * 100;
      const movedNow = !m.over && shown > m.floor + 0.5;
      if (extendRef.current) {
        extendRef.current.style.width = `${shownPct}%`;
        extendRef.current.style.display = movedNow ? "" : "none";
      }
      if (fillRef.current) fillRef.current.style.width = `${Math.min(actualPct, shownPct)}%`;
      if (thumbRef.current) thumbRef.current.style.left = `${shownPct}%`;
      if (pctRef.current && m.target > 0) {
        const ach = m.over ? (m.actual / m.target) * 100 : (shown / m.target) * 100;
        pctRef.current.textContent = `${Math.round(ach * 10) / 10}%`;
      }
      if (captionRef.current && !m.over) {
        captionRef.current.textContent = movedNow
          ? `${formatHk(m.actual)} so far · ${formatHk(money(shown))} by month end / ${formatHk(m.target)}`
          : `${formatHk(m.actual)} so far / ${formatHk(m.target)}`;
      }
      const track = trackRef.current;
      if (track) {
        track.setAttribute("aria-valuenow", String(Math.round(shown)));
        track.setAttribute("aria-valuetext", `${formatHk(shown)} of ${formatHk(m.target)}`);
      }
    };
    const move = (e: PointerEvent) => {
      const track = trackRef.current;
      if (!dragging.current || !track) return;
      const rect = track.getBoundingClientRect();
      if (!(rect.width > 0)) return;
      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      paint(ratio * live.current.target);
    };
    const up = (e: PointerEvent) => {
      if (!dragging.current) return;
      dragging.current = false;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      try { trackRef.current?.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      live.current.onChange(latest.current);
    };
    listeners.current = { move, up };
  }

  useEffect(() => {
    const current = listeners.current;
    return () => {
      dragging.current = false;
      if (!current) return;
      window.removeEventListener("pointermove", current.move);
      window.removeEventListener("pointerup", current.up);
      window.removeEventListener("pointercancel", current.up);
    };
  }, []);

  if (!(target > 0)) {
    return (
      <div className="space-y-1">
        <div className="flex justify-between gap-3 text-sm">
          <span className="font-medium">{brand.name}</span>
          <span className="tabular-nums text-muted-foreground">{formatHk(actual)} · no target</span>
        </div>
      </div>
    );
  }

  const shown = Math.min(Math.max(value, floor), target);
  const actualPct = over ? 100 : (actual / target) * 100;
  const shownPct = over ? 100 : (shown / target) * 100;
  const achPct = over
    ? Math.round((actual / target) * 1000) / 10
    : Math.round((shown / target) * 1000) / 10;
  const moved = !over && shown > floor + 0.5;
  const tone = paceColor
    ? paceTone((actual / target) * 100)
    : { fill: "bg-primary", extend: "bg-primary/35", edge: "border-primary" };

  function commit(next: number) {
    latest.current = next;
    onChange(next);
  }

  return (
    <div className="space-y-1.5">
      <div className="flex justify-between gap-3 text-sm">
        <span className="font-medium">{brand.name}</span>
        <span ref={pctRef} className="tabular-nums">{achPct}%</span>
      </div>
      <div
        ref={trackRef}
        className={`relative h-8 rounded-full bg-muted touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${over ? "" : "cursor-ew-resize"}`}
        role="slider"
        tabIndex={over ? -1 : 0}
        aria-label={`${brand.name} month-end sales`}
        aria-valuemin={Math.round(floor)}
        aria-valuemax={Math.round(target)}
        aria-valuenow={Math.round(shown)}
        aria-valuetext={`${formatHk(shown)} of ${formatHk(target)}`}
        aria-disabled={over}
        onPointerDown={e => {
          if (over || !listeners.current) return;
          dragging.current = true;
          const el = e.currentTarget;
          try { if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId); } catch { /* nothing held */ }
          window.addEventListener("pointermove", listeners.current.move);
          window.addEventListener("pointerup", listeners.current.up);
          window.addEventListener("pointercancel", listeners.current.up);
          listeners.current.move(e.nativeEvent);
        }}
        onKeyDown={e => {
          if (over) return;
          const step = Math.max(100, Math.round(target / 40));
          if (e.key === "ArrowRight" || e.key === "ArrowUp") {
            e.preventDefault();
            commit(Math.min(target, shown + step));
          }
          if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
            e.preventDefault();
            commit(Math.max(floor, shown - step));
          }
          if (e.key === "Home") {
            e.preventDefault();
            commit(floor);
          }
          if (e.key === "End") {
            e.preventDefault();
            commit(target);
          }
        }}
      >
        <div className="pointer-events-none absolute inset-y-1 left-1 right-1">
          <div className="relative h-full overflow-hidden rounded-full">
            <div ref={extendRef} className={`absolute inset-y-0 left-0 rounded-full ${tone.extend}`} style={{ width: `${shownPct}%`, display: moved ? undefined : "none" }} />
            <div ref={fillRef} className={`absolute inset-y-0 left-0 rounded-full ${tone.fill}`} style={{ width: `${Math.min(actualPct, shownPct)}%` }} />
          </div>
          {!over && (
            <div
              ref={thumbRef}
              className={`absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-background shadow-sm ${tone.edge}`}
              style={{ left: `${shownPct}%` }}
            />
          )}
        </div>
      </div>
      <p ref={captionRef} className="text-xs text-muted-foreground tabular-nums">
        {over
          ? actual > target
            ? `${formatHk(actual)} so far, already over ${formatHk(target)}`
            : `${formatHk(actual)} so far, at the target`
          : moved
            ? `${formatHk(actual)} so far · ${formatHk(money(shown))} by month end / ${formatHk(target)}`
            : `${formatHk(actual)} so far / ${formatHk(target)}`}
      </p>
    </div>
  );
}

function basisLabel(basis: string, incomplete: boolean) {
  if (basis === "estimated") return "Estimated, no duty record";
  if (basis === "actual") return incomplete ? "Actual · duty incomplete" : "Actual";
  return incomplete ? "Provisional · duty incomplete" : "Provisional";
}

export default function MyCommission() {
  const { user } = useAuth();
  const [month, setMonth] = useState(hkMonth());
  const [counterId, setCounterId] = useState("");
  const [projected, setProjected] = useState("");
  const [restDays, setRestDays] = useState("");
  const [sim, setSim] = useState<Record<string, number>>({});

  const query = `/api/pay/me?month=${month}` +
    (counterId ? `&counterId=${counterId}` : "") +
    (projected !== "" ? `&projected=${projected}` : "") +
    (restDays !== "" ? `&restDays=${restDays}` : "");
  const { data } = useQuery<any>({
    queryKey: ["pay-me", query],
    enabled: user?.role === "ba",
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await fetch(query, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });

  const serverMarksPriority = typeof data?.brands?.[0]?.priority === "boolean";
  const { data: catalog } = useQuery<any[]>({
    queryKey: ["/api/brands"],
    enabled: user?.role === "ba" && !!data?.brands?.length && !serverMarksPriority,
    queryFn: async () => {
      const res = await fetch("/api/brands", { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });
  const { data: availability } = useQuery<any[]>({
    queryKey: ["/api/brand-pos-availability"],
    enabled: user?.role === "ba" && !!data?.brands?.length && !serverMarksPriority,
    queryFn: async () => {
      const res = await fetch("/api/brand-pos-availability", { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });

  const memberPos = new Set<string>((data?.counter?.members ?? []).map((m: { posId?: string | null }) => m.posId).filter((id: string | null | undefined): id is string => !!id));
  const nameToId = new Map<string, string>((catalog ?? []).map((b: { name: string; id: string }) => [b.name, b.id]));
  const priorityIds = new Set<string>(
    (availability ?? [])
      .filter((row: { isPriority?: boolean; posId?: string }) => !!row.isPriority && !!row.posId && memberPos.has(row.posId))
      .map((row: { brandId: string }) => row.brandId),
  );
  const brands: BrandRow[] = (data?.brands ?? []).map((b: { brandId?: string; name: string; target: number; actual: number; priority?: boolean }) => {
    const brandId = b.brandId || nameToId.get(b.name) || b.name;
    return {
      brandId,
      name: b.name,
      target: Number(b.target) || 0,
      actual: Number(b.actual) || 0,
      priority: typeof b.priority === "boolean" ? b.priority : priorityIds.has(brandId),
    };
  });
  const byName = (a: BrandRow, b: BrandRow) => a.name.localeCompare(b.name);
  const priorityBrands = brands.filter(b => b.priority).sort(byName);
  const otherBrands = brands.filter(b => !b.priority).sort(byName);

  const tried = triedAchievement(brands, sim);

  useEffect(() => {
    setSim({});
  }, [month, counterId]);

  if (user?.role !== "ba") return <Redirect to="/" />;
  if (data && !data.counter) {
    return (
      <div className="p-6 max-w-lg mx-auto space-y-3">
        <h1 className="text-xl font-semibold">My commission</h1>
        <p className="text-sm text-muted-foreground">Your shop is not part of this commission scheme.</p>
        <Link href="/"><Button variant="outline">Back to sales entry</Button></Link>
      </div>
    );
  }

  const usingTry = tried != null && !!data;
  const triedClamped = usingTry ? Math.max(0, Math.min(1, tried as number)) : null;
  const shownAch = triedClamped ?? data?.achievementSoFar ?? 0;
  const pct = Math.round(shownAch * 1000) / 10;
  const commission = data && triedClamped != null ? (data.G ?? 0) + (data.E ?? 0) * triedClamped : data?.commission;
  const income = data && triedClamped != null ? ((data.income ?? 0) - (data.commission ?? 0)) + (commission ?? 0) : data?.income;

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-3xl mx-auto">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">My commission</h1>
          <p className="text-sm text-muted-foreground">{data?.counter?.name} · {data ? basisLabel(data.basis, data.dutyIncomplete) : ""}</p>
        </div>
        <Link href="/"><Button variant="ghost" size="sm">Sales entry</Button></Link>
      </div>
      <div className="flex flex-wrap gap-2">
        <Input type="month" value={month} onChange={e => setMonth(e.target.value)} className="w-40" />
        {(data?.counters?.length ?? 0) > 1 && (
          <Select value={data.counter.id} onValueChange={setCounterId}>
            <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
            <SelectContent>{data.counters.map((c: any) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
      </div>

      <div className="grid sm:grid-cols-3 gap-3">
        <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">Counted sales so far</div><div className="text-lg font-semibold">{formatHk(data?.countedSoFar)}</div></CardContent></Card>
        <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">{tried != null ? "Brand achievement, month-end try" : "Brand achievement"}</div><div className="text-lg font-semibold">{pct}%</div></CardContent></Card>
        <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">Projected income</div><div className="text-lg font-semibold">{formatHk(income)}</div></CardContent></Card>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Projection</CardTitle></CardHeader>
        <CardContent className="grid sm:grid-cols-2 gap-3 text-sm">
          <div>Run-rate suggestion: <span className="font-medium">{formatHk(data?.suggested)}</span></div>
          <div>Working-day suggestion: <span className="font-medium">{formatHk(data?.dutyAware)}</span></div>
          <div>
            <Label className="text-xs">Your projected counter sales</Label>
            <Input value={projected} placeholder={data ? String(Math.round(data.suggested ?? 0)) : ""} onChange={e => setProjected(e.target.value)} />
          </div>
          {!data?.hasDuty && (
            <div>
              <Label className="text-xs">Expected rest days</Label>
              <Input value={restDays} placeholder={String(data?.defaultRestDays ?? 6)} onChange={e => setRestDays(e.target.value)} />
            </div>
          )}
          <div className="sm:col-span-2 grid grid-cols-2 gap-2">
            <div>Guaranteed {formatHk(data?.G)}</div>
            <div>Extra {formatHk(data?.E)}</div>
            <div>Commission {formatHk(commission)}</div>
            <div>{user?.canViewHistory ? "Basic salary" : "Hourly rate"} {formatHk(user?.canViewHistory ? data?.salary : data?.hourlyRate)}</div>
          </div>
          {data?.next && (
            <p className="sm:col-span-2 text-muted-foreground">
              {formatHk(data.next.salesNeeded)} more counted sales reaches the next band and adds about {formatHk(data.next.extraCommission)} in commission at the current achievement.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Brand progress</CardTitle>
          <CardDescription>
            Drag a bar to the right to try a higher result by the end of the month. It cannot move below sales already recorded. Priority brands set the commission percentage. Other brands are shown separately and do not change that percentage.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6 text-sm">
          {brands.length === 0 && <p className="text-muted-foreground">No published targets for this month yet.</p>}
          {brands.length > 0 && (
            <div className="flex justify-end">
              <Button type="button" variant="ghost" size="sm" onClick={() => setSim({})} disabled={Object.keys(sim).length === 0}>
                Use sales so far
              </Button>
            </div>
          )}
          {priorityBrands.length > 0 && (
            <section className="space-y-4" aria-label="Priority brands">
              <h2 className="text-sm font-semibold">Priority brands</h2>
              <p className="text-xs text-muted-foreground">Colour is sales so far, not the month-end try. Under 30% red, 30–69% orange, 70–99% yellow, 100% or more green.</p>
              {priorityBrands.map(b => (
                <BrandProgressBar
                  key={b.brandId}
                  brand={b}
                  paceColor
                  value={sim[b.brandId] ?? b.actual}
                  onChange={next => setSim(prev => ({ ...prev, [b.brandId]: next }))}
                />
              ))}
            </section>
          )}
          {otherBrands.length > 0 && (
            <section className="space-y-4" aria-label="Other brands">
              <h2 className="text-sm font-semibold">Other brands</h2>
              {otherBrands.map(b => (
                <BrandProgressBar
                  key={b.brandId}
                  brand={b}
                  value={sim[b.brandId] ?? b.actual}
                  onChange={next => setSim(prev => ({ ...prev, [b.brandId]: next }))}
                />
              ))}
            </section>
          )}
        </CardContent>
      </Card>

      {data?.counter?.aeon && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Shop days</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-1">
            {(data.days ?? []).map((d: any) => (
              <span key={d.date} className="text-[11px] rounded border px-1.5 py-0.5" title={d.status || "Not set"}>
                {d.date.slice(8)} {d.shop || "—"}
              </span>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">{user?.canViewHistory ? "Basic salary" : "Hourly rate"}</CardTitle></CardHeader>
        <CardContent className="text-sm">
          <p>{user?.canViewHistory ? "Basic salary" : "Hourly rate"} for {month}: <span className="font-medium">{formatHk(user?.canViewHistory ? data?.salary : data?.hourlyRate)}</span></p>
          <p className="text-xs text-muted-foreground mt-1">This is set in Settings. You can see it here, and it cannot be changed from this page.</p>
        </CardContent>
      </Card>
    </div>
  );
}
