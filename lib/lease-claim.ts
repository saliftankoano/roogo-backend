/**
 * One payment pays for one lease. Two requests that arrive together both see
 * "no lease yet", so the check alone is not enough: each must first take the
 * payment for itself, and only the one that succeeds may write the lease.
 *
 * The claim is a timestamp on the payment, written only if nobody else wrote
 * one in between. A claim whose request died is free again after two minutes,
 * and a request that fails cleanly hands it back at once.
 * The unique index of migration 122 is the database's own guarantee; this
 * covers the same case before and after that migration runs.
 */
export const LEASE_CLAIM_KEY = "leaseClaimedAt";
const LEASE_CLAIM_STALE_MS = 2 * 60 * 1000;

export type LeaseClaimStore = {
  read(transactionId: string): Promise<Record<string, unknown> | null>;
  /** Writes the metadata only if the stored claim still equals `previous`. */
  write(
    transactionId: string,
    metadata: Record<string, unknown>,
    previous: string | null,
  ): Promise<boolean>;
};

export async function claimLeaseForPayment(
  store: LeaseClaimStore,
  transactionId: string,
  now: Date = new Date(),
): Promise<string | null> {
  const metadata = (await store.read(transactionId)) ?? {};
  const previous =
    typeof metadata[LEASE_CLAIM_KEY] === "string"
      ? (metadata[LEASE_CLAIM_KEY] as string)
      : null;
  if (previous) {
    const age = now.getTime() - new Date(previous.split("#")[0]).getTime();
    // An unreadable claim is treated as dead, so it can never block for good.
    // So is one dated in the future beyond any clock difference.
    if (
      Number.isFinite(age) &&
      age <= LEASE_CLAIM_STALE_MS &&
      age >= -LEASE_CLAIM_STALE_MS
    ) {
      return null;
    }
  }
  // Unique per request, so only the holder can hand the claim back.
  const claim = `${now.toISOString()}#${crypto.randomUUID()}`;
  const won = await store.write(
    transactionId,
    { ...metadata, [LEASE_CLAIM_KEY]: claim },
    previous,
  );
  return won ? claim : null;
}

/**
 * Hands the payment back when the holder could not write the lease, so the
 * next attempt does not wait for the claim to go stale. Never throws.
 */
export async function releaseLeaseClaim(
  store: LeaseClaimStore,
  transactionId: string,
  claim: string,
): Promise<void> {
  try {
    const metadata = (await store.read(transactionId)) ?? {};
    if (metadata[LEASE_CLAIM_KEY] !== claim) return;
    const rest = { ...metadata };
    delete rest[LEASE_CLAIM_KEY];
    await store.write(transactionId, rest, claim);
  } catch (error) {
    console.error("Lease claim not released:", {
      transactionId,
      error: error instanceof Error ? error.name : "unknown",
    });
  }
}

type QueryResult = { data: unknown; error: unknown };
type Filter = PromiseLike<QueryResult> & {
  eq(column: string, value: unknown): Filter;
  is(column: string, value: null): Filter;
  select(columns: string): Filter;
  maybeSingle(): PromiseLike<QueryResult>;
};
type ClaimClient = {
  from(table: string): {
    select(columns: string): Filter;
    update(values: Record<string, unknown>): Filter;
  };
};

/** The claim kept on `transactions.metadata`, through the service client. */
export function transactionLeaseClaims(client: unknown): LeaseClaimStore {
  const db = client as ClaimClient;
  const claimColumn = `metadata->>${LEASE_CLAIM_KEY}`;
  return {
    async read(transactionId) {
      const { data, error } = await db
        .from("transactions")
        .select("metadata")
        .eq("id", transactionId)
        .maybeSingle();
      if (error) throw error;
      const metadata = (data as { metadata?: unknown } | null)?.metadata;
      return metadata && typeof metadata === "object" && !Array.isArray(metadata)
        ? (metadata as Record<string, unknown>)
        : null;
    },
    async write(transactionId, metadata, previous) {
      const update = db
        .from("transactions")
        .update({ metadata })
        .eq("id", transactionId);
      const guarded =
        previous === null
          ? update.is(claimColumn, null)
          : update.eq(claimColumn, previous);
      const { data, error } = await guarded.select("id");
      if (error) throw error;
      return Array.isArray(data) && data.length === 1;
    },
  };
}
