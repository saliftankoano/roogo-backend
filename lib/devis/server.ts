// Devis on the server (migration 124). Callers check the level first. Service
// role only, as for every staff table.

import { NextResponse } from "next/server";
import { serverError } from "@/app/api/admin/team-tasks/_shared";
import { supabaseAdmin } from "@/lib/supabase-admin";
import type { ServiceResult, Viewer } from "@/lib/team-tasks/server";
import { isMissingTable } from "@/lib/ventes-3d/server";
import { NEXT_STATUSES, STATUS_LABELS, nextReference, type DevisInput, type DevisStatus, type FeeLine, type OfficialLine } from "./core";

export type DevisRow = {
  id: string;
  reference: string;
  client_name: string;
  client_phone: string | null;
  client_email: string | null;
  client_address: string | null;
  subject: string;
  issued_on: string;
  valid_until: string;
  lines: FeeLine[];
  official: OfficialLine[];
  vat: boolean;
  deposit_percent: number;
  notes: string | null;
  signatory_name: string;
  signatory_role: string;
  status: DevisStatus;
  created_at: string;
};

export class DevisNotInstalled extends Error {
  constructor() {
    super("Les devis ne sont pas encore installés (migration 124 à lancer).");
  }
}

type DbError = { code?: string; message?: string } | null;
const fail = (status: number, error: string) => ({ ok: false as const, status, error });

function check<T>(res: { data: T | null; error: DbError }): T {
  if (res.error) {
    if (isMissingTable(res.error)) throw new DevisNotInstalled();
    throw res.error;
  }
  return res.data as T;
}

export function devisError(context: string, error: unknown) {
  if (error instanceof DevisNotInstalled) return NextResponse.json({ error: error.message }, { status: 503 });
  return serverError(`devis ${context}`, error);
}

const columnsOf = (d: DevisInput) => ({
  client_name: d.clientName,
  client_phone: d.clientPhone,
  client_email: d.clientEmail,
  client_address: d.clientAddress,
  subject: d.subject,
  issued_on: d.issuedOn,
  valid_until: d.validUntil,
  lines: d.lines,
  official: d.official,
  vat: d.vat,
  deposit_percent: d.depositPercent,
  notes: d.notes,
  signatory_name: d.signatoryName,
  signatory_role: d.signatoryRole,
});

export async function listDevis(): Promise<DevisRow[]> {
  return check(await supabaseAdmin.from("devis").select("*").order("created_at", { ascending: false }).limit(500)) as DevisRow[];
}

export async function getDevis(id: string): Promise<DevisRow | null> {
  return check(await supabaseAdmin.from("devis").select("*").eq("id", id).maybeSingle()) as DevisRow | null;
}

export async function createDevis(viewer: Viewer, input: DevisInput): Promise<ServiceResult<{ id: string; reference: string }>> {
  // Two people saving at once can pick the same number: the unique reference
  // refuses the second, which then takes the next one.
  for (let attempt = 0; attempt < 4; attempt++) {
    const refs = check(
      await supabaseAdmin.from("devis").select("reference").like("reference", `%-${input.issuedOn.slice(0, 4)}-DG-RGO`).order("created_at", { ascending: false }).limit(1000),
    ) as { reference: string }[];
    const res = await supabaseAdmin
      .from("devis")
      .insert({ ...columnsOf(input), reference: nextReference(refs.map((r) => r.reference), input.issuedOn), created_by: viewer.id })
      .select("id, reference")
      .single();
    if (res.error?.code === "23505") continue;
    return { ok: true, value: check(res) as { id: string; reference: string } };
  }
  return fail(409, "Le numéro du devis est déjà pris. Réessayez.");
}

export async function updateDevis(id: string, input: DevisInput): Promise<ServiceResult<{ id: string }>> {
  // The filter on the status keeps a quote the client has received unchanged.
  const rows = check(
    await supabaseAdmin.from("devis").update({ ...columnsOf(input), updated_at: new Date().toISOString() }).eq("id", id).eq("status", "brouillon").select("id"),
  ) as { id: string }[];
  if (rows.length) return { ok: true, value: { id } };
  return (await getDevis(id)) ? fail(409, "Ce devis est déjà envoyé. Copiez-le pour le changer.") : fail(404, "Devis introuvable.");
}

export async function setDevisStatus(id: string, status: DevisStatus): Promise<ServiceResult<{ status: DevisStatus }>> {
  const from = (Object.keys(NEXT_STATUSES) as DevisStatus[]).filter((s) => NEXT_STATUSES[s].includes(status));
  const rows = check(
    await supabaseAdmin.from("devis").update({ status, updated_at: new Date().toISOString() }).eq("id", id).in("status", from).select("id"),
  ) as { id: string }[];
  if (rows.length) return { ok: true, value: { status } };
  const current = await getDevis(id);
  return current ? fail(409, `Ce devis est déjà « ${STATUS_LABELS[current.status]} ».`) : fail(404, "Devis introuvable.");
}
