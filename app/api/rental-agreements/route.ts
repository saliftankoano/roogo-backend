import {
  canSignAgreement,
  paidLeaseTerms,
  paymentCoversLease,
} from "@/lib/paid-lease-terms";
import { NextResponse } from "next/server";
import { verifyToken } from "@clerk/backend";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { cors, corsOptions, errorResponse } from "@/lib/api-helpers";
import { getUserByClerkId } from "@/lib/user-sync";
import { notifyUserWithTemplate } from "@/lib/push-notifications";
import { addMonths, format } from "date-fns";
import { creditOwnerEarningsForSchedules } from "@/lib/owner-wallet";
import { unescapeText } from "@/lib/text-sanitize";
import { finalizeDailyBookingAfterPayment } from "@/lib/daily-bookings";
import {
  claimLeaseForPayment,
  releaseLeaseClaim,
  transactionLeaseClaims,
} from "@/lib/lease-claim";
import { captureServerEvent } from "@/lib/posthog-server";

/** The 12 monthly rows of a paid lease; the months paid at move-in are credited. */
async function createMoveInSchedules(lease: {
  agreementId: string;
  propertyId: string;
  renterId: string;
  ownerId: string;
  monthlyRent: number;
  advanceMonths: number;
  startDate: string | null;
  transactionId: string | null;
  now: Date;
}) {
  const scheduleStart = lease.startDate ? new Date(lease.startDate) : lease.now;
  const schedules = Array.from({ length: 12 }, (_, i) => {
    const isCoveredByMoveInPayment = i < lease.advanceMonths;
    return {
      agreement_id: lease.agreementId,
      property_id: lease.propertyId,
      renter_id: lease.renterId,
      owner_id: lease.ownerId,
      due_date: format(addMonths(scheduleStart, i), "yyyy-MM-dd"),
      amount: lease.monthlyRent,
      status: isCoveredByMoveInPayment ? "paid" : "upcoming",
      transaction_id: isCoveredByMoveInPayment ? lease.transactionId : null,
      paid_at: isCoveredByMoveInPayment ? lease.now.toISOString() : null,
    };
  });

  const { data: insertedSchedules, error: scheduleError } = await supabaseAdmin
    .from("rent_schedules")
    .insert(schedules)
    .select("id, status");

  if (scheduleError) {
    console.error("Error creating rent schedules:", scheduleError);
    return;
  }
  const paidScheduleIds = (insertedSchedules || [])
    .filter((schedule) => schedule.status === "paid")
    .map((schedule) => schedule.id);
  await creditOwnerEarningsForSchedules(paidScheduleIds);
}

/**
 * Gives a paid monthly lease its missing rent schedule. Runs under the lease
 * claim, which is only free once the request that wrote the lease is long
 * gone, so two repairs (or a repair and the original) never both insert.
 */
async function repairMoveInSchedules(agreementId: string, transactionId: string) {
  try {
    const { data: lease } = await supabaseAdmin
      .from("rental_agreements")
      .select(
        "id, status, property_id, renter_id, owner_id, monthly_rent, loyer_avance_mois, start_date, property_frequence",
      )
      .eq("id", agreementId)
      .maybeSingle();
    if (
      !lease ||
      lease.property_frequence === "journalier" ||
      !canSignAgreement(lease.status)
    ) {
      return;
    }
    const { count, error: countError } = await supabaseAdmin
      .from("rent_schedules")
      .select("id", { count: "exact", head: true })
      .eq("agreement_id", agreementId);
    if (countError) return;
    if ((count ?? 0) > 0) {
      // The rows exist; make sure the months paid at move-in were credited.
      // One credit per schedule is a database rule, so repeating is safe.
      const { data: paidRows } = await supabaseAdmin
        .from("rent_schedules")
        .select("id")
        .eq("agreement_id", agreementId)
        .eq("transaction_id", transactionId)
        .eq("status", "paid");
      await creditOwnerEarningsForSchedules((paidRows || []).map((row) => row.id));
      return;
    }

    const claims = transactionLeaseClaims(supabaseAdmin);
    const claim = await claimLeaseForPayment(claims, transactionId);
    if (!claim) return;

    // Checked again now that nobody else can be writing them.
    const { count: recount, error: recountError } = await supabaseAdmin
      .from("rent_schedules")
      .select("id", { count: "exact", head: true })
      .eq("agreement_id", agreementId);
    if (recountError || (recount ?? 0) > 0) return;

    console.error("Paid lease had no rent schedule, creating it:", {
      agreementId,
      transactionId,
    });
    await createMoveInSchedules({
      agreementId,
      propertyId: lease.property_id,
      renterId: lease.renter_id,
      ownerId: lease.owner_id,
      monthlyRent: Number(lease.monthly_rent),
      advanceMonths: Math.min(
        12,
        Math.max(1, Number(lease.loyer_avance_mois || 1)),
      ),
      startDate: lease.start_date || null,
      transactionId,
      now: new Date(),
    });
  } catch (error) {
    console.error("Rent schedule repair failed:", {
      agreementId,
      error: String(error),
    });
  }
}

export async function OPTIONS(req: Request) {
  return corsOptions(req);
}

/**
 * POST /api/rental-agreements
 * Supports two flows:
 *
 *   1. Owner flow: owner creates a draft agreement.
 *      Caller must be the property owner. renterId required in body.
 *      Agreement stays as "draft" for manual signing.
 *
 *   2. Renter flow (property_lock): renter calls after a completed property_lock payment.
 *      Caller must have a completed property_lock transaction for this property.
 *      owner_id is resolved from the property; renter_id is the caller.
 *      Agreement is immediately activated, 12 rent schedules are generated,
 *      and the first schedule is marked paid (covered by the property_lock payment).
 *
 * Body: { transactionId?, applicationId?, propertyId, renterId?, monthlyRent,
 *         cautionMois?, loyerAvanceMois?, startDate?, endDate?, termsText?, dosAndDonts?, interdictions? }
 */
export async function POST(req: Request) {
  try {
    const token = req.headers.get("authorization")?.replace("Bearer ", "");
    if (!token) return errorResponse("Unauthorized", 401, req);

    let clerkUserId: string;
    try {
      const { sub } = await verifyToken(token, {
        secretKey: process.env.CLERK_SECRET_KEY!,
      });
      clerkUserId = sub;
    } catch {
      return errorResponse("Invalid token", 401, req);
    }

    const user = await getUserByClerkId(clerkUserId);
    if (!user) return errorResponse("User not found", 404, req);

    const body = await req.json();
    const {
      applicationId,
      termsText,
      dosAndDonts = [],
      interdictions = [],
    } = body as {
      applicationId?: string;
      propertyId: string;
      renterId?: string;
      monthlyRent: number;
      cautionMois?: number;
      loyerAvanceMois?: number;
      startDate?: string;
      endDate?: string;
      termsText?: string;
      dosAndDonts?: string[];
      interdictions?: string[];
    };
    let {
      propertyId,
      renterId: bodyRenterId,
      monthlyRent,
      cautionMois,
      loyerAvanceMois,
    } = body as {
      propertyId: string;
      renterId?: string;
      monthlyRent: number;
      cautionMois?: number;
      loyerAvanceMois?: number;
    };
    let { startDate, endDate } = body as {
      startDate?: string;
      endDate?: string;
    };

    // The mobile owner flow opens the agreement from a Roogo application and
    // sends only applicationId. Resolve and validate the property/renter on the
    // server so that application_id remains reliable acquisition evidence.
    if (applicationId) {
      const { data: application, error: applicationError } = await supabaseAdmin
        .from("applications")
        .select(
          "id, property_id, user_id, status, properties(agent_id, price, caution_mois, loyer_avance_mois)",
        )
        .eq("id", applicationId)
        .single();

      const applicationProperty = application?.properties as unknown as {
        agent_id: string;
        price: number;
        caution_mois: number | null;
        loyer_avance_mois: number | null;
      } | null;

      if (applicationError || !application || !applicationProperty) {
        return errorResponse("Application not found", 404, req);
      }
      if (applicationProperty.agent_id !== user.id) {
        return errorResponse("Forbidden", 403, req);
      }
      if (!["approved", "attributed"].includes(application.status)) {
        return errorResponse(
          "Application must be approved before creating an agreement",
          409,
          req,
        );
      }

      propertyId = application.property_id;
      bodyRenterId = application.user_id;
      monthlyRent = Number(monthlyRent || applicationProperty.price);
      cautionMois = Number(
        cautionMois ?? applicationProperty.caution_mois ?? 0,
      );
      loyerAvanceMois = Number(
        loyerAvanceMois ?? applicationProperty.loyer_avance_mois ?? 1,
      );
    }

    if (!propertyId) {
      return errorResponse("propertyId is required", 400, req);
    }

    // Fetch the property (no is_test filter — supports test properties in dev)
    const { data: property } = await supabaseAdmin
      .from("properties")
      .select(
        "id, agent_id, address, quartier, price, caution_mois, loyer_avance_mois, interdictions, dos_and_donts, period",
      )
      .eq("id", propertyId)
      .single();

    if (!property) {
      return errorResponse("Property not found", 404, req);
    }

    let ownerId: string;
    let renterId: string;
    let isRenterFlow = false;
    let lockedTransactionId: string | null = null;
    let lockedTransactionMetadata: Record<string, unknown> | null = null;
    let leaseClaim: string | null = null;

    if (property.agent_id === user.id) {
      // --- Owner flow ---
      if (!bodyRenterId) {
        return errorResponse(
          "renterId is required when creating an agreement as owner",
          400,
          req,
        );
      }
      if (!(Number(monthlyRent) > 0)) {
        return errorResponse("monthlyRent is required", 400, req);
      }
      ownerId = user.id;
      renterId = bodyRenterId;
    } else {
      // --- Renter flow ---
      // Verify the caller has a completed property_lock transaction for this property.
      const { data: transaction } = await supabaseAdmin
        .from("transactions")
        .select("id, status, type, amount, deposit_id, metadata")
        .eq("property_id", propertyId)
        .eq("user_id", user.id)
        .eq("type", "property_lock")
        .eq("status", "completed")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!transaction) {
        return errorResponse(
          "No completed property_lock payment found for this property. Complete payment before creating an agreement.",
          403,
          req,
        );
      }

      ownerId = property.agent_id;
      // The payer is the tenant. Rent and months are what they paid for, never
      // what the request says: the months covered here become owner earnings.
      renterId = user.id;
      isRenterFlow = true;
      // Use the Supabase transactions.id (FK target), not the PawaPay deposit ID
      lockedTransactionId = transaction.id;
      lockedTransactionMetadata =
        (transaction.metadata as Record<string, unknown> | null) || null;
      const terms = paidLeaseTerms(lockedTransactionMetadata, property);
      monthlyRent = terms.monthlyRent;
      cautionMois = terms.cautionMois;
      loyerAvanceMois = terms.loyerAvanceMois;
      startDate = terms.startDate ?? startDate;
      endDate = terms.endDate ?? endDate;

      // One payment pays for one lease. Without this, a lease that was later
      // declined could be created again and credit the owner a second time.
      const { data: paidAgreement, error: paidAgreementError } =
        await supabaseAdmin
          .from("rental_agreements")
          .select("id")
          .eq("transaction_id", transaction.id)
          .limit(1)
          .maybeSingle();
      if (paidAgreementError) {
        return errorResponse("Unable to verify the agreement", 500, req);
      }
      if (paidAgreement) {
        // A request that died right after writing the lease left it without
        // its rent schedule, and the owner without the months already paid.
        if (
          property.period !== "day" &&
          typeof lockedTransactionMetadata?.dailyBookingRequestId !== "string"
        ) {
          await repairMoveInSchedules(paidAgreement.id, transaction.id);
        }
        return cors(
          NextResponse.json({
            success: true,
            agreement: { id: paidAgreement.id },
          }),
          req,
        );
      }
      // A daily stay exists only through its approved booking request, which
      // fixes the dates, the price and the owner's share. The booking writes
      // the lease, never this route and never dates from the request.
      if (
        property.period === "day" ||
        typeof lockedTransactionMetadata?.dailyBookingRequestId === "string"
      ) {
        const booking = await finalizeDailyBookingAfterPayment(transaction.id);
        const bookingAgreementId =
          booking.finalized && "agreementId" in booking
            ? booking.agreementId
            : null;
        if (bookingAgreementId) {
          return cors(
            NextResponse.json({
              success: true,
              agreement: { id: bookingAgreementId },
            }),
            req,
          );
        }
        console.error("Daily lease refused, booking not confirmed:", {
          transactionId: transaction.id,
          propertyId,
          reason: "reason" in booking ? booking.reason : null,
        });
        await captureServerEvent(clerkUserId, "lease_refused_after_payment", {
          transaction_id: transaction.id,
          property_id: propertyId,
          reason: "daily_booking_not_confirmed",
        }).catch(() => {});
        return errorResponse(
          "This booking could not be confirmed. Please contact support.",
          409,
          req,
        );
      }
      if (
        !paymentCoversLease(
          transaction.amount,
          lockedTransactionMetadata,
          terms,
          false,
        )
      ) {
        console.error("Lease refused, payment does not cover its terms:", {
          transactionId: transaction.id,
          propertyId,
        });
        await captureServerEvent(clerkUserId, "lease_refused_after_payment", {
          transaction_id: transaction.id,
          property_id: propertyId,
          reason: "payment_does_not_cover_terms",
        }).catch(() => {});
        return errorResponse(
          "This payment does not match the property anymore. Please contact support.",
          409,
          req,
        );
      }
    }

    // Daily rentals allow multiple concurrent agreements (different guests, different date
    // ranges). Conflict detection is handled via property_blocked_dates, not here.
    // For monthly rentals, only one active/draft agreement is permitted at a time.
    if (property.period !== "day") {
      const { data: existing } = await supabaseAdmin
        .from("rental_agreements")
        .select("id, status, renter_id")
        .eq("property_id", propertyId)
        .in("status", [
          "draft",
          "sent",
          "renter_signed",
          "owner_signed",
          "active",
        ])
        .maybeSingle();

      if (existing) {
        // Idempotent renter flow: same renter retrying after a successful payment
        // (e.g. network drop) — return the existing agreement rather than blocking.
        if (isRenterFlow && existing.renter_id === user.id) {
          return cors(
            NextResponse.json({
              success: true,
              agreement: { id: existing.id },
            }),
            req,
          );
        }
        return errorResponse(
          "An active agreement already exists for this property",
          409,
          req,
        );
      }
    }

    const now = new Date();
    const resolvedCautionMois = Math.min(
      12,
      Math.max(0, Number(cautionMois ?? property.caution_mois ?? 0)),
    );
    const resolvedLoyerAvanceMois =
      property.period === "day"
        ? 1
        : Math.min(
            12,
            Math.max(
              1,
              Number(loyerAvanceMois || property.loyer_avance_mois || 1),
            ),
          );
    const isDailyRenterFlow = isRenterFlow && property.period === "day";

    // Two requests for the same payment must not both write a lease. Taken
    // last, so every earlier answer leaves the payment free.
    if (isRenterFlow && lockedTransactionId) {
      leaseClaim = await claimLeaseForPayment(
        transactionLeaseClaims(supabaseAdmin),
        lockedTransactionId,
      );
      if (!leaseClaim) {
        const { data: winner } = await supabaseAdmin
          .from("rental_agreements")
          .select("id")
          .eq("transaction_id", lockedTransactionId)
          .limit(1)
          .maybeSingle();
        if (winner) {
          return cors(
            NextResponse.json({ success: true, agreement: { id: winner.id } }),
            req,
          );
        }
        return errorResponse(
          "The agreement is being prepared. Please try again in a moment.",
          409,
          req,
        );
      }
    }

    // Daily renter bookings are fully consented at payment time, so both sides are auto-signed.
    // Monthly flows still start as draft and proceed through the signature workflow.
    const { data: agreement, error: insertError } = await supabaseAdmin
      .from("rental_agreements")
      .insert({
        property_id: propertyId,
        owner_id: ownerId,
        renter_id: renterId,
        application_id: applicationId || null,
        transaction_id: lockedTransactionId,
        status: isDailyRenterFlow ? "active" : "draft",
        monthly_rent: monthlyRent,
        caution_mois: resolvedCautionMois,
        loyer_avance_mois: resolvedLoyerAvanceMois,
        dos_and_donts:
          dosAndDonts.length > 0 ? dosAndDonts : property.dos_and_donts || [],
        interdictions:
          interdictions.length > 0
            ? interdictions
            : property.interdictions || [],
        terms_text: termsText || null,
        start_date: startDate || null,
        end_date: endDate || null,
        property_frequence:
          property.period === "day" ? "journalier" : "mensuel",
        renter_signed_at: isDailyRenterFlow ? now.toISOString() : null,
        owner_signed_at: isDailyRenterFlow ? now.toISOString() : null,
      })
      .select("id")
      .single();

    if (insertError) {
      if (leaseClaim && lockedTransactionId) {
        await releaseLeaseClaim(
          transactionLeaseClaims(supabaseAdmin),
          lockedTransactionId,
          leaseClaim,
        );
      }
      // Two requests for the same payment: the other one created the lease.
      if (insertError.code === "23505" && lockedTransactionId) {
        const { data: winner } = await supabaseAdmin
          .from("rental_agreements")
          .select("id")
          .eq("transaction_id", lockedTransactionId)
          .limit(1)
          .maybeSingle();
        if (winner) {
          return cors(
            NextResponse.json({ success: true, agreement: { id: winner.id } }),
            req,
          );
        }
      }
      console.error("Error creating rental agreement:", insertError);
      return errorResponse("Failed to create agreement", 500, req);
    }

    // Renter flow: generate 12 monthly rent schedules immediately (only for mensuel — daily rentals have no schedule)
    if (isRenterFlow) {
      if (property.period !== "day") {
        await createMoveInSchedules({
          agreementId: agreement.id,
          propertyId,
          renterId,
          ownerId,
          monthlyRent: Number(monthlyRent),
          advanceMonths: resolvedLoyerAvanceMois,
          startDate: startDate || null,
          transactionId: lockedTransactionId,
          now,
        });
      }

      // Notify owner; daily stays are already auto-signed, monthly stays still need prep.
      try {
        await notifyUserWithTemplate(
          ownerId,
          "payments",
          isDailyRenterFlow
            ? "agreements.ownerStayConfirmed"
            : "agreements.ownerPropertySecured",
          {
            location:
              unescapeText(property.quartier || property.address) ||
              "votre bien",
          },
          {
            agreementId: agreement.id,
            propertyId,
            action: isDailyRenterFlow ? "view_agreement" : "review_agreement",
          },
        );
      } catch (e) {
        console.warn("Failed to send push notification to owner:", e);
      }
    } else {
      // Owner flow: notify renter that a draft agreement was created
      try {
        await notifyUserWithTemplate(
          renterId,
          "payments",
          "agreements.renterDraftCreated",
          {
            location:
              unescapeText(property.quartier || property.address) ||
              "votre bien",
          },
          { agreementId: agreement.id, propertyId },
        );
      } catch (e) {
        console.warn("Failed to send push notification to renter:", e);
      }
    }

    return cors(
      NextResponse.json({ success: true, agreement: { id: agreement.id } }),
      req,
    );
  } catch (error) {
    console.error("Error in POST /api/rental-agreements:", error);
    return errorResponse("Internal server error", 500, req);
  }
}
