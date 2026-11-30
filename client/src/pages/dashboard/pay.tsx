import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/App";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatHk, hkMonth } from "@shared/hkTime";

function basisLabel(basis: string, incomplete: boolean) {
  if (basis === "estimated") return "Estimated, no duty record";
  if (basis === "actual") return incomplete ? "Actual · duty incomplete" : "Actual";
  return incomplete ? "Provisional · duty incomplete" : "Provisional";
}

export default function PayPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [month, setMonth] = useState(hkMonth());
  const { data, refetch } = useQuery<any>({
    queryKey: ["pay-overview", month],
    queryFn: async () => {
      const res = await fetch(`/api/pay/overview?month=${month}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });
  const act = useMutation({
    mutationFn: async (body: { path: string; counterId: string }) => {
      await apiRequest("POST", body.path, { counterId: body.counterId, month });
    },
    onSuccess: () => { refetch(); toast({ title: "Updated" }); },
    onError: (err: Error) => toast({ title: "Could not update the month", description: err.message, variant: "destructive" }),
  });

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h2 className="text-xl font-semibold">Pay overview</h2>
          <p className="text-sm text-muted-foreground">Commission uses typed sales until a channel total is entered. Product bonuses are not included.</p>
        </div>
        <Input type="month" value={month} onChange={e => setMonth(e.target.value)} className="w-40" />
      </div>
      <div>
        <h3 className="text-sm font-semibold mb-2">Full-time BA</h3>
        <p className="text-xs text-muted-foreground mb-2">Names are the people scheduled on Duty Record for this month, not everyone ticked on the shop in Settings.</p>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                {["Counter", "BA", "Basis", "Counted sales", "Achievement", "Commission", "Salary", "Income", ""].map(h => (
                  <th key={h} className="text-left p-2 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(data?.fullTime ?? []).map((row: any) => (
                <tr key={row.counterId} className="border-t">
                  <td className="p-2">{row.name}</td>
                  <td className="p-2">{row.baName}</td>
                  <td className="p-2">{basisLabel(row.basis, row.dutyIncomplete)}{row.targetsPublished ? "" : " · targets not published"}</td>
                  <td className="p-2 tabular-nums">{formatHk(row.countedSales)}</td>
                  <td className="p-2 tabular-nums">{Math.round(row.achievement * 100)}%</td>
                  <td className="p-2 tabular-nums">{formatHk(row.commission)}</td>
                  <td className="p-2 tabular-nums">{formatHk(row.salary)}</td>
                  <td className="p-2 tabular-nums">{formatHk(row.income)}</td>
                  <td className="p-2">
                    {row.status === "locked" ? (
                      user?.role === "admin" && <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "/api/pay/reopen", counterId: row.counterId })}>Reopen</Button>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "/api/pay/lock", counterId: row.counterId })}>Lock</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div>
        <h3 className="text-sm font-semibold mb-2">Part-time BA</h3>
        <p className="text-xs text-muted-foreground mb-2">These are the people named on the rest days in Duty Record. Pay for a covered day is her hours times her hourly rate, plus that day’s full sales times the planned or unexpected cover percentage.</p>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                {["Counter", "BA", "Days", "Hours", "Wage", "Commission", "Pay", "Notes"].map(h => (
                  <th key={h} className="text-left p-2 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(data?.partTime ?? []).map((row: any) => (
                <tr key={`${row.counterId}-${row.baId ?? row.baName}`} className="border-t">
                  <td className="p-2">{row.counterName}</td>
                  <td className="p-2">{row.baName}</td>
                  <td className="p-2 tabular-nums">{row.days}</td>
                  <td className="p-2 tabular-nums">{row.hours}</td>
                  <td className="p-2 tabular-nums">{formatHk(row.wage)}</td>
                  <td className="p-2 tabular-nums">{formatHk(row.commission)}</td>
                  <td className="p-2 tabular-nums">{formatHk(row.pay)}</td>
                  <td className="p-2 text-xs text-muted-foreground">{(row.gaps ?? []).join(", ")}</td>
                </tr>
              ))}
              {(data?.partTime ?? []).length === 0 && (
                <tr><td className="p-2 text-muted-foreground" colSpan={8}>No part-time cover this month.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
