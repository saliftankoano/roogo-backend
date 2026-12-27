import type { SupabaseClient } from "@supabase/supabase-js";

/** Private bucket (migration 059), also used for signed leases staff import. */
const LEASE_BUCKET = "rental-agreement-imports";
const LINK_SECONDS = 10 * 60;

/**
 * Saves a generated lease and returns a link that works for ten minutes. A
 * lease names people and carries their signatures, so it never goes in a
 * public bucket and its link is never saved: each request makes a new one.
 */
export async function storeAgreementPdf(
  storage: SupabaseClient["storage"],
  agreementId: string,
  pdf: Buffer | NodeJS.ReadableStream,
): Promise<string> {
  const path = `generated/${agreementId}.pdf`;
  const bucket = storage.from(LEASE_BUCKET);
  const { error: uploadError } = await bucket.upload(path, pdf, {
    contentType: "application/pdf",
    cacheControl: "0",
    upsert: true,
  });
  if (uploadError) throw uploadError;
  const { data, error } = await bucket.createSignedUrl(path, LINK_SECONDS);
  if (error || !data?.signedUrl) {
    throw error ?? new Error("Lease link unavailable");
  }
  return data.signedUrl;
}
