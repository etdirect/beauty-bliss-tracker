import { useEffect, useState, useMemo, useRef } from "react";
import { useAuth } from "@/App";
import { canSeePay, isPrivilegedRole } from "@shared/access";
import { hkMonth } from "@shared/hkTime";
import { brandInitialSlots, packBrandInitials } from "@shared/scheme";
import CommissionSettings from "./commission-settings";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { Counter, Brand, CounterBrand, PosLocation, BrandPosAvailability, Category, Promotion, IncentiveScheme, InsertIncentiveScheme, IncentiveCategory, RewardTier, StoreThreshold, ComboBonus, TargetProduct, TierMode } from "@shared/schema";
import { incentiveCategories, incentiveRewardBases, INCENTIVE_CATEGORY_LABELS } from "@shared/schema";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Plus, Store, Tag, Grid3X3, Eye, EyeOff, Users, MapPin, KeyRound, Pencil, Check, X, Trash2, Layers, Trophy, Search } from "lucide-react";

function plainError(message: string): string {
  const start = message.indexOf("{");
  if (start >= 0) {
    try {
      const body = JSON.parse(message.slice(start));
      if (body?.error) return String(body.error);
    } catch { /* keep the raw message */ }
  }
  return message.replace(/^\d+:\s*/, "");
}

const ROLE_LABELS: Record<string, string> = {
  admin: "Admin",
  sales_manager: "Sales Manager",
  brand_manager: "Brand Manager",
  management: "Management",
  ba: "BA",
  part_time: "Part Time",
};

interface SafeUser {
  id: string;
  username: string;
  name: string;
  role: string;
  isActive: boolean;
  canViewHistory: boolean;
}

interface UserPosAssignment {
  id: string;
  userId: string;
  posId: string;
}

function PersonPayBox({ userId, kind, canEdit }: { userId: string; kind: "salary" | "hourly"; canEdit: boolean }) {
  const { toast } = useToast();
  const [month, setMonth] = useState(hkMonth());
  const [amount, setAmount] = useState("");
  const { data } = useQuery<{ people: { userId: string; salary: number | null; hourlyRate: number | null }[] }>({
    queryKey: ["pay-rates", month],
    enabled: canEdit,
    queryFn: async () => {
      const res = await fetch(`/api/pay/rates?month=${month}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });
  const stored = data?.people?.find(person => person.userId === userId);
  const storedValue = kind === "salary" ? stored?.salary : stored?.hourlyRate;
  useEffect(() => {
    setAmount(storedValue == null ? "" : String(storedValue));
  }, [userId, month, storedValue]);
  const save = useMutation({
    mutationFn: async () => {
      if (kind === "salary") await apiRequest("PUT", "/api/pay/salary", { userId, month, basicSalary: Number(amount) });
      else await apiRequest("PUT", "/api/pay/hourly", { userId, month, hourlyRate: Number(amount) });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pay-rates", month] });
      toast({ title: kind === "salary" ? "Basic salary saved" : "Hourly rate saved" });
    },
    onError: (err: Error) => toast({ title: "Could not save", description: err.message, variant: "destructive" }),
  });
  if (!canEdit) return null;
  return (
    <div className="grid grid-cols-1 gap-2 sm:ml-6 sm:flex sm:flex-wrap sm:items-end">
      <div>
        <Label className="text-xs">{kind === "salary" ? "Basic salary" : "Hourly rate"}</Label>
        <Input value={amount} onChange={e => setAmount(e.target.value)} className="h-11 w-full sm:h-8 sm:w-28" inputMode="decimal" />
      </div>
      <div>
        <Label className="text-xs">Applies from</Label>
        <Input type="month" value={month} onChange={e => setMonth(e.target.value)} className="h-11 w-full sm:h-8 sm:w-36" />
      </div>
      <Button size="sm" className="h-8" onClick={() => save.mutate()} disabled={amount.trim() === "" || Number.isNaN(Number(amount)) || save.isPending}>Save</Button>
      <p className="text-xs text-muted-foreground pb-1">Months before this keep the previous amount.</p>
    </div>
  );
}

export default function SettingsPage() {
  const { toast } = useToast();
  const { user: authUser } = useAuth();
  const isAdminUser = authUser?.role === "admin";
  const [brandPosId, setBrandPosId] = useState("");

  // POS Location form
  const [newPosSalesChannel, setNewPosSalesChannel] = useState("");
  const [newPosStoreCode, setNewPosStoreCode] = useState("");
  const [newPosSiteCode, setNewPosSiteCode] = useState("");
  const [newPosStoreName, setNewPosStoreName] = useState("");

  // POS edit state
  const [editingPosId, setEditingPosId] = useState<string | null>(null);
  const [editPosSalesChannel, setEditPosSalesChannel] = useState("");
  const [editPosStoreCode, setEditPosStoreCode] = useState("");
  const [editPosSiteCode, setEditPosSiteCode] = useState("");
  const [editPosStoreName, setEditPosStoreName] = useState("");

  // User form
  const [newUserUsername, setNewUserUsername] = useState("");
  const [newUserName, setNewUserName] = useState("");
  const [newUserPin, setNewUserPin] = useState("");
  const [newUserRole, setNewUserRole] = useState("ba");

  // PIN reset
  const [resetPinUserId, setResetPinUserId] = useState<string | null>(null);
  const [resetPinValue, setResetPinValue] = useState("");

  // User edit state
  const [userPendingDelete, setUserPendingDelete] = useState<SafeUser | null>(null);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editUserName, setEditUserName] = useState("");
  const [editUserUsername, setEditUserUsername] = useState("");
  const [editUserRole, setEditUserRole] = useState("ba");

  // New counter/brand forms (legacy)
  const [newCounterName, setNewCounterName] = useState("");
  const [newBrandName, setNewBrandName] = useState("");
  const [newBrandInitials, setNewBrandInitials] = useState(["", "", ""]);
  const [newBrandCategory, setNewBrandCategory] = useState("Skincare");
  const [editingBrandId, setEditingBrandId] = useState<string | null>(null);
  const [editBrandName, setEditBrandName] = useState("");
  const [editBrandCategory, setEditBrandCategory] = useState("");
  const [initialDraft, setInitialDraft] = useState<Record<string, string[]>>({});

  // Queries — staleTime: 30_000 to override global Infinity default
  const { data: posLocations = [] } = useQuery<PosLocation[]>({ queryKey: ["/api/pos-locations"], staleTime: 30_000 });
  const { data: brands = [] } = useQuery<Brand[]>({ queryKey: ["/api/brands"], staleTime: 30_000 });
  const { data: users = [] } = useQuery<SafeUser[]>({ queryKey: ["/api/users"], staleTime: 30_000 });
  const { data: userPosAssignments = [] } = useQuery<UserPosAssignment[]>({ queryKey: ["/api/user-pos-assignments"], staleTime: 30_000 });
  const { data: brandPosAvail = [] } = useQuery<BrandPosAvailability[]>({ queryKey: ["/api/brand-pos-availability"], staleTime: 30_000 });
  const { data: counters = [] } = useQuery<Counter[]>({ queryKey: ["/api/counters"], staleTime: 30_000 });
  const { data: counterBrands = [] } = useQuery<CounterBrand[]>({ queryKey: ["/api/counter-brands"], staleTime: 30_000 });
  const { data: categoryList = [] } = useQuery<Category[]>({ queryKey: ["/api/categories"], staleTime: 30_000 });

  // Category state
  const [newCategoryName, setNewCategoryName] = useState("");
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [editCategoryName, setEditCategoryName] = useState("");

  // Incentive state
  const [incentiveFilterMonth, setIncentiveFilterMonth] = useState("");
  const [incentiveFilterCategory, setIncentiveFilterCategory] = useState("");
  const [incentiveFilterTarget, setIncentiveFilterTarget] = useState("");
  const [incentiveDialogOpen, setIncentiveDialogOpen] = useState(false);
  const [editingIncentiveId, setEditingIncentiveId] = useState<string | null>(null);
  const [incForm, setIncForm] = useState<Partial<InsertIncentiveScheme>>({});
  const [incProductName, setIncProductName] = useState("");
  // Product picker state
  const [incTargetProducts, setIncTargetProducts] = useState<TargetProduct[]>([]);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [productSearchText, setProductSearchText] = useState("");

  const { data: promotions = [] } = useQuery<Promotion[]>({ queryKey: ["/api/promotions"], staleTime: 30_000 });
  const { data: allIncentiveSchemes = [] } = useQuery<IncentiveScheme[]>({
    queryKey: ["/api/incentive-schemes"],
    staleTime: 30_000,
  });

  // Fetch products from Simulator when product picker is open and brand is selected
  const selectedBrandName = useMemo(() => {
    if (!incForm.targetId) return "";
    return brands.find(b => b.id === incForm.targetId)?.name || "";
  }, [incForm.targetId, brands]);
  const { data: simulatorProducts = [], isFetching: loadingProducts } = useQuery<any[]>({
    queryKey: ["/api/simulator-products", selectedBrandName],
    queryFn: async () => {
      if (!selectedBrandName) return [];
      const res = await apiRequest("GET", `/api/simulator-products?brand=${encodeURIComponent(selectedBrandName)}`);
      return res.json();
    },
    enabled: productPickerOpen && !!selectedBrandName,
    staleTime: 60_000,
  });

  // Client-side filtered incentives
  const incentiveSchemes = useMemo(() => {
    let list = allIncentiveSchemes;
    if (incentiveFilterMonth) list = list.filter(s => s.month === incentiveFilterMonth);
    if (incentiveFilterCategory) list = list.filter(s => s.category === incentiveFilterCategory);
    if (incentiveFilterTarget) list = list.filter(s => (s.targetName || "").toLowerCase().includes(incentiveFilterTarget.toLowerCase()));
    return list;
  }, [allIncentiveSchemes, incentiveFilterMonth, incentiveFilterCategory, incentiveFilterTarget]);

  // Unique months and targets for filter dropdowns
  const incentiveMonths = useMemo(() => Array.from(new Set(allIncentiveSchemes.map(s => s.month))).sort().reverse(), [allIncentiveSchemes]);
  const incentiveTargets = useMemo(() => Array.from(new Set(allIncentiveSchemes.map(s => s.targetName).filter(Boolean))).sort() as string[], [allIncentiveSchemes]);

  const metricForCategory = (cat: string) => {
    if (cat === "product_units" || cat === "brand_units") return "units";
    if (cat === "product_amount" || cat === "brand_amount" || cat === "pos_volume") return "amount";
    if (cat === "promo_achievement") return "gwp_given";
    if (cat === "transaction_amount") return "transaction_amount";
    return "units";
  };

  const rewardBasisLabels: Record<string, string> = { per_unit: "Per Unit", per_amount: "Per Amount", fixed: "Fixed Bonus", per_transaction: "Per Transaction" };

  const formatReward = (s: IncentiveScheme) => {
    // Show tiered info if present
    const tiers: RewardTier[] = s.rewardTiers ? JSON.parse(s.rewardTiers) : [];
    if (tiers.length > 0) {
      const mode = (s.tierMode as TierMode) === "marginal" ? " (graduated)" : " (flat)";
      return tiers.map(t => `$${t.rewardAmount}/${t.minQty}+`).join(", ") + mode;
    }
    if (s.rewardBasis === "per_unit") return `HK$${s.rewardAmount} / unit`;
    if (s.rewardBasis === "per_amount") return `HK$${s.rewardAmount} / HK$${(s.rewardPerAmountUnit || 1000).toLocaleString()}`;
    if (s.rewardBasis === "per_transaction") return `HK$${s.rewardAmount} / txn`;
    return `HK$${s.rewardAmount} flat`;
  };

  // Local state for tiers/store-thresholds/combo parsed from JSON
  const [incTiers, setIncTiers] = useState<RewardTier[]>([]);
  // Defaults to "flat" so existing schemes keep their previous payout
  // behavior; admins can switch to "marginal" (graduated bands) per scheme.
  const [incTierMode, setIncTierMode] = useState<TierMode>("flat");
  const [incStoreThresholds, setIncStoreThresholds] = useState<StoreThreshold[]>([]);
  const [incOffset, setIncOffset] = useState<number | null>(null);
  const [incCombo, setIncCombo] = useState<ComboBonus | null>(null);
  // Blocks a second Create while the first request is still going out.
  // A plain click can fire twice before React disables the button.
  const incentiveSaveLock = useRef(false);

  const openIncDialog = (s?: IncentiveScheme) => {
    incentiveSaveLock.current = false;
    if (s) {
      setEditingIncentiveId(s.id);
      setIncForm({ name: s.name, month: s.month, category: s.category as IncentiveCategory, targetId: s.targetId ?? undefined, targetName: s.targetName ?? undefined, metric: s.metric, threshold: s.threshold, rewardBasis: s.rewardBasis as any, rewardAmount: s.rewardAmount, rewardPerAmountUnit: s.rewardPerAmountUnit ?? undefined, notes: s.notes ?? undefined });
      // Parse JSON fields
      setIncTiers(s.rewardTiers ? JSON.parse(s.rewardTiers) : []);
      setIncTierMode((s.tierMode as TierMode) === "marginal" ? "marginal" : "flat");
      setIncStoreThresholds(s.storeThresholds ? JSON.parse(s.storeThresholds) : []);
      setIncOffset(s.incentiveOffset ?? null);
      setIncCombo(s.comboBonus ? JSON.parse(s.comboBonus) : null);
      setIncTargetProducts(s.targetProducts ? JSON.parse(s.targetProducts) : []);
      // Try to extract product name from stored name (format: "Brand ProductName, ...")
      const storedName = s.name || "";
      const target = s.targetName || "";
      if (target && storedName.startsWith(target + " ")) {
        const afterBrand = storedName.substring(target.length + 1);
        const commaIdx = afterBrand.indexOf(",");
        setIncProductName(commaIdx > 0 ? afterBrand.substring(0, commaIdx).trim() : "");
      } else {
        setIncProductName("");
      }
    } else {
      setEditingIncentiveId(null);
      setIncForm({ month: incentiveFilterMonth || new Date().toISOString().substring(0, 7), rewardBasis: "fixed", metric: "units", threshold: 0, rewardAmount: 0 });
      setIncProductName("");
      setIncTiers([]);
      setIncTierMode("flat");
      setIncStoreThresholds([]);
      setIncOffset(null);
      setIncCombo(null);
      setIncTargetProducts([]);
    }
    setIncentiveDialogOpen(true);
  };

  const saveIncentiveMutation = useMutation({
    mutationFn: async () => {
      const body: any = {
        ...incForm,
        metric: metricForCategory(incForm.category || ""),
        rewardTiers: incTiers.length > 0 ? JSON.stringify(incTiers) : null,
        // Only persist tierMode when tiers are configured — otherwise it's irrelevant.
        tierMode: incTiers.length > 0 ? incTierMode : null,
        storeThresholds: incStoreThresholds.length > 0 ? JSON.stringify(incStoreThresholds) : null,
        incentiveOffset: incOffset,
        comboBonus: incCombo ? JSON.stringify(incCombo) : null,
        targetProducts: incTargetProducts.length > 0 ? JSON.stringify(incTargetProducts) : null,
      };
      if (editingIncentiveId) {
        await apiRequest("PATCH", `/api/incentive-schemes/${editingIncentiveId}`, body);
      } else {
        await apiRequest("POST", "/api/incentive-schemes", body);
      }
    },
    onSuccess: () => {
      incentiveSaveLock.current = false;
      queryClient.invalidateQueries({ queryKey: ["/api/incentive-schemes"], refetchType: "active" });
      setIncentiveDialogOpen(false);
      toast({ title: editingIncentiveId ? "Incentive updated" : "Incentive created" });
    },
    onError: (err: Error) => {
      incentiveSaveLock.current = false;
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const submitIncentive = () => {
    if (incentiveSaveLock.current || saveIncentiveMutation.isPending) return;
    incentiveSaveLock.current = true;
    saveIncentiveMutation.mutate();
  };

  const deleteIncentiveMutation = useMutation({
    mutationFn: async (id: string) => { await apiRequest("DELETE", `/api/incentive-schemes/${id}`); },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/incentive-schemes"], refetchType: "active" });
      toast({ title: "Incentive deleted" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const toggleIncentiveMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      await apiRequest("PATCH", `/api/incentive-schemes/${id}`, { isActive });
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/incentive-schemes"], refetchType: "active" }); },
  });

  // === POS Location mutations ===
  const createPosMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/pos-locations", {
        salesChannel: newPosSalesChannel,
        storeCode: newPosStoreCode,
        siteCode: newPosSiteCode,
        storeName: newPosStoreName,
        isActive: true,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/pos-locations"] });
      queryClient.invalidateQueries({ queryKey: ["/api/counters"] });
      setNewPosSalesChannel("");
      setNewPosStoreCode("");
      setNewPosSiteCode("");
      setNewPosStoreName("");
      toast({ title: "POS Location added" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const togglePosMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      await apiRequest("PATCH", `/api/pos-locations/${id}`, { isActive });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/pos-locations"] });
      queryClient.invalidateQueries({ queryKey: ["/api/counters"] });
    },
  });

  const editPosMutation = useMutation({
    mutationFn: async ({ id, salesChannel, storeCode, siteCode, storeName }: { id: string; salesChannel: string; storeCode: string; siteCode?: string; storeName: string }) => {
      await apiRequest("PATCH", `/api/pos-locations/${id}`, { salesChannel, storeCode, siteCode, storeName });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/pos-locations"] });
      queryClient.invalidateQueries({ queryKey: ["/api/counters"] });
      setEditingPosId(null);
      toast({ title: "POS Location updated" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  // === User mutations ===
  const createUserMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/users", {
        username: newUserUsername,
        pin: newUserPin,
        name: newUserName,
        role: newUserRole,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setNewUserUsername("");
      setNewUserName("");
      setNewUserPin("");
      setNewUserRole("ba");
      toast({ title: "User created" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const toggleUserMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      await apiRequest("PATCH", `/api/users/${id}`, { isActive });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
    },
  });

  const deleteUserMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/users/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/user-pos-assignments"] });
      setUserPendingDelete(null);
      setEditingUserId(null);
      toast({ title: "User deleted" });
    },
    onError: (err: Error) => toast({ title: "Could not delete user", description: plainError(err.message), variant: "destructive" }),
  });

  const resetPinMutation = useMutation({
    mutationFn: async ({ id, pin }: { id: string; pin: string }) => {
      await apiRequest("PATCH", `/api/users/${id}`, { pin });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setResetPinUserId(null);
      setResetPinValue("");
      toast({ title: "PIN reset successfully" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const editUserMutation = useMutation({
    mutationFn: async ({ id, name, username, role, canViewHistory }: { id: string; name: string; username: string; role: string; canViewHistory?: boolean }) => {
      const body: Record<string, any> = { name, username, role };
      if (canViewHistory !== undefined) body.canViewHistory = canViewHistory;
      await apiRequest("PATCH", `/api/users/${id}`, body);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      queryClient.invalidateQueries({ queryKey: ["commission-duty"] });
      queryClient.invalidateQueries({ queryKey: ["/api/commission/counters"] });
      setEditingUserId(null);
      toast({ title: "User updated" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  // === User-POS assignment mutations ===
  const toggleUserPosMutation = useMutation({
    mutationFn: async ({ userId, posId, enabled }: { userId: string; posId: string; enabled: boolean }) => {
      await apiRequest("POST", "/api/user-pos-assignments", { userId, posId, enabled });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/user-pos-assignments"] });
      queryClient.invalidateQueries({ queryKey: ["door-mix"] });
      queryClient.invalidateQueries({ queryKey: ["commission-duty"] });
      queryClient.invalidateQueries({ queryKey: ["/api/commission/counters"] });
    },
  });

  // === Brand-POS availability mutations ===
  const toggleBrandPosMutation = useMutation({
    mutationFn: async ({ brandId, posId, enabled }: { brandId: string; posId: string; enabled: boolean }) => {
      await apiRequest("POST", "/api/brand-pos-availability", { brandId, posId, enabled });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/brand-pos-availability"] });
    },
  });

  // === Legacy mutations ===
  const createCounterMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/counters", { name: newCounterName, isActive: true });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/counters"] });
      setNewCounterName("");
      toast({ title: "Counter added" });
    },
  });

  const toggleCounterMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      await apiRequest("PATCH", `/api/counters/${id}`, { isActive });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/counters"] });
    },
  });

  const createBrandMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/brands", { name: newBrandName, category: newBrandCategory, initials: packBrandInitials(newBrandInitials), isActive: true });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/brands"] });
      setNewBrandName("");
      setNewBrandInitials(["", "", ""]);
      toast({ title: "Brand added" });
    },
    onError: (err: Error) => toast({ title: "Could not add the brand", description: plainError(err.message), variant: "destructive" }),
  });

  const toggleBrandMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      await apiRequest("PATCH", `/api/brands/${id}`, { isActive });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/brands"] });
    },
  });

  const editBrandMutation = useMutation({
    mutationFn: async ({ id, name, category }: { id: string; name: string; category: string }) => {
      await apiRequest("PATCH", `/api/brands/${id}`, { name, category });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/brands"] });
      setEditingBrandId(null);
    },
  });

  const saveInitialsMutation = useMutation({
    mutationFn: async ({ id, initials }: { id: string; initials: string }) => {
      await apiRequest("PATCH", `/api/brands/${id}`, { initials });
    },
    onSuccess: (_data, vars) => {
      setInitialDraft(prev => {
        const next = { ...prev };
        delete next[vars.id];
        return next;
      });
      queryClient.invalidateQueries({ queryKey: ["/api/brands"] });
    },
    onError: (err: Error) => toast({ title: "Could not save the initials", description: plainError(err.message), variant: "destructive" }),
  });

  // === Category mutations ===
  const createCategoryMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/categories", { name: newCategoryName.trim(), sortOrder: categoryList.length + 1 });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/categories"] });
      setNewCategoryName("");
      toast({ title: "Category created" });
    },
  });

  const editCategoryMutation = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      await apiRequest("PATCH", `/api/categories/${id}`, { name });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/categories"] });
      queryClient.invalidateQueries({ queryKey: ["/api/brands"] });
      setEditingCategoryId(null);
    },
  });

  const deleteCategoryMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/categories/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/categories"] });
      toast({ title: "Category deleted" });
    },
  });

  const toggleAssignmentMutation = useMutation({
    mutationFn: async ({ counterId, brandId, enabled }: { counterId: string; brandId: string; enabled: boolean }) => {
      await apiRequest("POST", "/api/counter-brands", { counterId, brandId, enabled });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/counter-brands"] });
    },
  });

  // Helpers
  const isUserPosAssigned = (userId: string, posId: string) =>
    userPosAssignments.some(a => a.userId === userId && a.posId === posId);

  const isBrandPosAvailable = (brandId: string, posId: string) =>
    brandPosAvail.some(a => a.brandId === brandId && a.posId === posId);

  const isAssigned = (counterId: string, brandId: string) =>
    counterBrands.some(cb => cb.counterId === counterId && cb.brandId === brandId);

  const activePos = posLocations.filter(p => p.isActive);
  const activeBrands = brands.filter(b => b.isActive);

  return (
    <div className="p-3 sm:p-5 md:p-6 space-y-3.5 sm:space-y-5 max-w-7xl mx-auto">
      <div className="space-y-1">
        <h2 className="text-lg sm:text-xl font-semibold tracking-tight">Settings</h2>
        <p className="text-sm text-muted-foreground">Shops, people, brands, and the rules used for pay. Swipe the tabs to reach every section.</p>
      </div>

      <Tabs defaultValue="pos-locations">
        <div className="overflow-x-auto -mx-3 px-3 sm:mx-0 sm:px-0">
        <TabsList className="inline-flex h-auto w-max min-w-full justify-start gap-1 rounded-xl bg-muted/60 p-1">
          {isAdminUser && (
            <TabsTrigger value="commission" className="min-h-10 shrink-0 rounded-lg px-3" data-testid="tab-commission">
              Commission
            </TabsTrigger>
          )}
          <TabsTrigger value="pos-locations" className="min-h-10 shrink-0 rounded-lg px-3" data-testid="tab-pos-locations">
            <MapPin className="w-4 h-4 mr-1.5" /> POS Locations
          </TabsTrigger>
          <TabsTrigger value="users" className="min-h-10 shrink-0 rounded-lg px-3" data-testid="tab-users">
            <Users className="w-4 h-4 mr-1.5" /> Users
          </TabsTrigger>
          <TabsTrigger value="brand-pos" className="min-h-10 shrink-0 rounded-lg px-3" data-testid="tab-brand-pos">
            <Grid3X3 className="w-4 h-4 mr-1.5" /> Brand-POS
          </TabsTrigger>
          <TabsTrigger value="brands" className="min-h-10 shrink-0 rounded-lg px-3" data-testid="tab-brands">
            <Tag className="w-4 h-4 mr-1.5" /> Brands
          </TabsTrigger>
          <TabsTrigger value="categories" className="min-h-10 shrink-0 rounded-lg px-3" data-testid="tab-categories">
            <Layers className="w-4 h-4 mr-1.5" /> Categories
          </TabsTrigger>
          <TabsTrigger value="incentives" className="min-h-10 shrink-0 rounded-lg px-3" data-testid="tab-incentives">
            <Trophy className="w-4 h-4 mr-1.5" /> Incentives
          </TabsTrigger>
        </TabsList>
        </div>

        {/* POS Locations Tab */}
        {isAdminUser && (
          <TabsContent value="commission" className="space-y-4 mt-4">
            <CommissionSettings />
          </TabsContent>
        )}
        <TabsContent value="pos-locations" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Add New POS Location</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
                <Input
                  className="h-11 sm:h-9"
                  value={newPosSalesChannel}
                  onChange={e => setNewPosSalesChannel(e.target.value)}
                  placeholder="Sales Channel (e.g. LOGON)"
                  data-testid="input-pos-channel"
                />
                <Input
                  value={newPosStoreCode}
                  onChange={e => setNewPosStoreCode(e.target.value)}
                  placeholder="Initials (e.g. TS)"
                  className="h-11 sm:h-9"
                  data-testid="input-pos-code"
                />
                <Input
                  value={(newPosSiteCode as any) || ""}
                  onChange={e => setNewPosSiteCode(e.target.value)}
                  placeholder="Site/Store Code"
                  className="h-11 sm:h-9"
                  data-testid="input-pos-site-code"
                />
                <Input
                  value={newPosStoreName}
                  onChange={e => setNewPosStoreName(e.target.value)}
                  placeholder="Full name (e.g. LOG-ON TST Harbour City)"
                  className="h-11 sm:h-9 lg:col-span-2"
                  data-testid="input-pos-name"
                />
                <Button
                  onClick={() => createPosMutation.mutate()}
                  disabled={!newPosSalesChannel.trim() || !newPosStoreCode.trim() || !newPosStoreName.trim() || createPosMutation.isPending}
                  className="h-11 sm:h-9"
                  data-testid="button-add-pos"
                >
                  <Plus className="w-4 h-4 mr-1" /> Add
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Manage POS Locations</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {(() => {
                // Group by sales channel, sort channels alphabetically, then store codes within each
                const sorted = [...posLocations].sort((a, b) => {
                  const ch = a.salesChannel.localeCompare(b.salesChannel);
                  if (ch !== 0) return ch;
                  return a.storeCode.localeCompare(b.storeCode);
                });
                const groups: Record<string, typeof posLocations> = {};
                for (const pos of sorted) {
                  if (!groups[pos.salesChannel]) groups[pos.salesChannel] = [];
                  groups[pos.salesChannel].push(pos);
                }
                return Object.entries(groups).map(([channel, items]) => (
                  <div key={channel}>
                    <div className="px-4 py-2 bg-muted/50 border-b">
                      <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{channel}</span>
                      <span className="text-xs text-muted-foreground ml-2">({items.length})</span>
                    </div>
                    {/* Column headers */}
                    <div className="hidden sm:flex items-center px-4 py-1.5 gap-3 border-b bg-muted/20">
                      <span className="text-[10px] font-semibold text-muted-foreground uppercase w-[50px] shrink-0">Initials</span>
                      <span className="text-[10px] font-semibold text-muted-foreground uppercase w-[80px] shrink-0">Site Code</span>
                      <span className="text-[10px] font-semibold text-muted-foreground uppercase flex-1">Full Name</span>
                    </div>
                    <div className="divide-y">
                      {items.map(pos => (
                        <div key={pos.id} className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:px-4">
                          {editingPosId === pos.id ? (
                            <>
                              <div className="flex items-center gap-2 flex-1">
                                <Input className="h-8 text-sm w-[80px] shrink-0" value={editPosSalesChannel} onChange={(e) => setEditPosSalesChannel(e.target.value)} placeholder="Channel" />
                                <Input className="h-8 text-sm w-[60px] shrink-0" value={editPosStoreCode} onChange={(e) => setEditPosStoreCode(e.target.value)} placeholder="Initials" />
                                <Input className="h-8 text-sm w-[90px] shrink-0" value={editPosSiteCode} onChange={(e) => setEditPosSiteCode(e.target.value)} placeholder="Site Code" />
                                <Input className="h-8 text-sm flex-1" value={editPosStoreName} onChange={(e) => setEditPosStoreName(e.target.value)} placeholder="Full Name" />
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => {
                                  if (editPosSalesChannel && editPosStoreCode && editPosStoreName) {
                                    editPosMutation.mutate({ id: pos.id, salesChannel: editPosSalesChannel, storeCode: editPosStoreCode, siteCode: editPosSiteCode, storeName: editPosStoreName });
                                  }
                                }}><Check className="w-4 h-4 text-green-600" /></Button>
                                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditingPosId(null)}><X className="w-4 h-4 text-muted-foreground" /></Button>
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="flex items-center gap-3 flex-1">
                                <Badge variant="outline" className="text-xs justify-center w-[50px] shrink-0">{pos.storeCode}</Badge>
                                <span className="text-xs text-muted-foreground font-mono w-[80px] shrink-0">{(pos as any).siteCode || "—"}</span>
                                <span className={`text-sm ${pos.isActive ? "" : "text-muted-foreground line-through"}`}>
                                  {pos.storeName}
                                  {!pos.isActive && <Badge variant="secondary" className="text-[10px] ml-2">Inactive</Badge>}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => {
                                  setEditingPosId(pos.id);
                                  setEditPosSalesChannel(pos.salesChannel);
                                  setEditPosStoreCode(pos.storeCode);
                                  setEditPosSiteCode((pos as any).siteCode || "");
                                  setEditPosStoreName(pos.storeName);
                                }}><Pencil className="w-3.5 h-3.5" /></Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => togglePosMutation.mutate({ id: pos.id, isActive: !pos.isActive })}
                                  className="text-xs"
                                >
                                  {pos.isActive ? <><EyeOff className="w-3.5 h-3.5 mr-1" /> Deactivate</> : <><Eye className="w-3.5 h-3.5 mr-1" /> Activate</>}
                                </Button>
                              </div>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ));
              })()}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Users Tab */}
        <TabsContent value="users" className="space-y-4 mt-4">
          <AlertDialog open={!!userPendingDelete} onOpenChange={(open) => { if (!open) setUserPendingDelete(null); }}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete this user?</AlertDialogTitle>
                <AlertDialogDescription>
                  {userPendingDelete ? `${userPendingDelete.name} (@${userPendingDelete.username}) will be removed and can no longer sign in. Past sales stay in the records.` : ""}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={deleteUserMutation.isPending}>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  disabled={deleteUserMutation.isPending}
                  onClick={(event) => {
                    event.preventDefault();
                    if (userPendingDelete) deleteUserMutation.mutate(userPendingDelete.id);
                  }}
                >
                  Delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Add New User</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
                <Input
                  className="h-11 sm:h-9"
                  value={newUserUsername}
                  onChange={e => setNewUserUsername(e.target.value)}
                  placeholder="Username"
                  data-testid="input-new-username"
                />
                <Input
                  value={newUserName}
                  onChange={e => setNewUserName(e.target.value)}
                  placeholder="Display name"
                  className="h-11 sm:h-9"
                  data-testid="input-new-user-name"
                />
                <Input
                  type="password"
                  value={newUserPin}
                  onChange={e => setNewUserPin(e.target.value)}
                  placeholder="PIN"
                  className="h-11 sm:h-9"
                  data-testid="input-new-user-pin"
                />
                <Select value={newUserRole} onValueChange={setNewUserRole}>
                  <SelectTrigger className="h-11 sm:h-9" data-testid="select-new-user-role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ba">BA</SelectItem>
                    <SelectItem value="part_time">Part Time</SelectItem>
                    <SelectItem value="management">Management</SelectItem>
                    {isAdminUser && <SelectItem value="admin">Admin</SelectItem>}
                    {isAdminUser && <SelectItem value="sales_manager">Sales Manager</SelectItem>}
                    {isAdminUser && <SelectItem value="brand_manager">Brand Manager</SelectItem>}
                  </SelectContent>
                </Select>
                <Button
                  onClick={() => createUserMutation.mutate()}
                  disabled={!newUserUsername.trim() || !newUserName.trim() || !newUserPin.trim() || createUserMutation.isPending}
                  className="h-11 sm:h-9"
                  data-testid="button-add-user"
                >
                  <Plus className="w-4 h-4 mr-1" /> Add
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Manage Users</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {(() => {
                // Sort: management first, then BA, then Part Time; within each group sort by name
                const roleOrder: Record<string, number> = { admin: 0, sales_manager: 1, brand_manager: 2, management: 3, ba: 4, part_time: 5 };
                const sorted = [...users].sort((a, b) => {
                  const ra = roleOrder[a.role] ?? 6, rb = roleOrder[b.role] ?? 6;
                  if (ra !== rb) return ra - rb;
                  return a.name.localeCompare(b.name);
                });
                const beautyAdvisors = sorted.filter(u => u.role === "ba");
                // Salary and hourly pay sit on these two groups. Only Admin and Sales Manager may see pay.
                const advisorGroups = canSeePay(authUser?.role)
                  ? [
                      { label: "Full-time Beauty Advisors", items: beautyAdvisors.filter(u => u.canViewHistory), tone: "full" },
                      { label: "Part-time Beauty Advisors", items: beautyAdvisors.filter(u => !u.canViewHistory), tone: "part" },
                    ]
                  : [];
                const groups = [
                  { label: "Admin", items: sorted.filter(u => u.role === "admin"), tone: "" },
                  { label: "Sales Managers", items: sorted.filter(u => u.role === "sales_manager"), tone: "" },
                  { label: "Brand Managers", items: sorted.filter(u => u.role === "brand_manager"), tone: "" },
                  { label: "Management", items: sorted.filter(u => u.role === "management"), tone: "" },
                  ...advisorGroups,
                  { label: "Part Time", items: sorted.filter(u => u.role === "part_time"), tone: "" },
                ].filter(g => g.items.length > 0);
                // Sort POS once for all users
                const sortedPos = [...activePos].sort((a, b) => {
                  const ch = a.salesChannel.localeCompare(b.salesChannel);
                  return ch !== 0 ? ch : a.storeCode.localeCompare(b.storeCode);
                });
                return groups.map(group => (
                  <div key={group.label}>
                    <div className={`px-4 py-2 border-b ${
                      group.tone === "full" ? "bg-teal-50 dark:bg-teal-950/40" :
                      group.tone === "part" ? "bg-violet-50 dark:bg-violet-950/40" :
                      "bg-muted/50"
                    }`}>
                      <span className={`text-xs font-semibold uppercase tracking-wider ${
                        group.tone === "full" ? "text-teal-800 dark:text-teal-300" :
                        group.tone === "part" ? "text-violet-800 dark:text-violet-300" :
                        "text-muted-foreground"
                      }`}>{group.label}</span>
                      <span className="text-xs text-muted-foreground ml-2">({group.items.length})</span>
                    </div>
                    <div className="divide-y">
                {group.items.map(user => (
                  <div key={user.id} className="px-4 py-3 space-y-2">
                    {editingUserId === user.id ? (
                      /* Edit mode */
                      <>
                        <div className="flex items-center gap-2 flex-wrap">
                          <Users className="w-4 h-4 text-muted-foreground" />
                          <Input className="w-[100px] sm:w-[140px] h-8 text-sm" value={editUserName} onChange={(e) => setEditUserName(e.target.value)} placeholder="Name" />
                          <Input className="w-[80px] sm:w-[120px] h-8 text-sm" value={editUserUsername} onChange={(e) => setEditUserUsername(e.target.value)} placeholder="Username" />
                          {isPrivilegedRole(user.role) && !isAdminUser ? (
                            <Badge variant="outline" className="text-xs">{ROLE_LABELS[user.role] ?? user.role}</Badge>
                          ) : (
                          <Select value={editUserRole} onValueChange={setEditUserRole}>
                            <SelectTrigger className="w-[120px] sm:w-[150px] h-8 text-sm"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="ba">BA</SelectItem>
                              <SelectItem value="part_time">Part Time</SelectItem>
                              <SelectItem value="management">Management</SelectItem>
                              {isAdminUser && <SelectItem value="admin">Admin</SelectItem>}
                              {isAdminUser && <SelectItem value="sales_manager">Sales Manager</SelectItem>}
                              {isAdminUser && <SelectItem value="brand_manager">Brand Manager</SelectItem>}
                            </SelectContent>
                          </Select>
                          )}
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => {
                            if (editUserName && editUserUsername) {
                              const role = isPrivilegedRole(user.role) && !isAdminUser ? user.role : editUserRole;
                              editUserMutation.mutate({ id: user.id, name: editUserName, username: editUserUsername, role });
                            }
                          }}><Check className="w-4 h-4 text-green-600" /></Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditingUserId(null)}><X className="w-4 h-4 text-muted-foreground" /></Button>
                        </div>
                      </>
                    ) : (
                      /* View mode */
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                          <Users className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                          <span className={`text-sm truncate ${
                            !user.isActive ? "text-muted-foreground line-through" :
                            user.role === "ba" && user.canViewHistory ? "font-medium text-teal-800 dark:text-teal-300" :
                            user.role === "ba" && !user.canViewHistory ? "font-medium text-violet-800 dark:text-violet-300" :
                            "font-medium"
                          }`}>
                            {user.name}
                          </span>
                          <Badge variant="outline" className="text-xs">@{user.username}</Badge>
                          {!user.isActive && <Badge variant="secondary" className="text-xs">Inactive</Badge>}
                        </div>
                        <div className="flex items-center gap-1">
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => {
                            setEditingUserId(user.id);
                            setEditUserName(user.name);
                            setEditUserUsername(user.username);
                            setEditUserRole(user.role);
                          }}><Pencil className="w-3.5 h-3.5" /></Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-xs"
                            onClick={() => {
                              if (resetPinUserId === user.id) {
                                setResetPinUserId(null);
                                setResetPinValue("");
                              } else {
                                setResetPinUserId(user.id);
                                setResetPinValue("");
                              }
                            }}
                          >
                            <KeyRound className="w-3.5 h-3.5 mr-1" /> PIN
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => toggleUserMutation.mutate({ id: user.id, isActive: !user.isActive })}
                            className="text-xs"
                          >
                            {user.isActive ? <><EyeOff className="w-3.5 h-3.5 mr-1" /> Deactivate</> : <><Eye className="w-3.5 h-3.5 mr-1" /> Activate</>}
                          </Button>
                          {isAdminUser && user.id !== authUser?.id && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-destructive"
                              onClick={() => setUserPendingDelete(user)}
                              aria-label={`Delete ${user.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>
                    )}

                    {resetPinUserId === user.id && (
                      <div className="flex gap-2 items-center ml-6">
                        <Input
                          type="password"
                          value={resetPinValue}
                          onChange={e => setResetPinValue(e.target.value)}
                          placeholder="New PIN"
                          className="w-32 h-8"
                        />
                        <Button
                          size="sm"
                          onClick={() => resetPinMutation.mutate({ id: user.id, pin: resetPinValue })}
                          disabled={!resetPinValue.trim() || resetPinMutation.isPending}
                          className="h-8"
                        >
                          Reset PIN
                        </Button>
                      </div>
                    )}

                    {user.role === "ba" && user.canViewHistory && (
                      <PersonPayBox userId={user.id} kind="salary" canEdit={canSeePay(authUser?.role)} />
                    )}
                    {((user.role === "ba" && !user.canViewHistory) || user.role === "part_time") && (
                      <PersonPayBox userId={user.id} kind="hourly" canEdit={canSeePay(authUser?.role)} />
                    )}

                    {/* POS Assignments — Option B: compact grid with channel/code prefix */}
                    {(user.role === "ba" || user.role === "part_time") && (
                      <div className="ml-6">
                        <p className="text-xs text-muted-foreground mb-1.5">Assigned POS:</p>
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-x-3 gap-y-1.5">
                          {sortedPos.map(pos => (
                            <label key={pos.id} className="flex items-center gap-1.5 text-xs cursor-pointer whitespace-nowrap">
                              <Checkbox
                                className="h-3.5 w-3.5"
                                checked={isUserPosAssigned(user.id, pos.id)}
                                onCheckedChange={(checked) => {
                                  toggleUserPosMutation.mutate({ userId: user.id, posId: pos.id, enabled: !!checked });
                                }}
                              />
                              <span className="font-mono text-[11px]">{pos.salesChannel.substring(0, 3).toUpperCase()}/{pos.storeCode}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Can View History toggle — BA only */}
                    {user.role === "ba" && (
                      <div className="ml-6 mt-2">
                        <label className="flex items-center gap-2 text-xs cursor-pointer">
                          <Checkbox
                            className="h-3.5 w-3.5"
                            checked={user.canViewHistory}
                            onCheckedChange={(checked) => {
                              editUserMutation.mutate({ id: user.id, name: user.name, username: user.username, role: user.role, canViewHistory: !!checked });
                            }}
                          />
                          <span>Can view past sales data</span>
                        </label>
                      </div>
                    )}
                  </div>
                ))}
                    </div>
                  </div>
                ));
              })()}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Brand-POS Availability Tab */}
        <TabsContent value="brand-pos" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Brand-POS Availability</CardTitle>
              <p className="text-xs text-muted-foreground">Check which brands are available at each POS location</p>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-3 md:hidden">
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-muted-foreground">Shop</span>
                  <Select value={brandPosId || activePos[0]?.id || ""} onValueChange={setBrandPosId}>
                    <SelectTrigger className="h-11"><SelectValue placeholder="Choose a shop" /></SelectTrigger>
                    <SelectContent>
                      {activePos.map(pos => (
                        <SelectItem key={pos.id} value={pos.id}>{pos.salesChannel} · {pos.storeCode} · {pos.storeName}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                <div className="space-y-2">
                  {activeBrands.map(brand => {
                    const posId = brandPosId || activePos[0]?.id || "";
                    return (
                      <label key={brand.id} className="flex min-h-12 items-center gap-3 rounded-lg border px-3">
                        <Checkbox
                          className="h-5 w-5"
                          checked={!!posId && isBrandPosAvailable(brand.id, posId)}
                          disabled={!posId}
                          onCheckedChange={(checked) => {
                            if (!posId) return;
                            toggleBrandPosMutation.mutate({ brandId: brand.id, posId, enabled: !!checked });
                          }}
                        />
                        <span className="text-sm font-medium">{brand.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="hidden overflow-x-auto md:block">
              {(() => {
                // Sort POS by channel then code, group by channel
                const sorted = [...activePos].sort((a, b) => {
                  const ch = a.salesChannel.localeCompare(b.salesChannel);
                  return ch !== 0 ? ch : a.storeCode.localeCompare(b.storeCode);
                });
                const channelGroups: { channel: string; items: typeof activePos }[] = [];
                for (const pos of sorted) {
                  const last = channelGroups[channelGroups.length - 1];
                  if (last && last.channel === pos.salesChannel) {
                    last.items.push(pos);
                  } else {
                    channelGroups.push({ channel: pos.salesChannel, items: [pos] });
                  }
                }
                const channelColors: Record<string, string> = {
                  "AEON": "bg-blue-50 dark:bg-blue-950/30",
                  "FACESSS": "bg-purple-50 dark:bg-purple-950/30",
                  "LOGON": "bg-amber-50 dark:bg-amber-950/30",
                  "SOGO": "bg-green-50 dark:bg-green-950/30",
                };
                return (
                  <table className="w-full text-xs">
                    <thead>
                      {/* Channel group header row */}
                      <tr>
                        <th className="sticky left-0 bg-card z-10"></th>
                        {channelGroups.map(g => (
                          <th key={g.channel} colSpan={g.items.length}
                            className={`text-center py-1.5 text-[10px] font-semibold uppercase tracking-wider border-b ${channelColors[g.channel] || "bg-muted/30"}`}>
                            {g.channel}
                          </th>
                        ))}
                      </tr>
                      {/* Store code row */}
                      <tr className="border-b">
                        <th className="text-left py-2 pr-3 font-medium text-muted-foreground sticky left-0 bg-card z-10">Brand</th>
                        {sorted.map(pos => (
                          <th key={pos.id} className="text-center py-2 px-1.5 font-medium text-muted-foreground whitespace-nowrap min-w-[44px]">
                            {pos.storeCode}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {activeBrands.map(brand => (
                        <tr key={brand.id} className="border-b last:border-0 hover:bg-muted/20">
                          <td className="py-2 pr-3 font-medium sticky left-0 bg-card z-10 whitespace-nowrap">
                            {brand.name}
                          </td>
                          {sorted.map(pos => (
                            <td key={pos.id} className="text-center py-2 px-1">
                              <Checkbox
                                className="h-3.5 w-3.5"
                                checked={isBrandPosAvailable(brand.id, pos.id)}
                                onCheckedChange={(checked) => {
                                  toggleBrandPosMutation.mutate({
                                    brandId: brand.id,
                                    posId: pos.id,
                                    enabled: !!checked,
                                  });
                                }}
                                data-testid={`brand-pos-${brand.id}-${pos.id}`}
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              })()}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Brands Tab */}
        <TabsContent value="brands" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Add New Brand</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Each brand has three initials boxes. A channel report can use a different code for the same brand, so enter each one. Novexpert can be NV, NOV, and NOVE. Any one of the three fills that brand’s actual sales. Leave a box empty when you do not have another code.
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Input
                  value={newBrandName}
                  onChange={e => setNewBrandName(e.target.value)}
                  placeholder="Brand name"
                  className="h-11 sm:h-9"
                  data-testid="input-new-brand"
                />
                {newBrandInitials.map((code, index) => (
                  <Input
                    key={index}
                    value={code}
                    onChange={e => setNewBrandInitials(prev => prev.map((item, i) => i === index ? e.target.value.toUpperCase() : item))}
                    placeholder={`Code ${index + 1}`}
                    className="h-11 uppercase sm:h-9"
                    aria-label={`Initials ${index + 1} for the new brand`}
                    data-testid={`input-new-brand-initials-${index + 1}`}
                  />
                ))}
                <div className="flex flex-col gap-1">
                  <label className="text-xs text-muted-foreground">Category</label>
                  <Select value={newBrandCategory} onValueChange={setNewBrandCategory}>
                    <SelectTrigger className="h-11 sm:h-9" data-testid="select-brand-category">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {categoryList.map(cat => (
                        <SelectItem key={cat.id} value={cat.name}>{cat.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  onClick={() => createBrandMutation.mutate()}
                  disabled={!newBrandName.trim() || createBrandMutation.isPending}
                  data-testid="button-add-brand"
                >
                  <Plus className="w-4 h-4 mr-1" /> Add
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Manage Brands</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {brands.map(brand => (
                  <div key={brand.id} className="flex items-center justify-between gap-2 py-2 border-b last:border-0">
                    {editingBrandId === brand.id ? (
                      /* Edit mode */
                      <>
                        <div className="flex items-center gap-2 flex-1">
                          <Tag className="w-4 h-4 text-muted-foreground" />
                          <Input className="h-8 text-sm w-[180px]" value={editBrandName} onChange={(e) => setEditBrandName(e.target.value)} placeholder="Brand name" />
                          <Select value={editBrandCategory} onValueChange={setEditBrandCategory}>
                            <SelectTrigger className="w-48 h-8 text-sm"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {categoryList.map(cat => (
                                <SelectItem key={cat.id} value={cat.name}>{cat.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => {
                            if (editBrandName.trim()) {
                              editBrandMutation.mutate({ id: brand.id, name: editBrandName.trim(), category: editBrandCategory });
                            }
                          }}><Check className="w-4 h-4 text-green-600" /></Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditingBrandId(null)}><X className="w-4 h-4 text-muted-foreground" /></Button>
                        </div>
                      </>
                    ) : (
                      /* View mode */
                      <>
                        <div className="flex items-center gap-2">
                          <Tag className="w-4 h-4 text-muted-foreground" />
                          <span className={`text-sm ${brand.isActive ? "font-medium" : "text-muted-foreground line-through"}`}>
                            {brand.name}
                          </span>
                          <Badge variant="secondary" className="text-xs">{brand.category}</Badge>
                          {!brand.isActive && <Badge variant="secondary" className="text-xs">Inactive</Badge>}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {brandInitialSlots(brand.initials).map((saved, index) => (
                            <Input
                              key={index}
                              className="h-8 w-20 text-sm uppercase"
                              placeholder={`Code ${index + 1}`}
                              aria-label={`Initials ${index + 1} for ${brand.name}`}
                              value={(initialDraft[brand.id] ?? brandInitialSlots(brand.initials))[index] ?? saved}
                              onChange={e => setInitialDraft(prev => {
                                const current = prev[brand.id] ?? brandInitialSlots(brand.initials);
                                const next = [...current];
                                next[index] = e.target.value.toUpperCase();
                                return { ...prev, [brand.id]: next };
                              })}
                              onBlur={() => {
                                const typed = packBrandInitials(initialDraft[brand.id] ?? brandInitialSlots(brand.initials));
                                if (typed === packBrandInitials(brandInitialSlots(brand.initials))) {
                                  setInitialDraft(prev => {
                                    const next = { ...prev };
                                    delete next[brand.id];
                                    return next;
                                  });
                                  return;
                                }
                                saveInitialsMutation.mutate({ id: brand.id, initials: typed });
                              }}
                              onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                              data-testid={`input-brand-initials-${brand.id}-${index + 1}`}
                            />
                          ))}
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => {
                            setEditingBrandId(brand.id);
                            setEditBrandName(brand.name);
                            setEditBrandCategory(brand.category);
                          }} data-testid={`edit-brand-${brand.id}`}><Pencil className="w-3.5 h-3.5" /></Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => toggleBrandMutation.mutate({ id: brand.id, isActive: !brand.isActive })}
                            className="text-xs"
                            data-testid={`toggle-brand-${brand.id}`}
                          >
                            {brand.isActive ? <><EyeOff className="w-3.5 h-3.5 mr-1" /> Deactivate</> : <><Eye className="w-3.5 h-3.5 mr-1" /> Activate</>}
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Categories Tab */}
        <TabsContent value="categories" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Add New Category</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-end gap-2">
                <Input
                  value={newCategoryName}
                  onChange={e => setNewCategoryName(e.target.value)}
                  placeholder="Category name"
                  className="flex-1"
                  data-testid="input-new-category"
                  onKeyDown={e => { if (e.key === 'Enter' && newCategoryName.trim()) createCategoryMutation.mutate(); }}
                />
                <Button
                  onClick={() => createCategoryMutation.mutate()}
                  disabled={!newCategoryName.trim() || createCategoryMutation.isPending}
                  data-testid="button-add-category"
                >
                  <Plus className="w-4 h-4 mr-1" /> Add
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Manage Categories</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {categoryList.map(cat => {
                  const brandsInCat = brands.filter(b => b.category === cat.name);
                  return (
                    <div key={cat.id} className="flex items-center justify-between py-2 border-b last:border-0">
                      {editingCategoryId === cat.id ? (
                        <div className="flex items-center gap-2 flex-1">
                          <Layers className="w-4 h-4 text-muted-foreground" />
                          <Input className="h-8 text-sm flex-1" value={editCategoryName} onChange={(e) => setEditCategoryName(e.target.value)} placeholder="Category name" />
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => {
                            if (editCategoryName.trim()) {
                              editCategoryMutation.mutate({ id: cat.id, name: editCategoryName.trim() });
                            }
                          }}><Check className="w-4 h-4 text-green-600" /></Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditingCategoryId(null)}><X className="w-4 h-4 text-muted-foreground" /></Button>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2">
                            <Layers className="w-4 h-4 text-muted-foreground" />
                            <span className="text-sm font-medium">{cat.name}</span>
                            {brandsInCat.length > 0 && (
                              <Badge variant="secondary" className="text-xs">{brandsInCat.length} brand{brandsInCat.length !== 1 ? 's' : ''}</Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => {
                              setEditingCategoryId(cat.id);
                              setEditCategoryName(cat.name);
                            }} data-testid={`edit-category-${cat.id}`}><Pencil className="w-3.5 h-3.5" /></Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-destructive hover:text-destructive"
                              disabled={brandsInCat.length > 0}
                              title={brandsInCat.length > 0 ? `Cannot delete: ${brandsInCat.length} brand(s) use this category` : "Delete category"}
                              onClick={() => deleteCategoryMutation.mutate(cat.id)}
                              data-testid={`delete-category-${cat.id}`}
                            ><Trash2 className="w-3.5 h-3.5" /></Button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
                {categoryList.length === 0 && (
                  <p className="text-sm text-muted-foreground py-4 text-center">No categories yet. Add one above.</p>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Incentives Tab */}
        <TabsContent value="incentives" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <CardTitle className="text-sm font-medium">Incentive Schemes</CardTitle>
                <Button size="sm" onClick={() => openIncDialog()}>
                  <Plus className="w-4 h-4 mr-1" /> Create Incentive
                </Button>
              </div>
              {/* Filters */}
              <div className="flex items-center gap-2 flex-wrap pt-2">
                <Select value={incentiveFilterMonth || "__all__"} onValueChange={v => setIncentiveFilterMonth(v === "__all__" ? "" : v)}>
                  <SelectTrigger className="w-[150px] h-8 text-xs"><SelectValue placeholder="All Months" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">All Months</SelectItem>
                    {incentiveMonths.map(m => {
                      const [y, mo] = m.split("-");
                      const label = `${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][parseInt(mo)-1]} ${y}`;
                      return <SelectItem key={m} value={m}>{label}</SelectItem>;
                    })}
                  </SelectContent>
                </Select>
                <Select value={incentiveFilterCategory || "__all__"} onValueChange={v => setIncentiveFilterCategory(v === "__all__" ? "" : v)}>
                  <SelectTrigger className="w-[170px] h-8 text-xs"><SelectValue placeholder="All Categories" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">All Categories</SelectItem>
                    {incentiveCategories.map(c => <SelectItem key={c} value={c}>{INCENTIVE_CATEGORY_LABELS[c]}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Input placeholder="Filter by target..." value={incentiveFilterTarget} onChange={e => setIncentiveFilterTarget(e.target.value)} className="w-[150px] h-8 text-xs" />
                {(incentiveFilterMonth || incentiveFilterCategory || incentiveFilterTarget) && (
                  <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => { setIncentiveFilterMonth(""); setIncentiveFilterCategory(""); setIncentiveFilterTarget(""); }}>Clear</Button>
                )}
                <span className="text-xs text-muted-foreground ml-auto">{incentiveSchemes.length} of {allIncentiveSchemes.length} schemes</span>
              </div>
            </CardHeader>
            <CardContent>
              {incentiveSchemes.length === 0 ? (
                <p className="text-sm text-muted-foreground py-6 text-center">
                  {allIncentiveSchemes.length === 0 ? "No incentive schemes yet. Create one to get started." : "No schemes match the current filters."}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">Name</th>
                        <th className="py-2 pr-3 font-medium">Month</th>
                        <th className="py-2 pr-3 font-medium">Category</th>
                        <th className="py-2 pr-3 font-medium">Target</th>
                        <th className="py-2 pr-3 font-medium">Threshold</th>
                        <th className="py-2 pr-3 font-medium">Reward</th>
                        <th className="py-2 pr-3 font-medium">Status</th>
                        <th className="py-2 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {incentiveSchemes.map(s => {
                        const [yr, mo] = s.month.split("-");
                        const monthLabel = `${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][parseInt(mo)-1]} ${yr}`;
                        return (
                        <tr key={s.id} className="border-b last:border-0">
                          <td className="py-2 pr-3 font-medium">{s.name}</td>
                          <td className="py-2 pr-3 text-xs whitespace-nowrap">{monthLabel}</td>
                          <td className="py-2 pr-3"><Badge variant="outline" className="text-xs">{INCENTIVE_CATEGORY_LABELS[s.category as IncentiveCategory] || s.category}</Badge></td>
                          <td className="py-2 pr-3 text-muted-foreground">{s.targetName || "—"}</td>
                          <td className="py-2 pr-3">{s.metric === "units" || s.metric === "gwp_given" ? `${s.threshold} units` : `HK$${s.threshold.toLocaleString()}`}</td>
                          <td className="py-2 pr-3">
                            <span>{formatReward(s)}</span>
                            {s.rewardTiers && JSON.parse(s.rewardTiers).length > 0 && <Badge variant="outline" className="ml-1 text-[10px] border-blue-300 text-blue-700">Tiered</Badge>}
                            {s.incentiveOffset && s.incentiveOffset > 0 && <Badge variant="outline" className="ml-1 text-[10px] border-orange-300 text-orange-700">+{s.incentiveOffset} offset</Badge>}
                            {s.comboBonus && <Badge variant="outline" className="ml-1 text-[10px] border-purple-300 text-purple-700">Combo</Badge>}
                            {s.storeThresholds && JSON.parse(s.storeThresholds).length > 0 && <Badge variant="outline" className="ml-1 text-[10px] border-teal-300 text-teal-700">Per-store</Badge>}
                          </td>
                          <td className="py-2 pr-3">
                            <Badge variant={s.isActive ? "default" : "secondary"} className="text-xs cursor-pointer" onClick={() => toggleIncentiveMutation.mutate({ id: s.id, isActive: !s.isActive })}>
                              {s.isActive ? "Active" : "Inactive"}
                            </Badge>
                          </td>
                          <td className="py-2 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openIncDialog(s)}><Pencil className="w-3.5 h-3.5" /></Button>
                              <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive" onClick={() => deleteIncentiveMutation.mutate(s.id)}><Trash2 className="w-3.5 h-3.5" /></Button>
                            </div>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Create/Edit Dialog */}
          <Dialog open={incentiveDialogOpen} onOpenChange={setIncentiveDialogOpen}>
            <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{editingIncentiveId ? "Edit Incentive" : "Create Incentive"}</DialogTitle>
              </DialogHeader>
              <div className="space-y-3 pt-2">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-sm font-medium">Month</Label>
                    <Input type="month" value={incForm.month || ""} onChange={e => setIncForm(f => ({ ...f, month: e.target.value }))} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-sm font-medium">Category</Label>
                    <Select value={incForm.category || ""} onValueChange={v => setIncForm(f => ({ ...f, category: v as IncentiveCategory, metric: metricForCategory(v), targetId: undefined, targetName: undefined }))}>
                      <SelectTrigger><SelectValue placeholder="Select category" /></SelectTrigger>
                      <SelectContent>
                        {incentiveCategories.map(c => (
                          <SelectItem key={c} value={c}>{INCENTIVE_CATEGORY_LABELS[c]}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Target selector based on category */}
                {incForm.category && (
                  <div className="space-y-1">
                    <Label className="text-sm font-medium">Target</Label>
                    {(incForm.category === "product_units" || incForm.category === "product_amount" || incForm.category === "brand_units" || incForm.category === "brand_amount" || incForm.category === "transaction_amount") && (
                      <Select value={incForm.targetId || ""} onValueChange={v => { const b = brands.find(b => b.id === v); setIncForm(f => ({ ...f, targetId: v, targetName: b?.name || "" })); }}>
                        <SelectTrigger><SelectValue placeholder="Select brand" /></SelectTrigger>
                        <SelectContent>
                          {brands.filter(b => b.isActive).map(b => (
                            <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {/* Products picker — available for any brand-targeted category */}
                    {incForm.targetId && (
                      <div className="space-y-2 mt-2">
                        <div className="flex items-center justify-between">
                          <Label className="text-sm font-medium">Qualifying Products <span className="text-xs text-muted-foreground font-normal">(optional — leave empty for all brand products)</span></Label>
                          <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => { setProductPickerOpen(true); setProductSearchText(""); }}>
                            <Search className="w-3 h-3" /> Look up
                          </Button>
                        </div>
                        {incTargetProducts.length > 0 && (
                          <div className="space-y-1 max-h-[120px] overflow-y-auto border rounded-md p-2">
                            {incTargetProducts.map((p, i) => (
                              <div key={p.sgCode} className="flex items-center gap-2 text-xs">
                                <span className="font-mono text-muted-foreground w-20 shrink-0">{p.sgCode}</span>
                                <span className="flex-1 truncate">{p.nameChi || p.nameEng}{p.volume ? ` ${p.volume}` : ""}</span>
                                <Button size="icon" variant="ghost" className="h-5 w-5 shrink-0" onClick={() => setIncTargetProducts(prev => prev.filter((_, j) => j !== i))}><X className="w-3 h-3" /></Button>
                              </div>
                            ))}
                          </div>
                        )}
                        {incTargetProducts.length === 0 && (
                          <p className="text-xs text-muted-foreground italic">No specific products selected — applies to all {selectedBrandName || "brand"} products</p>
                        )}
                      </div>
                    )}
                    {incForm.category === "promo_achievement" && (
                      <Select value={incForm.targetId || ""} onValueChange={v => { const p = promotions.find(p => p.id === v); setIncForm(f => ({ ...f, targetId: v, targetName: p?.name || "" })); }}>
                        <SelectTrigger><SelectValue placeholder="Select promotion" /></SelectTrigger>
                        <SelectContent>
                          {promotions.filter(p => {
                            if (!p.isActive) return false;
                            if (!incForm.month) return true;
                            // Show promos active during the selected month
                            const mStart = `${incForm.month}-01`;
                            const mEnd = `${incForm.month}-31`;
                            return p.startDate <= mEnd && p.endDate >= mStart;
                          }).map(p => (
                            <SelectItem key={p.id} value={p.id}>{p.name} ({p.type})</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {incForm.category === "pos_volume" && (
                      <Select value={incForm.targetId || ""} onValueChange={v => { const p = posLocations.find(p => p.id === v); setIncForm(f => ({ ...f, targetId: v, targetName: p ? `${p.salesChannel} — ${p.storeName}` : "" })); }}>
                        <SelectTrigger><SelectValue placeholder="Select POS location" /></SelectTrigger>
                        <SelectContent>
                          {posLocations.filter(p => p.isActive).map(p => (
                            <SelectItem key={p.id} value={p.id}>{p.salesChannel} — {p.storeName}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                )}

                {incForm.category && (
                  <div className="space-y-1">
                    <Label className="text-sm font-medium">Metric</Label>
                    <Badge variant="outline">{incForm.metric === "gwp_given" ? "GWP/PWP count" : incForm.metric === "transaction_amount" ? "Transaction Amount" : incForm.metric || "—"}</Badge>
                  </div>
                )}

                <div className="space-y-1">
                  <Label className="text-sm font-medium">
                    Threshold {incForm.metric === "transaction_amount" ? "(min amount per transaction HK$)" : incForm.metric === "units" || incForm.metric === "gwp_given" ? "(minimum units)" : "(minimum HK$)"}
                  </Label>
                  <Input type="number" min={0} value={incForm.threshold ?? ""} onChange={e => setIncForm(f => ({ ...f, threshold: parseFloat(e.target.value) || 0 }))} />
                  <p className="text-[11px] text-muted-foreground">
                    Minimum the BA must reach for any incentive to be paid. Below this, payout = HK$0.
                  </p>
                </div>

                <div className="space-y-1">
                  <Label className="text-sm font-medium">Reward Basis</Label>
                  <div className="flex gap-1">
                    {incentiveRewardBases.map(rb => (
                      <Button key={rb} size="sm" variant={incForm.rewardBasis === rb ? "default" : "outline"} onClick={() => setIncForm(f => ({ ...f, rewardBasis: rb }))}>
                        {rewardBasisLabels[rb]}
                      </Button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-sm font-medium">Reward Amount (HK$)</Label>
                    <Input type="number" min={0} value={incForm.rewardAmount ?? ""} onChange={e => setIncForm(f => ({ ...f, rewardAmount: parseFloat(e.target.value) || 0 }))} />
                  </div>
                  {incForm.rewardBasis === "per_amount" && (
                    <div className="space-y-1">
                      <Label className="text-sm font-medium">Per HK$ (unit)</Label>
                      <Input type="number" min={1} value={incForm.rewardPerAmountUnit ?? ""} onChange={e => setIncForm(f => ({ ...f, rewardPerAmountUnit: parseFloat(e.target.value) || 1000 }))} placeholder="1000" />
                    </div>
                  )}
                </div>

                {/* Reward Tiers — for tiered per-unit rates (TA/LA) */}
                {incForm.rewardBasis === "per_unit" && (
                  <div className="space-y-2 p-3 rounded-md border bg-blue-50/50 dark:bg-blue-950/20">
                    <div className="flex items-center justify-between">
                      <Label className="text-sm font-medium">Tiered Rates <span className="text-xs text-muted-foreground font-normal">(optional — overrides flat rate)</span></Label>
                      <Button size="sm" variant="outline" className="h-6 text-xs" onClick={() => setIncTiers(prev => [...prev, { minQty: prev.length > 0 ? (prev[prev.length - 1].maxQty ?? prev[prev.length - 1].minQty) + 1 : 1, rewardAmount: 0 }])}>
                        <Plus className="w-3 h-3 mr-1" /> Add Tier
                      </Button>
                    </div>
                    {incTiers.length > 0 && (
                      <>
                        {/* Calculation method toggle. Drives how payout is
                            computed once the BA crosses a tier:
                              flat     — every unit at the rate of the
                                         highest tier reached
                                         (55 × $9 = $495 for 35–49 / 50–64 / 65+).
                              marginal — graduated bands
                                         ((49−35)×$7 + (55−50)×$9 = $143).
                            The example string is recomputed live so the
                            admin sees the dollar consequence as they tweak
                            the tier values. */}
                        <div className="flex items-center gap-2 text-xs">
                          <Label className="font-medium">Calculation:</Label>
                          <div className="inline-flex rounded-md border overflow-hidden">
                            <button
                              type="button"
                              data-testid="button-tier-mode-flat"
                              className={`px-2.5 py-1 text-xs ${incTierMode === "flat" ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}
                              onClick={() => setIncTierMode("flat")}
                            >Flat (top tier rate × all units)</button>
                            <button
                              type="button"
                              data-testid="button-tier-mode-marginal"
                              className={`px-2.5 py-1 text-xs border-l ${incTierMode === "marginal" ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}
                              onClick={() => setIncTierMode("marginal")}
                            >Marginal (graduated bands)</button>
                          </div>
                        </div>
                        {(() => {
                          // Show a worked example using the currently
                          // configured tiers so admins see exactly which
                          // calculation path their choice maps to.
                          if (incTiers.length < 2) return null;
                          const sorted = [...incTiers].sort((a, b) => a.minQty - b.minQty);
                          const example = sorted[1].minQty + Math.max(1, Math.round(((sorted[1].maxQty ?? sorted[1].minQty + 5) - sorted[1].minQty) / 3));
                          if (incTierMode === "marginal") {
                            const parts: string[] = [];
                            let payout = 0;
                            for (const t of sorted) {
                              if (example < t.minQty) break;
                              const bandEnd = t.maxQty != null ? Math.min(example, t.maxQty) : example;
                              const w = bandEnd - t.minQty + 1;
                              if (w > 0) {
                                parts.push(`(${bandEnd}−${t.minQty}+1)×$${t.rewardAmount}`);
                                payout += w * t.rewardAmount;
                              }
                            }
                            return (
                              <p className="text-[11px] text-muted-foreground italic">
                                e.g. {example} pcs → {parts.join(" + ")} = HK${payout}
                              </p>
                            );
                          }
                          let topRate = 0;
                          for (const t of sorted) if (example >= t.minQty) topRate = t.rewardAmount;
                          return (
                            <p className="text-[11px] text-muted-foreground italic">
                              e.g. {example} pcs → {example}×${"$"}{topRate} = HK${example * topRate}
                            </p>
                          );
                        })()}
                      <div className="space-y-1.5">
                        {incTiers.map((tier, i) => (
                          <div key={i} className="flex items-center gap-2">
                            <span className="text-xs text-muted-foreground w-6">#{i + 1}</span>
                            <Input type="number" min={0} className="h-7 w-20 text-xs" placeholder="From" value={tier.minQty}
                              onChange={e => { const v = parseInt(e.target.value) || 0; setIncTiers(prev => prev.map((t, j) => j === i ? { ...t, minQty: v } : t)); }} />
                            <span className="text-xs">–</span>
                            <Input type="number" min={0} className="h-7 w-20 text-xs" placeholder="∞" value={tier.maxQty ?? ""}
                              onChange={e => { const v = e.target.value ? parseInt(e.target.value) : undefined; setIncTiers(prev => prev.map((t, j) => j === i ? { ...t, maxQty: v } : t)); }} />
                            <span className="text-xs text-muted-foreground">pcs →</span>
                            <div className="flex items-center gap-1">
                              <span className="text-xs">$</span>
                              <Input type="number" min={0} className="h-7 w-16 text-xs" value={tier.rewardAmount}
                                onChange={e => { const v = parseFloat(e.target.value) || 0; setIncTiers(prev => prev.map((t, j) => j === i ? { ...t, rewardAmount: v } : t)); }} />
                            </div>
                            <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => setIncTiers(prev => prev.filter((_, j) => j !== i))}><X className="w-3 h-3" /></Button>
                          </div>
                        ))}
                      </div>
                      </>
                    )}
                  </div>
                )}

                {/* Incentive Offset — first N units don't count toward reward */}
                {(incForm.rewardBasis === "per_unit" || incForm.rewardBasis === "per_transaction") && (
                  <div className="space-y-1">
                    <Label className="text-sm font-medium">Offset <span className="text-xs text-muted-foreground font-normal">(skip the first N units when calculating reward)</span></Label>
                    <Input type="number" min={0} className="w-32" value={incOffset ?? ""}
                      onChange={e => setIncOffset(e.target.value ? parseInt(e.target.value) : null)}
                      placeholder="0 (no offset)" />
                    <p className="text-[11px] text-muted-foreground">
                      Distinct from Threshold. Threshold gates eligibility (“did the BA qualify?”). Offset trims the first N units from the reward calculation once they qualify (e.g. Offset = 2 → BA earns from the 3rd unit onward).
                    </p>
                  </div>
                )}

                {/* Combo Bonus — additional bonus for combo/set (TA device+serum) */}
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <Checkbox checked={!!incCombo} onCheckedChange={ck => setIncCombo(ck ? { description: "", amount: 0 } : null)} />
                    <Label className="text-sm font-medium">Combo / Set Bonus <span className="text-xs text-muted-foreground font-normal">(additional bonus for selling specific combo)</span></Label>
                  </div>
                  {incCombo && (
                    <div className="pl-6 space-y-2 p-3 rounded-md border bg-purple-50/50 dark:bg-purple-950/20">
                      <div className="space-y-1">
                        <Label className="text-xs">Description</Label>
                        <Input value={incCombo.description} onChange={e => setIncCombo(prev => prev ? { ...prev, description: e.target.value } : null)} placeholder="e.g. Device + Serum combo" className="text-sm h-8" />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Bonus Amount (HK$)</Label>
                        <Input type="number" min={0} value={incCombo.amount} onChange={e => setIncCombo(prev => prev ? { ...prev, amount: parseFloat(e.target.value) || 0 } : null)} className="w-32 h-8" />
                      </div>
                    </div>
                  )}
                </div>

                {/* Per-Store Thresholds — store-specific minimums (AD) */}
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <Checkbox checked={incStoreThresholds.length > 0}
                      onCheckedChange={ck => {
                        if (ck) {
                          // Populate from selected POS or all active POS
                          const selectedPosIds = (incForm.posIds as any as string || "").split(",").filter(Boolean);
                          const locations = selectedPosIds.length > 0
                            ? posLocations.filter(p => selectedPosIds.includes(p.id))
                            : posLocations.filter(p => p.isActive);
                          setIncStoreThresholds(locations.map(p => ({ posId: p.id, posName: `${p.salesChannel} — ${p.storeName}`, threshold: incForm.threshold || 0 })));
                        } else {
                          setIncStoreThresholds([]);
                        }
                      }} />
                    <Label className="text-sm font-medium">Per-Store Thresholds <span className="text-xs text-muted-foreground font-normal">(different min targets per store)</span></Label>
                  </div>
                  {incStoreThresholds.length > 0 && (
                    <div className="max-h-[150px] overflow-y-auto border rounded-md p-2 space-y-1">
                      {incStoreThresholds.map((st, i) => (
                        <div key={st.posId} className="flex items-center gap-2">
                          <span className="text-xs flex-1 truncate">{st.posName}</span>
                          <Input type="number" min={0} className="h-7 w-20 text-xs" value={st.threshold}
                            onChange={e => setIncStoreThresholds(prev => prev.map((s, j) => j === i ? { ...s, threshold: parseFloat(e.target.value) || 0 } : s))} />
                          <span className="text-[10px] text-muted-foreground">{incForm.metric === "units" ? "pcs" : "HK$"}</span>
                          <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => setIncStoreThresholds(prev => prev.filter((_, j) => j !== i))}><X className="w-3 h-3" /></Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* POS Selection */}
                <div className="space-y-1">
                  <Label className="text-sm font-medium">POS Locations <span className="text-xs text-muted-foreground font-normal">(leave empty for all)</span></Label>
                  <div className="max-h-[150px] overflow-y-auto border rounded-md p-2 space-y-1">
                    {(() => {
                      const selectedIds = (incForm.posIds as any as string || "").split(",").filter(Boolean);
                      const channels = [...new Set(posLocations.filter(p => p.isActive).map(p => p.salesChannel))].sort();
                      return channels.map(ch => {
                        const stores = posLocations.filter(p => p.isActive && p.salesChannel === ch);
                        const allSel = stores.every(s => selectedIds.includes(s.id));
                        const someSel = stores.some(s => selectedIds.includes(s.id));
                        return (
                          <div key={ch} className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <Checkbox checked={allSel ? true : someSel ? "indeterminate" : false}
                                onCheckedChange={ck => {
                                  const ids = stores.map(s => s.id);
                                  setIncForm(f => {
                                    const cur = ((f.posIds as any as string) || "").split(",").filter(Boolean);
                                    const next = ck ? [...new Set([...cur, ...ids])] : cur.filter(id => !ids.includes(id));
                                    return { ...f, posIds: next.join(",") || undefined };
                                  });
                                }} />
                              <span className="text-xs font-semibold">{ch}</span>
                            </div>
                            <div className="pl-6 space-y-0.5">
                              {stores.map(s => (
                                <div key={s.id} className="flex items-center gap-2">
                                  <Checkbox checked={selectedIds.includes(s.id)}
                                    onCheckedChange={ck => {
                                      setIncForm(f => {
                                        const cur = ((f.posIds as any as string) || "").split(",").filter(Boolean);
                                        const next = ck ? [...cur, s.id] : cur.filter(id => id !== s.id);
                                        return { ...f, posIds: next.join(",") || undefined };
                                      });
                                    }} />
                                  <span className="text-xs">{s.storeName}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-sm font-medium">Notes (optional)</Label>
                  <Textarea value={incForm.notes || ""} onChange={e => setIncForm(f => ({ ...f, notes: e.target.value }))} rows={2} placeholder="Additional details..." />
                </div>

                {/* Auto-generated name + description — Traditional Chinese */}
                {incForm.category && (() => {
                  const target = incForm.targetName || "";
                  const isProductCat = incForm.category === "product_units" || incForm.category === "product_amount";
                  // Use target products list for name generation
                  const prodName = incTargetProducts.length > 0
                    ? (incTargetProducts.length === 1
                        ? (incTargetProducts[0].nameChi || incTargetProducts[0].nameEng) + (incTargetProducts[0].volume ? ` ${incTargetProducts[0].volume}` : "")
                        : `${incTargetProducts.length}款產品`)
                    : (isProductCat ? incProductName : "");
                  const isUnits = incForm.metric === "units" || incForm.metric === "gwp_given";
                  const isTxn = incForm.metric === "transaction_amount";
                  const thresholdText = isTxn ? `每筆>HK$${(incForm.threshold || 0).toLocaleString()}` : isUnits ? `${incForm.threshold || 0}件` : `HK$${(incForm.threshold || 0).toLocaleString()}`;
                  let rewardShort = "";
                  if (incTiers.length > 0) {
                    rewardShort = incTiers.map(t => `$${t.rewardAmount}/${t.minQty}+`).join(", ");
                  } else if (incForm.rewardBasis === "per_unit") rewardShort = `HK$${incForm.rewardAmount || 0}/件`;
                  else if (incForm.rewardBasis === "per_amount") rewardShort = `HK$${incForm.rewardAmount || 0}/HK$${(incForm.rewardPerAmountUnit || 1000).toLocaleString()}`;
                  else if (incForm.rewardBasis === "per_transaction") rewardShort = `HK$${incForm.rewardAmount || 0}/筆`;
                  else rewardShort = `獎金HK$${incForm.rewardAmount || 0}`;
                  if (incOffset && incOffset > 0) rewardShort += ` (第${incOffset + 1}件起)`;
                  if (incCombo) rewardShort += ` +$${incCombo.amount}組合`;
                  // Name format: [Brand] [Product], [Threshold], [Reward]
                  const namePrefix = target && prodName ? `${target} ${prodName}` : target || prodName;
                  const autoName = namePrefix
                    ? `${namePrefix}, ${thresholdText}, ${rewardShort}`
                    : `${thresholdText}, ${rewardShort}`;
                  // Sync name into form if not editing
                  if (!editingIncentiveId && incForm.name !== autoName) {
                    setTimeout(() => setIncForm(f => ({ ...f, name: autoName })), 0);
                  }
                  const catZh: Record<string, string> = {
                    product_units: "產品銷售（件數）", product_amount: "產品銷售（金額）",
                    promo_achievement: "推廣達標", brand_units: "品牌銷售（件數）",
                    brand_amount: "品牌銷售（金額）", pos_volume: "銷售點銷售額",
                    transaction_amount: "每筆交易金額",
                  };
                  const catLabel = catZh[incForm.category as string] || incForm.category;
                  let rewardLong = "";
                  if (incTiers.length > 0) {
                    // Append calc-mode suffix so the auto description
                    // makes the difference clear to the BA reading it:
                    //   marginal → 逕級計算 (each band paid at its own rate)
                    //   flat     → 平均計算 (all units at the highest tier)
                    const modeZh = incTierMode === "marginal"
                      ? "（逕級計算：每階梯依本階獎勵計）"
                      : "（平均計算：全部件數以最高階獎勵計）";
                    rewardLong = "階梯獎勵: " + incTiers.map(t => `${t.minQty}${t.maxQty ? `-${t.maxQty}` : "+"}件=$${t.rewardAmount}/件`).join(", ") + modeZh;
                  } else if (incForm.rewardBasis === "per_unit") rewardLong = `每售出一件可獲HK$${incForm.rewardAmount || 0}`;
                  else if (incForm.rewardBasis === "per_amount") rewardLong = `每達HK$${(incForm.rewardPerAmountUnit || 1000).toLocaleString()}銷售額可獲HK$${incForm.rewardAmount || 0}`;
                  else if (incForm.rewardBasis === "per_transaction") rewardLong = `每筆合資格交易可獲HK$${incForm.rewardAmount || 0}`;
                  else rewardLong = `可獲固定獎金HK$${incForm.rewardAmount || 0}`;
                  if (incOffset && incOffset > 0) rewardLong += `（由第${incOffset + 1}件起計）`;
                  if (incCombo) rewardLong += `。另加組合獎金HK$${incCombo.amount}（${incCombo.description || "組合"}）`;
                  const descSubject = isProductCat && prodName ? `${target} ${prodName}` : (target || "目標");
                  let descZh = "";
                  if (isTxn) {
                    descZh = `${descSubject}，每筆交易金額超過HK$${(incForm.threshold || 0).toLocaleString()}，${rewardLong}。`;
                  } else if (incForm.category === "promo_achievement") {
                    descZh = `達成${target || "目標"}推廣目標${thresholdText}，${rewardLong}。`;
                  } else {
                    descZh = `${descSubject}，${catLabel}達${thresholdText}，${rewardLong}。`;
                  }
                  if (incStoreThresholds.length > 0) {
                    descZh += " 各店目標: " + incStoreThresholds.map(st => `${st.posName.split(" — ").pop() || st.posName}=${st.threshold}`).join(", ") + "。";
                  }
                  if (incTargetProducts.length > 0) {
                    descZh += " 適用產品: " + incTargetProducts.map(p => `${p.sgCode} ${p.nameChi || p.nameEng}${p.volume ? " " + p.volume : ""}`).join(", ") + "。";
                  }
                  return (
                    <div className="space-y-2 p-3 rounded-md bg-muted/50 border">
                      <div className="space-y-1">
                        <Label className="text-xs text-muted-foreground">名稱 (Name)</Label>
                        <Input value={editingIncentiveId ? (incForm.name || "") : autoName} onChange={e => setIncForm(f => ({ ...f, name: e.target.value }))} className="text-sm h-8" />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs text-muted-foreground">自動生成描述</Label>
                        <p className="text-sm leading-relaxed">{descZh}</p>
                      </div>
                    </div>
                  );
                })()}
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setIncentiveDialogOpen(false)}>Cancel</Button>
                <Button type="button" onClick={submitIncentive} disabled={!incForm.name || !incForm.month || !incForm.category || saveIncentiveMutation.isPending}>
                  {saveIncentiveMutation.isPending ? "Saving..." : editingIncentiveId ? "Save Changes" : "Create"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Product Picker Dialog */}
          <Dialog open={productPickerOpen} onOpenChange={setProductPickerOpen}>
            <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Select Products — {selectedBrandName}</DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                <Input
                  placeholder="Search by code, name, or volume..."
                  value={productSearchText}
                  onChange={e => setProductSearchText(e.target.value)}
                  className="text-sm"
                  autoFocus
                />
                {loadingProducts && <p className="text-sm text-muted-foreground text-center py-4">Loading products from Simulator...</p>}
                {!loadingProducts && simulatorProducts.length === 0 && (
                  <p className="text-sm text-muted-foreground text-center py-4">No products found for {selectedBrandName}</p>
                )}
                {!loadingProducts && simulatorProducts.length > 0 && (
                  <div className="space-y-1 max-h-[400px] overflow-y-auto">
                    {simulatorProducts
                      .filter(p => {
                        if (!productSearchText) return true;
                        const q = productSearchText.toLowerCase();
                        return (p.sgCode || "").toLowerCase().includes(q)
                          || (p.nameEng || "").toLowerCase().includes(q)
                          || (p.nameChi || "").toLowerCase().includes(q)
                          || (p.volume || "").toLowerCase().includes(q);
                      })
                      .map((p: any) => {
                        const isSelected = incTargetProducts.some(tp => tp.sgCode === p.sgCode);
                        return (
                          <div
                            key={p.id}
                            className={`flex items-center gap-2 p-2 rounded-md cursor-pointer hover:bg-accent/50 transition-colors ${isSelected ? "bg-primary/10 border border-primary/30" : "border border-transparent"}`}
                            onClick={() => {
                              if (isSelected) {
                                setIncTargetProducts(prev => prev.filter(tp => tp.sgCode !== p.sgCode));
                              } else {
                                setIncTargetProducts(prev => [...prev, {
                                  sgCode: p.sgCode,
                                  nameEng: p.nameEng,
                                  nameChi: p.nameChi || undefined,
                                  volume: p.volume || undefined,
                                }]);
                              }
                            }}
                          >
                            <Checkbox checked={isSelected} className="pointer-events-none" />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs text-muted-foreground">{p.sgCode}</span>
                                {p.rrp > 0 && <span className="text-[10px] text-muted-foreground">RRP ${p.rrp}</span>}
                              </div>
                              <p className="text-sm truncate">{p.nameChi || p.nameEng}</p>
                              {p.nameChi && p.nameEng && <p className="text-xs text-muted-foreground truncate">{p.nameEng}</p>}
                              {p.volume && <span className="text-xs text-muted-foreground">{p.volume}</span>}
                            </div>
                            {isSelected && <Check className="w-4 h-4 text-primary shrink-0" />}
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
              <DialogFooter>
                <span className="text-xs text-muted-foreground mr-auto">{incTargetProducts.length} selected</span>
                <Button variant="outline" onClick={() => setProductPickerOpen(false)}>Done</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </TabsContent>

      </Tabs>
    </div>
  );
}
