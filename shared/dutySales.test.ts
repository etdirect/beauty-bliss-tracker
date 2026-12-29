import { describe, expect, it } from "vitest";
import { brandMatchesReportCode } from "./scheme";
import { doorSalesQuery, reportSalesForDoor, reportSalesOnDates, typedSalesOnDates, workedDatesForShop } from "./dutySales";

describe("duty-day typed sales", () => {
  const duty = [
    { date: "2026-12-03", status: "WORKED", posId: "kh" },
    { date: "2026-12-04", status: "WORKED", posId: "kh" },
    { date: "2026-12-07", status: "REST", posId: "kh" },
    { date: "2026-12-08", status: "WORKED", posId: "sk" },
  ];

  it("keeps only worked days at that shop", () => {
    expect(Array.from(workedDatesForShop(duty, "kh")).sort()).toEqual(["2026-12-03", "2026-12-04"]);
  });

  it("adds typed sales for those days only", () => {
    const dates = workedDatesForShop(duty, "kh");
    const entries = [
      { counterId: "kh", brandId: "em", date: "2026-12-03", amount: 100 },
      { counterId: "kh", brandId: "em", date: "2026-12-04", amount: 50.5 },
      { counterId: "kh", brandId: "em", date: "2026-12-07", amount: 999 },
      { counterId: "sk", brandId: "em", date: "2026-12-03", amount: 20 },
      { counterId: "kh", brandId: "ph", date: "2026-12-03", amount: 10 },
    ];
    expect(typedSalesOnDates(entries, "em", "kh", dates)).toBe(150.5);
  });

  it("adds AEON report sales for worked days only", () => {
    const dates = workedDatesForShop(duty, "kh");
    const lines = [
      { date: "2026-12-03", siteCode: "001", brandCode: "EM", amount: 100 },
      { date: "2026-12-04", siteCode: "001", brandCode: "EM", amount: 50.5 },
      { date: "2026-12-07", siteCode: "001", brandCode: "EM", amount: 999 },
      { date: "2026-12-03", siteCode: "002", brandCode: "EM", amount: 20 },
      { date: "2026-12-03", siteCode: "001", brandCode: "PH", amount: 10 },
    ];
    expect(reportSalesOnDates(lines, "001", dates, code => code === "EM")).toBe(150.5);
  });
});

describe("door sales query", () => {
  it("accepts a month, channel, and door", () => {
    expect(doorSalesQuery({ month: "2026-11", channel: "AEON", siteCode: "006" })).toEqual({
      ok: true, month: "2026-11", channel: "AEON", siteCode: "006",
    });
  });

  it("rejects a missing door", () => {
    expect(doorSalesQuery({ month: "2026-11", channel: "AEON", siteCode: "" })).toEqual({
      ok: false, error: "Choose a door.",
    });
  });
});

describe("report sales for a door", () => {
  it("returns Kowloon Bay brand totals, including unmatched codes", () => {
    const rows = reportSalesForDoor(
      [
        { siteCode: "006", brandCode: "EM", qty: 2, amount: 10167.15 },
        { siteCode: "006", brandCode: "FN", qty: 1, amount: 83.5 },
        { siteCode: "001", brandCode: "EM", qty: 9, amount: 1 },
      ],
      "006",
      [{ id: "em", name: "Embryolisse", initials: "EM" }],
      brandMatchesReportCode,
    );
    expect(rows).toEqual([
      { brandCode: "EM", brandId: "em", name: "Embryolisse", qty: 2, amount: 10167.15 },
      { brandCode: "FN", brandId: null, name: "FN", qty: 1, amount: 83.5 },
    ]);
  });
});
