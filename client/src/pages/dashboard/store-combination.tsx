import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { hkMonth } from "@shared/hkTime";
import { cn } from "@/lib/utils";
import { ControlCard, Field, OfficeHeader, OfficePage, touchControl } from "@/components/office/page-shell";

type Shop = { id: string; salesChannel: string; storeCode: string; storeName: string };
type BaRow = {
  id: string;
  name: string;
  usualPosIds: string[];
  selectedPosIds: string[] | null;
  assignedPosIds: string[];
};

function sameDoors(a: string[], b: string[]) {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((id, i) => id === right[i]);
}

export default function StoreCombinationPage() {
  const { toast } = useToast();
  const [month, setMonth] = useState(hkMonth());
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  const { data, refetch } = useQuery<{ month: string; bas: BaRow[]; shops: Shop[] }>({
    queryKey: ["door-mix", month],
    queryFn: async () => {
      const res = await fetch(`/api/commission/door-mix?month=${month}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });

  useEffect(() => {
    if (!data) return;
    const next: Record<string, string[]> = {};
    for (const ba of data.bas) next[ba.id] = ba.assignedPosIds;
    setPicks(next);
  }, [data]);

  const save = useMutation({
    mutationFn: async (input: { userId: string; posIds: string[] }) => {
      await apiRequest("PUT", "/api/commission/door-mix", { month, userId: input.userId, posIds: input.posIds });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["door-mix"] });
      queryClient.invalidateQueries({ queryKey: ["commission-duty"] });
      queryClient.invalidateQueries({ queryKey: ["commission-actuals"] });
      queryClient.invalidateQueries({ queryKey: ["/api/user-pos-assignments"] });
      queryClient.invalidateQueries({ queryKey: ["/api/commission/counters"] });
      refetch();
      toast({ title: "Store combination saved" });
    },
    onError: (err: Error) => toast({ title: "Could not save", description: err.message, variant: "destructive" }),
  });

  const shops = data?.shops ?? [];
  const channels = Array.from(new Set(shops.map(shop => shop.salesChannel)));
  const label = (id: string) => {
    const shop = shops.find(item => item.id === id);
    return shop ? shop.storeCode : id;
  };

  const toggle = (baId: string, posId: string) => {
    setPicks(prev => {
      const current = prev[baId] ?? [];
      const next = current.includes(posId) ? current.filter(id => id !== posId) : [...current, posId];
      return { ...prev, [baId]: next };
    });
  };

  return (
    <OfficePage>
      <OfficeHeader
        title="Store combination"
        description="The doors lit here are the same ticks as Settings → Users for that BA. Tick a door and save, and that door is ticked on her name in Settings too. Duty Record uses those same ticks."
      />
      <ControlCard>
        <Field label="Month" className="max-w-xs">
          <Input type="month" value={month} onChange={e => setMonth(e.target.value)} className={touchControl} />
        </Field>
      </ControlCard>

      {(data?.bas ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">No full-time BA is set up yet. A full-time BA is someone whose role is BA and whose “Can view past sales data” box is ticked.</p>
      )}

      {(data?.bas ?? []).map(ba => {
        const chosen = picks[ba.id] ?? [];
        const saved = ba.selectedPosIds;
        const settingsLabels = ba.assignedPosIds.map(label).join(", ");
        const matchesSettings = sameDoors(ba.assignedPosIds, chosen);
        const matchesMonth = saved == null ? matchesSettings : sameDoors(saved, chosen);
        const unchanged = matchesSettings && matchesMonth;
        return (
          <Card key={ba.id} className="rounded-xl border border-border/80 shadow-2xs">
            <CardHeader className="p-3 sm:p-4 pb-2">
              <CardTitle className="text-base">{ba.name}</CardTitle>
              <p className="text-xs text-muted-foreground">
                {settingsLabels ? `Settings → Users: ${settingsLabels}.` : "No door is ticked for her in Settings → Users."}
              </p>
              {saved != null && !sameDoors(saved, ba.assignedPosIds) && (
                <p className="text-xs text-amber-700">This month was saved with different doors. Save to make the month match Settings.</p>
              )}
              <p className="text-xs font-medium">{chosen.length} {chosen.length === 1 ? "door" : "doors"} selected</p>
            </CardHeader>
            <CardContent className="p-3 sm:p-4 pt-0 space-y-4">
              {channels.map(channel => (
                <div key={channel} className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{channel}</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                    {shops.filter(shop => shop.salesChannel === channel).map(shop => {
                      const on = chosen.includes(shop.id);
                      const assigned = ba.assignedPosIds.includes(shop.id);
                      return (
                        <button
                          key={shop.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => toggle(ba.id, shop.id)}
                          className={cn(
                            "min-h-14 rounded-lg border px-3 py-2 text-left transition-colors",
                            on
                              ? "border-primary bg-primary/10 text-foreground"
                              : "border-border bg-background text-muted-foreground hover:bg-accent",
                          )}
                        >
                          <span className="block text-sm font-semibold">{shop.storeCode}</span>
                          <span className="block text-xs">{shop.storeName || channel}</span>
                          {on && !assigned && <span className="mt-1 block text-[11px] text-amber-700">Not ticked on her name in Settings</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {chosen.length === 0 && <p className="text-xs text-amber-700">Tick at least one door. The same door is ticked in Settings → Users when you save.</p>}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  className="h-11 sm:h-9"
                  onClick={() => save.mutate({ userId: ba.id, posIds: chosen })}
                  disabled={save.isPending || chosen.length === 0 || unchanged}
                >
                  Save {month}
                </Button>
                {saved != null && (
                  <Button className="h-11 sm:h-9" variant="outline" onClick={() => save.mutate({ userId: ba.id, posIds: [] })} disabled={save.isPending}>
                    Clear this month’s saved doors
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        );
      })}
    </OfficePage>
  );
}
