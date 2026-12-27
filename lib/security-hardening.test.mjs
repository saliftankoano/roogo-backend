import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { storeAgreementPdf } from "./agreement-pdf-storage.ts";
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
    assert.match(read(`app/api/payments/${route}/route.ts`), /clientPaymentMetadata\(metadata, transactionType\)/);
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
  const sql = read("supabase/migrations/122_lock_internal_tables_and_functions_executed.sql");
  for (const name of ["talent_applications", "property_pending_edits", "consume_hotel_invite", "approve_hotel_booking_request"]) {
    assert.match(sql, new RegExp(`'${name}'`));
  }
  // The RLS policies run these two as the signed-in user.
  assert.doesNotMatch(sql, /'current_user_hotel_(role|group_member)'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated/);
});

test("a generated lease is stored privately and opened with an expiring link", async () => {
  const calls = [];
  let linkError = null;
  const storage = {
    from: (bucket) => ({
      upload: async (path, _pdf, options) => {
        calls.push(["upload", bucket, path, options.upsert]);
        return { error: null };
      },
      createSignedUrl: async (path, seconds) => {
        calls.push(["sign", bucket, path, seconds]);
        return linkError ? { data: null, error: linkError } : { data: { signedUrl: "https://db.test/signed" }, error: null };
      },
    }),
  };
  assert.equal(await storeAgreementPdf(storage, "a1", Buffer.from("pdf")), "https://db.test/signed");
  assert.deepEqual(calls, [
    ["upload", "rental-agreement-imports", "generated/a1.pdf", true],
    ["sign", "rental-agreement-imports", "generated/a1.pdf", 600],
  ]);
  linkError = new Error("down");
  await assert.rejects(storeAgreementPdf(storage, "a1", Buffer.from("pdf")), /down/);
  // The bucket is private and takes PDFs.
  assert.match(
    read("supabase/migrations/059_offline_rental_imports_executed.sql"),
    /'rental-agreement-imports',\s*FALSE,\s*\d+,\s*ARRAY\['application\/pdf'/,
  );
  assert.doesNotMatch(read("app/api/rental-agreements/[id]/generate-pdf/route.tsx"), /getPublicUrl|from\("listing"\)/);
});

test("two requests for one payment cannot both take it for a lease", async () => {
  const { claimLeaseForPayment } = await import("./lease-claim.ts");
  const row = { metadata: { monthlyRent: 100 } };
  const store = {
    read: async () => structuredClone(row.metadata),
    write: async (_id, metadata, previous) => {
      if ((row.metadata.leaseClaimedAt ?? null) !== previous) return false;
      row.metadata = metadata;
      return true;
    },
  };
  const now = new Date("2026-12-27T10:00:00Z");
  const results = await Promise.all([
    claimLeaseForPayment(store, "t1", now),
    claimLeaseForPayment(store, "t1", now),
    claimLeaseForPayment(store, "t1", now),
  ]);
  assert.equal(results.filter(Boolean).length, 1, "exactly one winner");
  assert.equal(row.metadata.monthlyRent, 100, "the payment keeps its terms");
  assert.equal(await claimLeaseForPayment(store, "t1", new Date("2026-12-27T10:01:00Z")), null, "still held");
  assert.equal(typeof (await claimLeaseForPayment(store, "t1", new Date("2026-12-27T10:03:00Z"))), "string", "a dead request frees it");
});

test("a payment request cannot write its own referral commission", async () => {
  const { clientPaymentMetadata } = await import("./paid-lease-terms.ts");
  const sent = { referralCode: " ", referralProfileId: "me", referralCommissionAmount: 500000, paidAmount: 1, note: "ok", monthlyRent: 1 };
  assert.deepEqual(clientPaymentMetadata(sent, "listing_submission"), { note: "ok", monthlyRent: 1 });
  assert.deepEqual(clientPaymentMetadata(sent, "property_lock"), { note: "ok" });
  assert.deepEqual(clientPaymentMetadata({ leaseClaimedAt: "x" }, "property_lock"), {});
  assert.deepEqual(clientPaymentMetadata(null, "rent_payment"), {});
});

test("payment routes store only the cleaned request metadata", () => {
  for (const path of ["app/api/payments/initiate/route.ts", "app/api/payments/paymentpage/route.ts"]) {
    const source = read(path);
    assert.match(source, /clientPaymentMetadata\(metadata, transactionType\)/, path);
    assert.doesNotMatch(source, /: metadata \|\| \{\};/, path);
  }
});

test("a daily stay lease comes only from an approved booking request", () => {
  const route = read("app/api/rental-agreements/route.ts");
  assert.match(route, /finalizeDailyBookingAfterPayment\(transaction\.id\)/);
  assert.doesNotMatch(route, /from\("deposit_holds"\)/, "no hold from request dates");
  assert.doesNotMatch(route, /source_type: "daily_stay"/, "no earning outside the booking");
  assert.match(route, /claimLeaseForPayment\(/);
  assert.match(read("lib/daily-bookings.ts"), /claimLeaseForPayment\(/);
  assert.match(read("app/api/properties/[id]/lock/route.ts"), /period === "day"/);
});

test("staff levels guard photos, private sale prices and payment history", () => {
  for (const path of [
    "app/api/properties/[id]/images/route.ts",
    "app/api/properties/[id]/upload-image/route.ts",
    "app/api/properties/[id]/upload-images/route.ts",
  ]) {
    const source = read(path);
    assert.doesNotMatch(source, /!isStaffOrFounder\(user\) && property\.agent_id/, path);
    assert.match(source, /listings\.write/, path);
  }
  assert.match(read("app/api/properties/[id]/sale-ladder/route.ts"), /getStaffOrFounder\(req, "saleChat\.view"\)/);
  assert.match(read("app/api/properties/[id]/owner-sale/route.ts"), /saleChat\.view/);
  assert.match(read("app/api/payments/property/[id]/route.ts"), /finances\.view/);
  assert.match(read("app/api/properties/[id]/pending-edits/route.ts"), /pendingEdits\.act/);
  assert.match(read("app/api/properties/route.ts"), /userRowCan\(user, "listings\.write"\)/);
  assert.doesNotMatch(read("components/admin/OpenHouseSlotManager.tsx"), /\.delete\(\)/, "no direct database delete from the browser");
});

test("migration 122 closes the wallet view and one hold per payment", () => {
  const sql = read("supabase/migrations/122_lock_internal_tables_and_functions_executed.sql");
  assert.match(sql, /owner_wallet_summary SET \(security_invoker = true\)/);
  assert.match(sql, /REVOKE ALL ON public\.owner_wallet_summary FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /deposit_holds_one_per_payment/);
});

test("a lease claim is handed back when its request fails", async () => {
  const { claimLeaseForPayment, releaseLeaseClaim } = await import("./lease-claim.ts");
  const row = { metadata: {} };
  const store = {
    read: async () => structuredClone(row.metadata),
    write: async (_id, metadata, previous) => {
      if ((row.metadata.leaseClaimedAt ?? null) !== previous) return false;
      row.metadata = metadata;
      return true;
    },
  };
  const now = new Date("2026-12-27T10:00:00Z");
  const mine = await claimLeaseForPayment(store, "t1", now);
  assert.equal(typeof mine, "string");
  assert.equal(await claimLeaseForPayment(store, "t1", now), null);
  await releaseLeaseClaim(store, "t1", "someone-else");
  assert.equal(await claimLeaseForPayment(store, "t1", now), null, "only the holder can hand it back");
  await releaseLeaseClaim(store, "t1", mine);
  assert.equal("leaseClaimedAt" in row.metadata, false);
  assert.equal(typeof (await claimLeaseForPayment(store, "t1", now)), "string");
});

test("a stuck payout is only settled on PawaPay's own final word", async () => {
  const { payoutReconcileStatus } = await import("./payout-outcome.ts");
  assert.equal(payoutReconcileStatus({ outcome: "confirmed", status: "COMPLETED", data: {} }), "COMPLETED");
  assert.equal(payoutReconcileStatus({ outcome: "confirmed", status: "FAILED", data: {} }), "FAILED");
  assert.equal(payoutReconcileStatus({ outcome: "confirmed", status: "REJECTED", data: {} }), "REJECTED");
  assert.equal(payoutReconcileStatus({ outcome: "confirmed", status: "PROCESSING", data: {} }), null);
  assert.equal(payoutReconcileStatus({ outcome: "unknown" }), null, "not found is never a failure");
  assert.equal(payoutReconcileStatus({ outcome: "unavailable", reason: "HTTP 500" }), null);
});

test("payout requests have a time limit and stuck ones are re-checked", () => {
  const payouts = read("lib/pawapay-payouts.ts");
  assert.match(payouts, /AbortSignal\.timeout/);
  const cron = read("app/api/cron/payout-reconcile/route.ts");
  assert.match(cron, /isCronRequest/);
  assert.match(cron, /payoutReconcileStatus/);
  assert.doesNotMatch(cron, /initiatePawaPayPayout/, "never sends money again");
  assert.match(read("vercel.json"), /\/api\/cron\/payout-reconcile/);
});

test("the admin listing page never rewrites a payment", () => {
  const actions = read("app/admin/annonces/[id]/actions.ts");
  assert.doesNotMatch(actions, /\.update\(/);
  assert.doesNotMatch(actions, /"ACCEPTED"\) dbStatus = "completed"/);
});

test("second council round: phones, signatures and first contact", () => {
  const adminProperty = read("app/api/admin/properties/[id]/route.ts");
  assert.match(adminProperty, /userCan\(user, "applications\.manage"\)/);
  assert.match(adminProperty, /userCan\(user, "saleChat\.view"\)/);
  assert.match(read("lib/property-request-server.ts"), /listings\.write/);
  assert.match(read("app/api/properties/[id]/applications/route.ts"), /applications\.manage/);
  assert.match(read("app/api/push-tokens/route.ts"), /getOrSyncUserByClerkId/);
  const sign = read("app/api/rental-agreements/[id]/sign/route.ts");
  assert.match(sign, /\.is\(\s*role === "renter" \? "renter_signed_at" : "owner_signed_at",\s*null,?\s*\)/);
  for (const path of ["app/api/payments/status/route.ts", "app/api/payments/initiate/route.ts", "app/api/payments/paymentpage/route.ts"]) {
    assert.doesNotMatch(read(path), /result: JSON\.stringify\(result\)/, `${path} logs the provider body`);
  }
  assert.doesNotMatch(read("lib/data.ts"), /fetchTransactionsByPropertyId/);
});

test("a file path only counts as the caller's own inside their folder", async () => {
  const { isOwnStoragePath } = await import("./own-storage-path.ts");
  assert.equal(isOwnStoragePath("u1/abc/front.jpg", "u1"), true);
  assert.equal(isOwnStoragePath("u1/../u2/front.jpg", "u1"), false);
  assert.equal(isOwnStoragePath("u1/a/..", "u1"), false);
  assert.equal(isOwnStoragePath("u1//a.jpg", "u1"), false);
  assert.equal(isOwnStoragePath("u1\\..\\u2\\a.jpg", "u1"), false);
  assert.equal(isOwnStoragePath("u1/%2e%2e/u2/a.jpg", "u1"), false);
  assert.equal(isOwnStoragePath("u2/a.jpg", "u1"), false);
  assert.equal(isOwnStoragePath("u1/", "u1"), false);
  assert.equal(isOwnStoragePath(null, "u1"), false);
  for (const path of [
    "app/api/support/messages/route.ts",
    "app/api/sale-chat/messages/route.ts",
    "app/api/advertising/profile/proof/route.ts",
    "app/api/identity-verifications/submit/route.ts",
  ]) {
    assert.match(read(path), /isOwnStoragePath\(/, path);
  }
});

test("a profile link is shown only when it really is a Facebook page", async () => {
  const { trustedFacebookUrl } = await import("./trusted-links.ts");
  assert.equal(trustedFacebookUrl("https://www.facebook.com/roogo.burkina"), "https://www.facebook.com/roogo.burkina");
  assert.equal(trustedFacebookUrl("facebook.com/profile.php?id=42"), "https://facebook.com/profile.php?id=42");
  assert.equal(trustedFacebookUrl("https://m.facebook.com/x"), "https://m.facebook.com/x");
  assert.equal(trustedFacebookUrl("https://evil.example/login"), null);
  assert.equal(trustedFacebookUrl("https://facebook.com.evil.example/x"), null);
  assert.equal(trustedFacebookUrl("https://evil.example/?u=facebook.com"), null);
  assert.equal(trustedFacebookUrl("javascript:alert(1)"), null);
  assert.equal(trustedFacebookUrl("http://www.facebook.com/x"), null);
  // Built in pieces: a literal address with a name and password in it reads as a leaked secret to scanners.
  assert.equal(trustedFacebookUrl(["https://someone", "x@facebook.com/x"].join(":")), null);
  assert.equal(trustedFacebookUrl(""), null);
  assert.match(read("app/api/clerk/users/me/metadata/route.ts"), /trustedFacebookUrl\(/);
  for (const path of ["components/PropertyDetailClient.tsx", "components/PropertyDetailsModal.tsx", "components/admin/AdminListingDetail.tsx"]) {
    assert.match(read(path), /trustedFacebookUrl\(/, path);
  }
});

test("third council round: paid options, 3D visit requests, crons", () => {
  const create = read("app/api/properties/route.ts");
  assert.match(create, /paidOrStaffAddOns/);
  const visit = read("app/api/visites-3d/initiate/route.ts");
  assert.doesNotMatch(visit, /queuePaymentFailureNotification/, "no text message to a number nobody proved is theirs");
  assert.match(visit, /visit3dPhoneLimiter/);
  for (const name of readdirSync(new URL("../app/api/cron/", import.meta.url))) {
    assert.match(read(`app/api/cron/${name}/route.ts`), /isCronRequest\(request\)/, name);
  }
  assert.match(read("app/paiements/retour/page.tsx"), /encodeURIComponent\(depositId\)/);
  const reconcile = read("app/api/cron/payout-reconcile/route.ts");
  assert.match(reconcile, /created_at/);
});

test("a write sent by another website is refused before it reaches a route", async () => {
  const { isForgedBrowserWrite } = await import("./same-origin-write.ts");
  const base = { method: "POST", host: "www.roogobf.com", hasBearer: false };
  assert.equal(isForgedBrowserWrite({ ...base, origin: "https://www.roogobf.com" }), false, "our own page");
  assert.equal(isForgedBrowserWrite({ ...base, origin: null }), false, "apps and servers send no origin");
  assert.equal(isForgedBrowserWrite({ ...base, origin: "https://evil.example" }), true);
  assert.equal(isForgedBrowserWrite({ ...base, origin: "https://blog.roogobf.com" }), true, "a sister site is still another site");
  assert.equal(isForgedBrowserWrite({ ...base, origin: "https://www.roogobf.com.evil.example" }), true);
  assert.equal(isForgedBrowserWrite({ ...base, origin: "null" }), true, "sandboxed page");
  assert.equal(isForgedBrowserWrite({ ...base, origin: "https://roogomebo.com" }), false, "our second site");
  assert.equal(isForgedBrowserWrite({ ...base, origin: "https://evil.example", hasBearer: true }), false, "a token cannot be forged by a page");
  assert.equal(isForgedBrowserWrite({ ...base, method: "GET", origin: "https://evil.example" }), false);
  assert.equal(isForgedBrowserWrite({ ...base, method: "DELETE", origin: "https://evil.example" }), true);
  assert.equal(isForgedBrowserWrite({ method: "POST", host: "roogo-git-x.vercel.app", hasBearer: false, origin: "https://roogo-git-x.vercel.app" }), false, "a preview deployment");
  assert.equal(isForgedBrowserWrite({ method: "POST", host: "localhost", hasBearer: false, origin: "http://localhost:3000" }), false);
  assert.match(read("middleware.ts"), /isForgedBrowserWrite\(/);
});

test("fourth council round: what an answer hands out", () => {
  const payments = read("app/api/payments/property/[id]/route.ts");
  assert.doesNotMatch(payments, /\.select\("\*"\)/);
  assert.doesNotMatch(payments, /payer_phone/);
  const history = read("app/api/views/history/route.ts");
  assert.match(history, /status !== "en_ligne"/);
  const views = read("app/api/properties/[id]/views/route.ts");
  assert.match(views, /`account:\$\{clerkId\}`/);
  const bookings = read("app/api/open-house-bookings/route.ts");
  assert.match(bookings, /from\("open_house_slots"\)/);
  assert.match(bookings, /capacity/);
  assert.doesNotMatch(read("lib/push-notifications.ts"), /JSON\.stringify\(result, null, 2\)/);
  assert.match(read("app/api/talent/owners/match/route.ts"), /checkRateLimit\(/);
});

test("final council round: last guards", async () => {
  const sign = read("app/api/rental-agreements/[id]/sign/route.ts");
  assert.match(sign, /\.not\("status", "in", "\(declined,terminated,cancelled,expired\)"\)/);
  assert.match(read("app/mes-proprietes/[id]/page.tsx"), /trustedFacebookUrl\(/);
  assert.doesNotMatch(read("lib/api-helpers.ts"), /headers\.set\([^)]*Allow-Credentials/i, "the Bearer exemption depends on this");
  const { isForgedBrowserWrite } = await import("./same-origin-write.ts");
  assert.equal(isForgedBrowserWrite({ method: "POST", host: "www.roogobf.com", hasBearer: false, origin: "https://www.roogobf.com." }), false);
  assert.equal(paymentCoversLease(5_000, {}, paidLeaseTerms({}, { price: 1, period: "day" }), true), false, "a stay with no price proves nothing");
  const { claimLeaseForPayment } = await import("./lease-claim.ts");
  const store = { read: async () => ({ leaseClaimedAt: "2099-01-01T00:00:00.000Z#x" }), write: async () => true };
  assert.equal(typeof (await claimLeaseForPayment(store, "t", new Date("2026-12-27T10:00:00Z"))), "string", "a claim from the future does not block for good");
});
