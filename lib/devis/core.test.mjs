import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NEXT_STATUSES, SERVICES, isExpired, nextReference, parseDevis, scheduleOf, totalsOf, visite3dLines } from "./core.ts";
import { TIER_FIRST_PRICE, TIER_FIRST_SPACES, TIER_NEXT_PRICE, tierPrice } from "../ventes-3d/core.ts";

const line = (unitPrice, quantity = 1, rate = null) => ({ label: "x", detail: null, quantity, unitPrice, rate });
const body = (over = {}) => ({
  clientName: "Awa", subject: "Mutation", issuedOn: "2027-01-05", validUntil: "2027-02-04",
  lines: [{ label: "Mutation", quantity: "1", unitPrice: "250 000" }], official: [], depositPercent: "50",
  signatoryName: "A", signatoryRole: "DG", ...over,
});

describe("devis totals", () => {
  it("splits the fee, never the official part", () => {
    const d = { lines: [line(250_000)], official: [{ label: "a", amount: 40_000 }], vat: false, depositPercent: 50 };
    const t = totalsOf(d);
    assert.equal(t.total, 290_000);
    assert.deepEqual(scheduleOf(d, t).map((s) => s.amount), [125_000, 40_000, 125_000]);
  });
  it("puts VAT on the fee only, and the parts add up", () => {
    const t = totalsOf({ lines: [line(15_001)], official: [{ label: "a", amount: 1_000 }], vat: true, depositPercent: 50 });
    assert.equal(t.vat, 2_700);
    assert.equal(t.deposit + t.balance + t.official, t.total);
  });
  it("flags official fees without an amount", () => {
    const d = { lines: [line(1_000)], official: [{ label: "a", amount: null }], vat: false, depositPercent: 100 };
    const t = totalsOf(d);
    assert.equal(t.officialPending, true);
    assert.deepEqual(scheduleOf(d, t).map((s) => s.amount), [1_000, null]);
  });
  it("leaves a percentage price out of the total", () => {
    const d = { lines: [line(0, 1, "7 % de chaque loyer")], official: [], vat: true, depositPercent: 50 };
    assert.equal(totalsOf(d).total, 0);
    assert.deepEqual(scheduleOf(d, totalsOf(d)), []);
  });
});

describe("devis numbering and status", () => {
  it("counts per year, whatever the month", () => {
    assert.equal(nextReference([], "2027-01-05"), "001-01-2027-DG-RGO");
    assert.equal(nextReference(["009-12-2026-DG-RGO", "002-01-2027-DG-RGO"], "2027-02-01"), "003-02-2027-DG-RGO");
  });
  it("never returns to draft, and expires only once sent", () => {
    assert.ok(Object.values(NEXT_STATUSES).every((next) => !next.includes("brouillon")));
    assert.equal(isExpired({ status: "envoye", valid_until: "2027-01-01" }, "2027-01-02"), true);
    assert.equal(isExpired({ status: "envoye", valid_until: "2027-01-02" }, "2027-01-02"), false);
    assert.equal(isExpired({ status: "accepte", valid_until: "2027-01-01" }, "2027-01-02"), false);
  });
});

describe("devis validation", () => {
  it("reads typed amounts, and keeps an empty official fee as « à confirmer »", () => {
    const { value } = parseDevis(body({ official: [{ label: "Timbres", amount: "" }, { label: "Plan", amount: "5 000" }] }));
    assert.equal(value.lines[0].unitPrice, 250_000);
    assert.deepEqual(value.official.map((o) => o.amount), [null, 5_000]);
  });
  it("refuses what would print a wrong quote", () => {
    for (const bad of [
      { clientName: " " }, { subject: "" }, { lines: [] }, { lines: [{ label: "x", quantity: 1, unitPrice: "abc" }] },
      { lines: [{ label: "x", quantity: 0, unitPrice: 5 }] }, { official: [{ label: "x", amount: "-5" }] }, { official: "x" },
      { depositPercent: "120" }, { issuedOn: "2027-02-31" }, { validUntil: "2027-01-01" }, { signatoryName: "" },
    ]) assert.ok("error" in parseDevis(body(bad)), JSON.stringify(bad));
    assert.ok("error" in parseDevis(null));
  });
  it("every service of the menu makes a valid quote", () => {
    // A price of 0 is one the team must type in.
    for (const s of SERVICES.filter((x) => x.lines.every((l) => l.rate || l.unitPrice))) assert.ok("value" in parseDevis(body({ lines: s.lines, official: s.official })), s.id);
  });
  it("prices a 3D tour exactly like the Ventes 3D page", () => {
    const tier = { firstSpaces: TIER_FIRST_SPACES, firstPrice: TIER_FIRST_PRICE, nextPrice: TIER_NEXT_PRICE };
    for (const n of [1, 5, 6, 8, 17]) {
      const lines = visite3dLines(n, tier);
      assert.equal(totalsOf({ lines, official: [], vat: false, depositPercent: 50 }).fees, tierPrice(n), `${n}`);
      assert.ok("value" in parseDevis(body({ lines })));
    }
    assert.equal(visite3dLines(5, tier).length, 1);
  });
  it("never suggests a travel price", () => {
    assert.equal(SERVICES.find((s) => s.id === "deplacement-3d").lines[0].unitPrice, 0);
  });
  it("leaves official amounts for the team to fill in", () => {
    assert.ok(SERVICES.flatMap((s) => s.official).every((o) => o.amount === null));
  });
});
