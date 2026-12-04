import { describe, expect, it } from "vitest";
import { resolveCounterShops, usualDoorIds } from "./doorMix";

const counters = [
  { id: "aeon", posIds: ["KH", "SK"] },
  { id: "kb-home", posIds: ["KB"] },
];

describe("settings ticks", () => {
  it("lights only the doors ticked on her name", () => {
    expect(usualDoorIds(["KH", "old-ktk", "KH"], ["KH", "KTK", "SK"])).toEqual(["KH"]);
  });
});

describe("monthly door mix", () => {
  it("keeps the usual doors when nothing is saved", () => {
    const shops = resolveCounterShops({
      counters,
      month: "2026-10",
      mixes: [],
      assignments: [{ userId: "mary", posId: "KH" }],
      baIds: ["mary"],
    });
    expect(shops.get("aeon")).toEqual(["KH", "SK"]);
    expect(shops.get("kb-home")).toEqual(["KB"]);
  });

  it("uses the saved doors for that month only", () => {
    const mixes = [
      { userId: "mary", month: "2026-11", posId: "KH" },
      { userId: "mary", month: "2026-11", posId: "KB" },
      { userId: "mary", month: "2026-12", posId: "KH" },
    ];
    const nov = resolveCounterShops({
      counters,
      month: "2026-11",
      mixes,
      assignments: [{ userId: "mary", posId: "KH" }],
      baIds: ["mary"],
    });
    const dec = resolveCounterShops({
      counters,
      month: "2026-12",
      mixes,
      assignments: [{ userId: "mary", posId: "KH" }],
      baIds: ["mary"],
    });
    expect(nov.get("aeon")).toEqual(["KH", "KB"]);
    expect(nov.get("kb-home")).toEqual([]);
    expect(dec.get("aeon")).toEqual(["KH"]);
  });
});
