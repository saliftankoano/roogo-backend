/**
 * After PawaPay refuses a payout request: is it certain no money left?
 *
 * A timeout or a 5xx can hide a payout that went through, so those stay
 * uncertain unless PawaPay itself says it never heard of the payout. A 4xx is
 * a refusal, except 408 (timeout), 409 (duplicate) and 429 (ask again later).
 */
export function payoutDefinitelyNotSent(
  httpStatus: number,
  lookup: { status?: unknown } | null,
): boolean {
  if (lookup?.status === "NOT_FOUND") return true;
  if (httpStatus === 408 || httpStatus === 409 || httpStatus === 429) return false;
  return httpStatus >= 400 && httpStatus < 500;
}

const FINAL_PAYOUT_STATUSES = new Set(["COMPLETED", "FAILED", "REJECTED"]);

/**
 * For a payout or refund whose callback never came: the final status to record,
 * or null to leave it alone. Only PawaPay's own readable, final answer counts.
 * "Not found" and unreadable answers never release the money: a person decides.
 */
export function payoutReconcileStatus(
  check:
    | { outcome: "confirmed"; status: string; data: Record<string, unknown> }
    | { outcome: "unknown" }
    | { outcome: "unavailable"; reason: string },
): string | null {
  if (check.outcome !== "confirmed") return null;
  const status = check.status.trim().toUpperCase();
  return FINAL_PAYOUT_STATUSES.has(status) ? status : null;
}
