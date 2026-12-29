import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/App";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { formatHk, hkMonth } from "@shared/hkTime";
import { ControlCard, Field, OfficeHeader, OfficePage, Stat, StatGrid, touchControl } from "@/components/office/page-shell";

type PayWorkPhase = "loading" | "saving" | "calculating" | "failed";
type PayAction = "lock" | "reopen";

function basisLabel(basis: string, incomplete: boolean) {
  if (basis === "estimated") return "Estimated, no duty record";
  if (basis === "actual") return incomplete ? "Actual · duty incomplete" : "Actual";
  return incomplete ? "Provisional · duty incomplete" : "Provisional";
}

function MoneyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-muted/40 px-2.5 py-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="text-sm font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function payErrorMessage(err: unknown) {
  if (err instanceof Error && err.message.trim()) return err.message;
  return "Pay figures could not be loaded.";
}

export default function PayPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [month, setMonth] = useState(hkMonth());
  const [phase, setPhase] = useState<PayWorkPhase>("loading");
  const [statusOpen, setStatusOpen] = useState(false);
  const [statusError, setStatusError] = useState("");
  const [action, setAction] = useState<PayAction | null>(null);
  const { data, refetch, isFetching, isError, error } = useQuery<any>({
    queryKey: ["pay-overview", month],
    queryFn: async () => {
      const res = await fetch(`/api/pay/overview?month=${month}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });
  const act = useMutation({
    mutationFn: async (body: { path: string; counterId: string; action: PayAction }) => {
      await apiRequest("POST", body.path, { counterId: body.counterId, month });
    },
    onMutate: (body) => {
      setAction(body.action);
      setStatusError("");
      setPhase("saving");
      setStatusOpen(true);
    },
    onSuccess: () => { refetch(); toast({ title: "Updated" }); },
    onError: (err: Error) => {
      setPhase("failed");
      setStatusError(err.message || "Could not update the month.");
      setStatusOpen(true);
      toast({ title: "Could not update the month", description: err.message, variant: "destructive" });
    },
  });

  const busy = isFetching || act.isPending;
  const waitingForFigures = !data && (isFetching || isError);

  useEffect(() => {
    if (act.isPending) {
      setStatusOpen(true);
      setPhase("saving");
      return;
    }
    if (isFetching) {
      setStatusOpen(true);
      setStatusError("");
      setPhase(current => (current === "saving" || current === "calculating" ? "calculating" : "loading"));
      const timer = window.setTimeout(() => setPhase("calculating"), 700);
      return () => window.clearTimeout(timer);
    }
    if (isError) {
      setPhase("failed");
      setStatusError(payErrorMessage(error));
      setStatusOpen(true);
      return;
    }
    if (data) {
      setAction(null);
      setStatusOpen(false);
    }
  }, [act.isPending, isFetching, isError, error, data]);

  const fullTime = data?.fullTime ?? [];
  const partTime = data?.partTime ?? [];
  const income = fullTime.reduce((sum: number, row: any) => sum + (Number(row.income) || 0), 0);
  const coverPay = partTime.reduce((sum: number, row: any) => sum + (Number(row.pay) || 0), 0);
  const firstStepLabel = action === "lock"
    ? "Saving the lock"
    : action === "reopen"
      ? "Reopening this month"
      : "Loading duty, sales, and rates";
  const steps = [
    { id: "first", label: firstStepLabel, active: phase === "loading" || phase === "saving" },
    { id: "calculating", label: "Calculating commission and pay", active: phase === "calculating" },
  ];
  const firstDone = phase === "calculating";

  return (
    <OfficePage>
      <OfficeHeader
        title="Pay overview"
        description="Commission uses typed sales until a channel total is entered. Product bonuses are not included."
      />
      <ControlCard>
        <Field label="Month" className="max-w-xs">
          <Input
            type="month"
            value={month}
            onChange={e => {
              setAction(null);
              setMonth(e.target.value);
            }}
            className={touchControl}
            disabled={busy}
          />
        </Field>
      </ControlCard>

      <StatGrid>
        <Stat label="Full-time people" value={waitingForFigures ? "—" : fullTime.length} />
        <Stat label="Full-time income" value={waitingForFigures ? "—" : formatHk(income)} />
        <Stat label="Part-time people" value={waitingForFigures ? "—" : partTime.length} />
        <Stat label="Part-time pay" value={waitingForFigures ? "—" : formatHk(coverPay)} />
      </StatGrid>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Full-time BA</h3>
        <p className="text-xs text-muted-foreground">Names are the people scheduled on Duty Record for this month, not everyone ticked on the shop in Settings.</p>
        {!waitingForFigures && fullTime.length === 0 && <p className="text-sm text-muted-foreground">No full-time pay for this month.</p>}
        <div className="grid gap-2 lg:grid-cols-2">
          {fullTime.map((row: any) => (
            <article key={row.counterId} className="rounded-xl border border-border/80 bg-card p-3 sm:p-4 space-y-3 shadow-2xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold truncate">{row.name}</div>
                  <div className="text-sm text-muted-foreground">{row.baName}</div>
                </div>
                <Badge variant="outline" className="shrink-0 text-[11px] font-normal">{row.status === "locked" ? "Locked" : "Open"}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {basisLabel(row.basis, row.dutyIncomplete)}{row.targetsPublished ? "" : " · targets not published"}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <MoneyRow label="Counted sales" value={formatHk(row.countedSales)} />
                <MoneyRow label="Achievement" value={`${Math.round(row.achievement * 100)}%`} />
                <MoneyRow label="Commission" value={formatHk(row.commission)} />
                <MoneyRow label="Salary" value={formatHk(row.salary)} />
                <MoneyRow label="Income" value={formatHk(row.income)} />
              </div>
              {row.status === "locked" ? (
                user?.role === "admin" && (
                  <Button className="h-11 w-full sm:h-9 sm:w-auto" variant="outline" aria-label={`Reopen ${row.name}`} disabled={busy} onClick={() => act.mutate({ path: "/api/pay/reopen", counterId: row.counterId, action: "reopen" })}>
                    Reopen
                  </Button>
                )
              ) : (
                <Button className="h-11 w-full sm:h-9 sm:w-auto" variant="outline" aria-label={`Lock ${row.name}`} disabled={busy} onClick={() => act.mutate({ path: "/api/pay/lock", counterId: row.counterId, action: "lock" })}>
                  Lock
                </Button>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Part-time BA</h3>
        <p className="text-xs text-muted-foreground">These are the people named on the rest days in Duty Record. Pay for a covered day is her hours times her hourly rate, plus that day’s full sales times the planned or unexpected cover percentage.</p>
        {!waitingForFigures && partTime.length === 0 && <p className="text-sm text-muted-foreground">No part-time cover this month.</p>}
        <div className="grid gap-2 lg:grid-cols-2">
          {partTime.map((row: any) => (
            <article key={`${row.counterId}-${row.baId ?? row.baName}`} className="rounded-xl border border-border/80 bg-card p-3 sm:p-4 space-y-3 shadow-2xs">
              <div>
                <div className="font-semibold">{row.counterName}</div>
                <div className="text-sm text-muted-foreground">{row.baName}</div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <MoneyRow label="Days" value={String(row.days)} />
                <MoneyRow label="Hours" value={String(row.hours)} />
                <MoneyRow label="Wage" value={formatHk(row.wage)} />
                <MoneyRow label="Commission" value={formatHk(row.commission)} />
                <MoneyRow label="Pay" value={formatHk(row.pay)} />
              </div>
              {(row.gaps ?? []).length > 0 && (
                <p className="text-xs text-muted-foreground">{row.gaps.join(", ")}</p>
              )}
            </article>
          ))}
        </div>
      </section>

      <Dialog
        open={busy || statusOpen}
        onOpenChange={open => {
          if (!open && busy) return;
          setStatusOpen(open);
        }}
      >
        <DialogContent
          className={busy ? "[&>button]:hidden" : undefined}
          onPointerDownOutside={event => { if (busy) event.preventDefault(); }}
          onEscapeKeyDown={event => { if (busy) event.preventDefault(); }}
        >
          <DialogHeader>
            <DialogTitle>{phase === "failed" ? "Pay figures could not be loaded" : "Working on pay"}</DialogTitle>
            <DialogDescription>
              {phase === "failed"
                ? "The app stopped before the figures were ready."
                : `Please wait. The app is preparing pay for ${month}.`}
            </DialogDescription>
          </DialogHeader>
          {phase !== "failed" && (
            <ol className="space-y-3" aria-live="polite" aria-busy={busy}>
              {steps.map((step, index) => {
                const done = index === 0 ? firstDone : false;
                return (
                  <li key={step.id} className="flex items-center gap-3 text-sm">
                    <span className={`flex h-7 w-7 items-center justify-center rounded-full border ${done || step.active ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground"}`}>
                      {done ? <Check className="h-4 w-4" /> : step.active ? <Loader2 className="h-4 w-4 animate-spin" /> : index + 1}
                    </span>
                    <span className={step.active || done ? "font-medium" : "text-muted-foreground"}>{step.label}</span>
                  </li>
                );
              })}
            </ol>
          )}
          {phase === "calculating" && (
            <p className="text-sm text-muted-foreground">This can take a little while when several counters are included.</p>
          )}
          {phase === "failed" && (
            <p className="text-sm text-destructive">{statusError}</p>
          )}
          {phase === "failed" && (
            <DialogFooter>
              <Button
                type="button"
                className="h-11 sm:h-9"
                onClick={() => {
                  setStatusOpen(false);
                  if (!data) refetch();
                }}
              >
                {data ? "Close" : "Try again"}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </OfficePage>
  );
}
