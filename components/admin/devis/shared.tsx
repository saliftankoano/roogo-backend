import { STATUS_LABELS, isExpired, type DevisInput, type DevisStatus } from "@/lib/devis/core";
import type { DevisRow } from "@/lib/devis/server";
import { cn } from "@/lib/utils";

const TONE: Record<DevisStatus, string> = {
  brouillon: "bg-[#EEEBE7] text-[#4A4540]",
  envoye: "bg-[#E1EFF8] text-[#1F5F80]",
  accepte: "bg-[#E3F1E6] text-[#245C33]",
  refuse: "bg-[#FBE3DF] text-[#8E2A1E]",
};

export function StatusChip({ devis, todayKey }: { devis: Pick<DevisRow, "status" | "valid_until">; todayKey: string }) {
  const expired = isExpired(devis, todayKey);
  return (
    <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-xs font-extrabold", expired ? "bg-[#FCEFD4] text-[#6E4300]" : TONE[devis.status])}>
      {expired ? "Expiré" : STATUS_LABELS[devis.status]}
    </span>
  );
}

export function DevisNotInstalledNote() {
  return (
    <p role="alert" className="rounded-2xl bg-[#FCEFD4] px-4 py-3 text-sm font-semibold text-[#6E4300]">
      Les devis ne sont pas encore installés : la migration 124 est à lancer dans Supabase.
    </p>
  );
}

export const inputOf = (d: DevisRow): DevisInput => ({
  clientName: d.client_name,
  clientPhone: d.client_phone,
  clientEmail: d.client_email,
  clientAddress: d.client_address,
  subject: d.subject,
  issuedOn: d.issued_on,
  validUntil: d.valid_until,
  lines: d.lines,
  official: d.official,
  vat: d.vat,
  depositPercent: d.deposit_percent,
  notes: d.notes,
  signatoryName: d.signatory_name,
  signatoryRole: d.signatory_role,
});
