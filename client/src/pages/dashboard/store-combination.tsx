import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { hkMonth } from "@shared/hkTime";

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
    for (const ba of data.bas) next[ba.id] = ba.selectedPosIds ?? ba.usualPosIds;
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
    <div className="p-4 md:p-6 space-y-4 max-w-5xl mx-auto">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h2 className="text-xl font-semibold">Store combination</h2>
          <p className="text-sm text-muted-foreground">Choose the doors each full-time BA covers in a month. One door, or several. Duty Record still says which of those doors she is in on each day. A month with no save keeps her usual doors.</p>
        </div>
        <Input type="month" value={month} onChange={e => setMonth(e.target.value)} className="w-40" />
      </div>

      {(data?.bas ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">No full-time BA is set up yet. A full-time BA is someone whose role is BA and whose “Can view past sales data” box is ticked.</p>
      )}

      {(data?.bas ?? []).map(ba => {
        const chosen = picks[ba.id] ?? [];
        const saved = ba.selectedPosIds;
        const usualLabels = ba.usualPosIds.map(label).join(", ") || "none";
        return (
          <Card key={ba.id}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">{ba.name}</CardTitle>
              <p className="text-xs text-muted-foreground">
                {saved ? `Saved for this month: ${saved.map(label).join(", ") || "no doors"}.` : `Not saved for this month. Usual doors: ${usualLabels}.`}
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              {channels.map(channel => (
                <div key={channel} className="flex flex-wrap gap-2">
                  {shops.filter(shop => shop.salesChannel === channel).map(shop => {
                    const on = chosen.includes(shop.id);
                    const assigned = ba.assignedPosIds.includes(shop.id);
                    return (
                      <label key={shop.id} className="flex items-center gap-2 text-sm border rounded px-2 py-1">
                        <Checkbox checked={on} onCheckedChange={() => toggle(ba.id, shop.id)} />
                        <span>{shop.storeCode}</span>
                        <span className="text-xs text-muted-foreground">{shop.storeName || channel}</span>
                        {on && !assigned && <span className="text-xs text-amber-700">Not ticked on her name in Settings</span>}
                      </label>
                    );
                  })}
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => save.mutate({ userId: ba.id, posIds: chosen })}
                  disabled={save.isPending || chosen.length === 0 || (saved != null && sameDoors(saved, chosen)) || (saved == null && sameDoors(ba.usualPosIds, chosen))}
                >
                  Save {month}
                </Button>
                {saved != null && (
                  <Button variant="outline" onClick={() => save.mutate({ userId: ba.id, posIds: [] })} disabled={save.isPending}>
                    Use usual doors
                  </Button>
                )}
              </div>
              {chosen.length === 0 && <p className="text-xs text-amber-700">Tick at least one door, or use usual doors.</p>}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
