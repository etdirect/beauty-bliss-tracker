import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/** Tall enough to tap on a phone, tighter on a desktop. */
export const touchControl = "h-11 text-base sm:h-9 sm:text-sm";

export function OfficePage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("p-3 sm:p-5 md:p-6 space-y-3.5 sm:space-y-5 max-w-7xl mx-auto pb-28 sm:pb-6", className)}>
      {children}
    </div>
  );
}

export function OfficeHeader({
  title,
  description,
  children,
  level = 2,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
  level?: 2 | 3;
}) {
  const Tag = level === 2 ? "h2" : "h3";
  return (
    <div className="space-y-1">
      <Tag className={level === 2 ? "text-lg sm:text-xl font-semibold tracking-tight" : "text-base font-semibold tracking-tight"}>{title}</Tag>
      {description && <p className="text-sm text-muted-foreground max-w-3xl">{description}</p>}
      {children}
    </div>
  );
}

export function ControlCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Card className={cn("rounded-xl border border-border/80 shadow-2xs", className)}>
      <CardContent className="p-3 sm:p-4">{children}</CardContent>
    </Card>
  );
}

export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("block min-w-0 space-y-1", className)}>
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3.5">{children}</div>;
}

export function Stat({
  label,
  value,
  hint,
  warn,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  warn?: boolean;
}) {
  return (
    <Card className="p-3 sm:p-4 rounded-xl border border-border/80 shadow-2xs">
      <div className="text-xs sm:text-sm font-medium text-foreground/80">{label}</div>
      <div className={cn("mt-1 text-base sm:text-xl font-bold tracking-tight tabular-nums truncate", warn && "text-amber-700")}>
        {value}
      </div>
      {hint && <div className="mt-0.5 text-[11px] text-muted-foreground">{hint}</div>}
    </Card>
  );
}

export function StickyActions({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-20 -mx-3 border-t bg-background/95 px-3 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">{children}</div>
    </div>
  );
}
