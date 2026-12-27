import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { jsonForScript } from "./json-for-script.ts";
import { listingObjectPath } from "./listing-photo-url.ts";
import { canSignAgreement, clientLockMetadata, paidLeaseTerms, paymentCoversLease } from "./paid-lease-terms.ts";
import { payoutDefinitelyNotSent } from "./payout-outcome.ts";
import { isCronRequest, sameSecret } from "./same-secret.ts";
import { isSoldTransactionType } from "./sold-transactions.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("listing text cannot close the script tag it is printed in", () => {
  const value = { name: "Villa </script><script>alert(1)</script> & co" };
  const html = jsonForScript(value);
  assert.doesNotMatch(html, /[<>&]/);
  assert.deepEqual(JSON.parse(html), value);
});

test("a photo address only resolves inside our own public bucket", () => {
  const supabaseUrl = "https://db.test";
  const base = `${supabaseUrl}/storage/v1/object/public/listing/`;
  const mine = { supabaseUrl, propertyId: "p1" };
  assert.equal(listingObjectPath(`${base}p1/a%20b.jpg`, mine), "p1/a b.jpg");
  assert.equal(listingObjectPath(`${base}p2/a.jpg`, mine), null, "another listing");
  assert.equal(listingObjectPath(`${base}p1/..%2Fp2/a.jpg`, mine), null, "traversal");
  assert.equal(listingObjectPath("https://evil.test/storage/v1/object/public/listing/p1/a.jpg", mine), null);
  assert.equal(listingObjectPath(`${supabaseUrl}/storage/v1/object/public/other/p1/a.jpg`, mine), null);
  assert.equal(listingObjectPath("not a url", mine), null);
  assert.equal(listingObjectPath(`${base}p1/a.jpg`, { supabaseUrl: undefined }), null);
  assert.equal(listingObjectPath(`${base}p2/a.jpg`, { supabaseUrl }), "p2/a.jpg");
});

test("a paid lease takes its terms from the payment, then from the listing", () => {
  const property = { price: 100_000, caution_mois: 2, loyer_avance_mois: 1 };
  assert.deepEqual(
    paidLeaseTerms({ monthlyRent: 90_000, cautionMois: 0, loyerAvanceMois: 3 }, property),
    { monthlyRent: 90_000, cautionMois: 0, loyerAvanceMois: 3, startDate: undefined, endDate: undefined },
  );
  assert.deepEqual(paidLeaseTerms(null, property), {
    monthlyRent: 100_000, cautionMois: 2, loyerAvanceMois: 1, startDate: undefined, endDate: undefined,
  });
  const stay = paidLeaseTerms(
    { nightlyRate: 15_000, startDate: "2026-12-01", endDate: "2026-12-04" },
    { ...property, period: "day" },
  );
  assert.equal(stay.monthlyRent, 15_000);
  assert.equal(stay.startDate, "2026-12-01");
  assert.equal(stay.endDate, "2026-12-04");
  // Stay fields on a monthly payment are ignored.
  const monthly = paidLeaseTerms(
    { dailyBookingRequestId: "r", nightlyRate: 9_999_999, monthlyRent: 90_000 },
    { ...property, period: "month" },
  );
  assert.equal(monthly.monthlyRent, 90_000);
});

test("a move-in payment request cannot write what becomes money", () => {
  assert.deepEqual(
    clientLockMetadata({ ownerNetAmount: 1, stayAmount: 1, monthlyRent: 1, source: "app" }),
    { source: "app" },
  );
  assert.deepEqual(clientLockMetadata(undefined), {});
  for (const route of ["initiate", "paymentpage"]) {
    assert.match(read(`app/api/payments/${route}/route.ts`), /\? clientLockMetadata\(metadata\)/);
  }
});

test("a lease never hands out more than the payment collected", () => {
  const covers = (amount, paid, property) =>
    paymentCoversLease(amount, paid, paidLeaseTerms(paid, property), property.period === "day");
  const monthly = { price: 100_000, caution_mois: 2, loyer_avance_mois: 1, period: "month" };
  const paid = { monthlyRent: 100_000, cautionMois: 2, loyerAvanceMois: 1, cautionAmount: 200_000 };
  assert.equal(covers(300_000, paid, monthly), true);
  assert.equal(covers(300_000, paid, { ...monthly, price: 9_000_000 }), true, "a later price change is ignored");
  assert.equal(covers(300_000, { ...paid, propertyLockConflict: true }, monthly), false);
  // A stay paid 5 000, then the owner turns the listing into an expensive monthly one.
  const stay = { nightlyRate: 4_500, stayAmount: 4_500, ownerNetAmount: 4_000, cautionAmount: 0 };
  assert.equal(covers(5_000, stay, { ...monthly, price: 1_000_000, loyer_avance_mois: 12 }), false);
  assert.equal(covers(5_000, stay, { ...monthly, period: "day" }), true);
  // A monthly payment noted with invented stay money, then switched to daily.
  assert.equal(covers(5_000, { ownerNetAmount: 900_000 }, { ...monthly, period: "day" }), false);
  assert.equal(covers(null, paid, monthly), false);
  assert.equal(covers(300_000, null, { ...monthly, price: 0 }), false);
});

test("a refused lease cannot be signed back to life", () => {
  for (const status of ["draft", "sent", "renter_signed", "owner_signed", "active"]) {
    assert.equal(canSignAgreement(status), true, status);
  }
  assert.equal(canSignAgreement("declined"), false);
  assert.equal(canSignAgreement(null), false);
});

test("an uncertain payout is never treated as refused", () => {
  assert.equal(payoutDefinitelyNotSent(500, null), false);
  assert.equal(payoutDefinitelyNotSent(504, { status: "WHATEVER" }), false);
  assert.equal(payoutDefinitelyNotSent(408, null), false);
  assert.equal(payoutDefinitelyNotSent(409, null), false);
  assert.equal(payoutDefinitelyNotSent(500, { status: "NOT_FOUND" }), true);
  assert.equal(payoutDefinitelyNotSent(400, null), true);
});

test("secrets compare exactly and an unset secret matches nothing", () => {
  assert.equal(sameSecret("abc", "abc"), true);
  assert.equal(sameSecret("abd", "abc"), false);
  assert.equal(sameSecret("", ""), false);
  assert.equal(sameSecret("undefined", undefined), false);
  const cron = (authorization) => new Request("https://roogo.test", { headers: { authorization } });
  assert.equal(isCronRequest(cron("Bearer s3cret"), "s3cret"), true);
  assert.equal(isCronRequest(cron("Bearer undefined"), ""), false);
  assert.equal(isCronRequest(cron("Bearer other"), "s3cret"), false);
});

test("every cron route refuses calls when CRON_SECRET is not set", () => {
  for (const name of readdirSync(new URL("../app/api/cron/", import.meta.url))) {
    const source = read(`app/api/cron/${name}/route.ts`);
    assert.match(source, /isCronRequest\(request\)|!process\.env\.CRON_SECRET/, name);
  }
});

test("only transaction types with a server price can be bought", () => {
  for (const type of ["listing_submission", "property_lock", "rent_payment"]) {
    assert.equal(isSoldTransactionType(type), true, type);
  }
  for (const type of ["boost", "photography", "listing", "lock"]) {
    assert.equal(isSoldTransactionType(type), false, type);
  }
  for (const route of ["initiate", "paymentpage"]) {
    assert.match(read(`app/api/payments/${route}/route.ts`), /isSoldTransactionType\(transactionType\)/);
  }
});

test("migration 122 locks the internal tables and functions", () => {
  const sql = read("supabase/migrations/122_lock_internal_tables_and_functions.sql");
  for (const name of ["talent_applications", "property_pending_edits", "consume_hotel_invite", "approve_hotel_booking_request"]) {
    assert.match(sql, new RegExp(`'${name}'`));
  }
  // The RLS policies run these two as the signed-in user.
  assert.doesNotMatch(sql, /'current_user_hotel_(role|group_member)'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated/);
});
