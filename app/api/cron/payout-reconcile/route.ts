import { NextResponse } from "next/server";
import { isCronRequest } from "@/lib/same-secret";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { confirmPawaPayCallback } from "@/lib/pawapay-callback-check";
import { payoutReconcileStatus } from "@/lib/payout-outcome";
import { updateOwnerPayoutFromPawaPayStatus } from "@/lib/owner-wallet";
import { updateDepositRefundFromPawaPayStatus } from "@/lib/pawapay-payouts";

export const maxDuration = 60;

const BATCH_LIMIT = 20;
const OPEN_STATUSES = ["requested", "accepted", "processing", "enqueued"];
const MIN_AGE_MS = 15 * 60 * 1000;
const LONG_STUCK_MS = 24 * 60 * 60 * 1000;

/**
 * Owner payouts and deposit refunds only moved forward when PawaPay's callback
 * arrived. One lost callback left the owner's earnings reserved, or a tenant's
 * deposit unpaid, for good. This asks PawaPay about the ones still open and
 * records its final answer through the same functions the callback uses.
 *
 * It never sends money, and never treats "not found" or an unreadable answer
 * as a failure: those rows are only reported, for a person to settle.
 */
export async function GET(request: Request) {
  if (!isCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const before = new Date(Date.now() - MIN_AGE_MS).toISOString();
  const longStuckBefore = Date.now() - LONG_STUCK_MS;
  const summary = { checked: 0, settled: 0, stillOpen: 0, longStuck: 0 };

  try {
    const [payouts, refunds] = await Promise.all([
      supabaseAdmin
        .from("owner_payouts")
        .select("payout_id, created_at")
        .in("status", OPEN_STATUSES)
        .lt("updated_at", before)
        .order("updated_at", { ascending: true })
        .limit(BATCH_LIMIT),
      supabaseAdmin
        .from("deposit_refunds")
        .select("refund_id, created_at")
        .in("status", OPEN_STATUSES)
        .lt("updated_at", before)
        .order("updated_at", { ascending: true })
        .limit(BATCH_LIMIT),
    ]);
    if (payouts.error) throw payouts.error;
    if (refunds.error) throw refunds.error;

    const rows = [
      ...(payouts.data || []).map((row) => ({
        kind: "owner_payout" as const,
        id: row.payout_id as string,
        createdAt: row.created_at as string,
      })),
      ...(refunds.data || []).map((row) => ({
        kind: "deposit_refund" as const,
        id: row.refund_id as string,
        createdAt: row.created_at as string,
      })),
    ];

    for (const row of rows) {
      summary.checked += 1;
      try {
        const check = await confirmPawaPayCallback("payout", row.id);
        const finalStatus = payoutReconcileStatus(check);
        if (finalStatus && check.outcome === "confirmed") {
          const apply =
            row.kind === "owner_payout"
              ? updateOwnerPayoutFromPawaPayStatus
              : updateDepositRefundFromPawaPayStatus;
          await apply(row.id, finalStatus, check.data, check.data.failureReason);
          summary.settled += 1;
          console.log("[payout-reconcile] settled", {
            kind: row.kind,
            id: row.id,
            status: finalStatus,
          });
          continue;
        }
        summary.stillOpen += 1;
        // Move it to the back of the queue, so rows PawaPay cannot answer for
        // never keep newer ones from being checked.
        await supabaseAdmin
          .from(row.kind === "owner_payout" ? "owner_payouts" : "deposit_refunds")
          .update({ updated_at: new Date().toISOString() })
          .eq(row.kind === "owner_payout" ? "payout_id" : "refund_id", row.id)
          .in("status", OPEN_STATUSES);
        if (new Date(row.createdAt).getTime() < longStuckBefore) {
          summary.longStuck += 1;
          console.error("[payout-reconcile] open for more than a day", {
            kind: row.kind,
            id: row.id,
            answer: check.outcome,
          });
        }
      } catch (rowError) {
        summary.stillOpen += 1;
        console.error("[payout-reconcile] row failed", {
          kind: row.kind,
          id: row.id,
          error: String(rowError),
        });
      }
    }

    return NextResponse.json({ success: true, ...summary });
  } catch (error) {
    console.error("[payout-reconcile] failed", String(error));
    return NextResponse.json(
      { success: false, ...summary },
      { status: 500 },
    );
  }
}
