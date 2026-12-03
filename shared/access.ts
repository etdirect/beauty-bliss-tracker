export type AppRole =
  | "ba"
  | "part_time"
  | "management"
  | "admin"
  | "sales_manager"
  | "brand_manager";

const PRIVILEGED_ROLES = new Set(["admin", "sales_manager", "brand_manager"]);

export function isAdmin(role: string | null | undefined): boolean {
  return role === "admin";
}

/** Only an Admin may remove an account, and not their own login. */
export function deleteUserDecision(
  actorRole: string | null | undefined,
  actorId: string,
  targetId: string,
  targetExists: boolean,
): "ok" | "forbidden" | "not_found" | "self" {
  if (!isAdmin(actorRole)) return "forbidden";
  if (!targetExists) return "not_found";
  if (actorId === targetId) return "self";
  return "ok";
}

export function canSeePay(role: string | null | undefined): boolean {
  return role === "admin" || role === "sales_manager";
}

export function canSetTargets(role: string | null | undefined): boolean {
  return role === "admin" || role === "sales_manager" || role === "brand_manager";
}

export function canEditRoster(role: string | null | undefined): boolean {
  return role === "admin" || role === "sales_manager";
}

export function canEditActuals(role: string | null | undefined): boolean {
  return role === "admin" || role === "sales_manager";
}

export function canLockMonth(role: string | null | undefined): boolean {
  return role === "admin" || role === "sales_manager";
}

export function canReopenMonth(role: string | null | undefined): boolean {
  return role === "admin";
}

export function canEditCommissionSettings(role: string | null | undefined): boolean {
  return role === "admin";
}

/** Which doors a BA covers in a month. Not pay data. */
export function canSetDoorMix(role: string | null | undefined): boolean {
  return role === "admin" || role === "sales_manager" || role === "brand_manager" || role === "management";
}

/** Existing office screens plus the new roles that need them. */
export function canUseOfficeScreens(role: string | null | undefined): boolean {
  return role === "management" || role === "admin" || role === "sales_manager" || role === "brand_manager";
}

/** Settings screen. Management is excluded. Commission rates stay admin-only. */
export function canOpenSettings(role: string | null | undefined): boolean {
  return role === "admin" || role === "sales_manager" || role === "brand_manager";
}

export function isPrivilegedRole(role: string | null | undefined): boolean {
  return !!role && PRIVILEGED_ROLES.has(role);
}

/**
 * Who may grant a role on create, or when the role actually changes.
 * Sales Managers may add and edit everyday accounts (BA, part-time, management).
 * Admin, Sales Manager, and Brand Manager roles stay with Admin.
 */
export function canAssignRole(actorRole: string | null | undefined, newRole: string): boolean {
  if (isPrivilegedRole(newRole)) return actorRole === "admin";
  return actorRole === "admin" || actorRole === "sales_manager" || actorRole === "management";
}

/** Unchanged roles are allowed. Demoting a privileged account stays Admin-only. */
export function canChangeUserRole(
  actorRole: string | null | undefined,
  currentRole: string | null | undefined,
  nextRole: string | undefined,
): boolean {
  if (!nextRole || (currentRole !== undefined && nextRole === currentRole)) return true;
  if (isPrivilegedRole(currentRole) && actorRole !== "admin") return false;
  return canAssignRole(actorRole, nextRole);
}

/**
 * Pay routes. A BA may read and edit only her own row.
 * Brand managers, part-timers, and the old management role are refused.
 */
export function payRouteDecision(
  actorRole: string | null | undefined,
  actorId: string,
  subjectUserId: string,
): "ok" | "forbidden" {
  if (canSeePay(actorRole)) return "ok";
  if (actorRole === "ba" && actorId === subjectUserId) return "ok";
  return "forbidden";
}

export function monthEditDecision(
  status: "open" | "locked",
  actorRole: string | null | undefined,
  action: "edit" | "reopen",
): "ok" | "forbidden" {
  if (action === "reopen") return canReopenMonth(actorRole) ? "ok" : "forbidden";
  if (status === "locked") return "forbidden";
  return "ok";
}
