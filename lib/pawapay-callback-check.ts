import { resolvePawaPayConfig } from "@/lib/pawapay-config";
import { parsePawaPayDepositStatus } from "@/lib/payment-failures";

const LOOKUP_TIMEOUT_MS = 8_000;

export type PawaPayCheck =
  | { outcome: "confirmed"; status: string; data: Record<string, unknown> }
  /** PawaPay has no such payment on our account. */
  | { outcome: "unknown" }
  /** No clear answer: PawaPay should send the callback again. */
  | { outcome: "unavailable"; reason: string };

/** The real state of a deposit or payout, read with our own API key. */
export async function confirmPawaPayCallback(
  kind: "deposit" | "payout",
  id: unknown,
): Promise<PawaPayCheck> {
  if (typeof id !== "string" || !/^[0-9a-f-]{8,64}$/i.test(id)) {
    return { outcome: "unknown" };
  }
  try {
    const config = resolvePawaPayConfig();
    const response = await fetch(`${config.url}/v2/${kind}s/${id}`, {
      headers: { Authorization: `Bearer ${config.token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    // Only a readable NOT_FOUND means "no such payment". A bare 404 can be a
    // gateway or address problem, so it asks for another delivery.
    if (!response.ok) {
      return { outcome: "unavailable", reason: `HTTP ${response.status}` };
    }
    // Deposits and payouts answer with the same { status, data } envelope.
    const result = parsePawaPayDepositStatus(await response.json());
    if (result.status === "NOT_FOUND") return { outcome: "unknown" };
    if (!result.status || !result.deposit) {
      return { outcome: "unavailable", reason: "unreadable answer" };
    }
    return {
      outcome: "confirmed",
      status: result.status,
      data: result.deposit,
    };
  } catch (error) {
    return {
      outcome: "unavailable",
      reason: error instanceof Error ? error.name : "unknown error",
    };
  }
}

const FINAL_STATUSES = new Set([
  "COMPLETED",
  "FAILED",
  "REJECTED",
  "CANCELLED",
  "REFUNDED",
]);

/**
 * A callback can arrive just before PawaPay's own lookup shows the final state.
 * Acknowledging it then would lose the result, so ask for another delivery.
 */
export function callbackIsAhead(claimed: unknown, confirmed: string): boolean {
  return (
    typeof claimed === "string" &&
    FINAL_STATUSES.has(claimed.trim().toUpperCase()) &&
    !FINAL_STATUSES.has(confirmed)
  );
}

const PAWAPAY_LIVE_IPS = [
  "18.192.208.15",
  "18.195.113.136",
  "3.72.212.107",
  "54.73.125.42",
  "54.155.38.214",
  "54.73.130.113",
];
const PAWAPAY_SANDBOX_IP = "3.64.89.224";

/**
 * Addresses only filter noise: the check above decides. The sandbox address
 * passes only where this deployment talks to the sandbox (previews).
 */
export function isPawaPayAddress(ip: string | null, apiUrl: string): boolean {
  if (!ip) return false;
  return (
    PAWAPAY_LIVE_IPS.includes(ip) ||
    (ip === PAWAPAY_SANDBOX_IP && /\.sandbox\./i.test(apiUrl))
  );
}
