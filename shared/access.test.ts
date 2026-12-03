import { describe, expect, it } from "vitest";
import { canAssignRole, canChangeUserRole, deleteUserDecision } from "./access";

describe("user access for Sales Manager", () => {
  it("lets a Sales Manager create everyday accounts", () => {
    expect(canAssignRole("sales_manager", "ba")).toBe(true);
    expect(canAssignRole("sales_manager", "part_time")).toBe(true);
    expect(canAssignRole("sales_manager", "management")).toBe(true);
  });

  it("keeps Admin, Sales Manager, and Brand Manager roles with Admin", () => {
    expect(canAssignRole("sales_manager", "admin")).toBe(false);
    expect(canAssignRole("sales_manager", "sales_manager")).toBe(false);
    expect(canAssignRole("sales_manager", "brand_manager")).toBe(false);
    expect(canAssignRole("admin", "sales_manager")).toBe(true);
  });

  it("lets only an Admin delete someone else", () => {
    expect(deleteUserDecision("admin", "admin-1", "ba-1", true)).toBe("ok");
    expect(deleteUserDecision("admin", "admin-1", "admin-1", true)).toBe("self");
    expect(deleteUserDecision("sales_manager", "sm-1", "ba-1", true)).toBe("forbidden");
    expect(deleteUserDecision("brand_manager", "bm-1", "ba-1", true)).toBe("forbidden");
    expect(deleteUserDecision("management", "m-1", "ba-1", true)).toBe("forbidden");
    expect(deleteUserDecision("admin", "admin-1", "missing", false)).toBe("not_found");
  });

  it("lets a Sales Manager edit details without changing a privileged role", () => {
    expect(canChangeUserRole("sales_manager", "admin", "admin")).toBe(true);
    expect(canChangeUserRole("sales_manager", "ba", "part_time")).toBe(true);
    expect(canChangeUserRole("sales_manager", "admin", "ba")).toBe(false);
  });
});
