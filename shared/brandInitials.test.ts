import { describe, expect, it } from "vitest";
import { brandInitialSlots, brandMatchesReportCode, canonicalBrandCode, packBrandInitials, seededBrandInitials } from "./scheme";

describe("brand initials", () => {
  it("folds report spellings to one code", () => {
    expect(canonicalBrandCode("athe")).toBe("AT");
    expect(canonicalBrandCode("AS")).toBe("ASD");
    expect(canonicalBrandCode("GD11")).toBe("GD");
    expect(canonicalBrandCode("NO")).toBe("NOVE");
  });

  it("knows the codes already mapped to brand names", () => {
    expect(seededBrandInitials("athé")).toBe("AT");
    expect(seededBrandInitials("BENESTEM")).toBe("BS");
    expect(seededBrandInitials("Bring Green")).toBe("BG");
    expect(seededBrandInitials("Adopt")).toBe("AD");
    expect(seededBrandInitials("Biolane")).toBe("");
  });

  it("uses the saved initials, including the accented brand name", () => {
    expect(brandMatchesReportCode({ name: "athé", initials: "AT" }, "AT")).toBe(true);
    expect(brandMatchesReportCode({ name: "BENESTEM", initials: "BS" }, "BS")).toBe(true);
    expect(brandMatchesReportCode({ name: "Bring Green", initials: "BG" }, "BG")).toBe(true);
    expect(brandMatchesReportCode({ name: "athé", initials: "AT" }, "AD")).toBe(false);
  });

  it("still matches a known name when initials have not been saved", () => {
    expect(brandMatchesReportCode({ name: "Adopt", initials: "" }, "AD")).toBe(true);
    expect(brandMatchesReportCode({ name: "athé", initials: "" }, "AT")).toBe(true);
  });

  it("treats three initials as the same brand", () => {
    const initials = packBrandInitials(["nv", "NOV", "NOVE"]);
    expect(initials).toBe("NV,NOV,NOVE");
    expect(brandInitialSlots(initials)).toEqual(["NV", "NOV", "NOVE"]);
    const brand = { name: "Novexpert", initials };
    expect(brandMatchesReportCode(brand, "NV")).toBe(true);
    expect(brandMatchesReportCode(brand, "NOV")).toBe(true);
    expect(brandMatchesReportCode(brand, "NOVE")).toBe(true);
    expect(brandMatchesReportCode(brand, "NO")).toBe(true);
    expect(brandMatchesReportCode(brand, "AD")).toBe(false);
  });
});
