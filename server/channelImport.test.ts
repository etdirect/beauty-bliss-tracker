import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { combineUploads, parseAeon, parseAeonSales, type StoredUpload } from "./channelImport";

function load(name: string) {
  return readFileSync(`artifacts/${name}`);
}

function stored(parsed: ReturnType<typeof parseAeon> | ReturnType<typeof parseAeonSales>, filename: string): StoredUpload {
  return { ...parsed, id: filename, month: "2026-10", filename, uploadedAt: "" };
}

describe("AEON channel reports", () => {
  it("reads the adjusted workbook month totals", () => {
    const parsed = parseAeon(load("AEON sales report_202610.xlsx"));
    const total = Math.round(parsed.brandDoors.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
    expect(parsed.kind).toBe("split");
    expect(total).toBe(260238.82);
    expect(parsed.skuLines.some(line => !!line.itemCode)).toBe(true);
  });

  it("reads daily sales from the Supergo sales report", () => {
    const parsed = parseAeonSales(load("AEON Supergo OCT 2026.xls"), "2026-10");
    const total = Math.round((parsed.dailyLines ?? []).reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
    const dates = new Set((parsed.dailyLines ?? []).map(row => row.date));
    expect(parsed.kind).toBe("cashier");
    expect(total).toBe(260238.82);
    expect(dates.size).toBeGreaterThan(20);
    expect((parsed.dailyLines ?? []).every(row => row.date.startsWith("2026-10"))).toBe(true);
  });

  it("rejects the adjusted workbook on the sales-report slot", () => {
    expect(() => parseAeonSales(load("AEON sales report_202610.xlsx"), "2026-10")).toThrow(/AEON sales report/);
  });

  it("uses adjusted brand totals and remaps daily lines when both files are uploaded", () => {
    const sales = stored(parseAeonSales(load("AEON Supergo OCT 2026.xls"), "2026-10"), "sales.xls");
    const adjusted = stored(parseAeon(load("AEON sales report_202610.xlsx")), "adjusted.xlsx");
    const combined = combineUploads("AEON", "2026-10", [sales, adjusted]);
    const total = Math.round(combined.brandDoors.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
    expect(total).toBe(260238.82);
    expect(combined.dailyLines.length).toBeGreaterThan(0);
    expect(combined.dailyLines.every(row => !!row.brandCode && row.brandCode !== "UNMAPPED")).toBe(true);
    const dailyTotal = Math.round(combined.dailyLines.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
    expect(dailyTotal).toBe(260238.82);
  });
});
