"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CopyIcon, DownloadSimpleIcon, FilePdfIcon, PencilSimpleIcon, WhatsappLogoIcon } from "@phosphor-icons/react";
import type { DevisStatus } from "@/lib/devis/core";
import { cn } from "@/lib/utils";
import { callApi } from "@/components/admin/team/ui";
import { primaryButton, secondaryButton } from "@/components/admin/argent/shell";
import { whatsappLink } from "@/components/admin/argent/whatsapp";

export function DevisActions({ id, reference, status, phone }: { id: string; reference: string; status: DevisStatus; phone: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A link to tap: opening WhatsApp by itself after a wait is blocked on phones.
  const [whatsapp, setWhatsapp] = useState<string | null>(null);
  const pdf = `/api/admin/devis/${id}/pdf`;

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const move = (next: DevisStatus) =>
    run(async () => {
      await callApi(`/api/admin/devis/${id}`, { method: "PATCH", body: JSON.stringify({ status: next }) });
      router.refresh();
    });
  const share = () =>
    run(async () => {
      const { url } = await callApi<{ url: string }>(`${pdf}?partage=1`);
      setWhatsapp(whatsappLink(phone, `Bonjour, voici votre devis Roogo n° ${reference} : ${url}`));
    });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {status === "brouillon" && <button type="button" disabled={busy} onClick={() => move("envoye")} className={primaryButton}>Finaliser pour l’envoi</button>}
        {status === "envoye" && (
          <>
            <button type="button" disabled={busy} onClick={() => move("accepte")} className={primaryButton}>Le client accepte</button>
            <button type="button" disabled={busy} onClick={() => move("refuse")} className={secondaryButton}>Le client refuse</button>
          </>
        )}
        <a href={pdf} target="_blank" rel="noopener" className={secondaryButton}><FilePdfIcon size={16} weight="bold" /> Voir le PDF</a>
        <a href={`${pdf}?telecharger=1`} className={secondaryButton}><DownloadSimpleIcon size={16} weight="bold" /> Télécharger</a>
        {status !== "brouillon" &&
          (whatsapp ? (
            <a href={whatsapp} target="_blank" rel="noopener" className={cn(primaryButton, "bg-[#1F7A45] hover:bg-[#176037]")}><WhatsappLogoIcon size={16} weight="bold" /> Ouvrir WhatsApp</a>
          ) : (
            <button type="button" disabled={busy} onClick={share} className={secondaryButton}><WhatsappLogoIcon size={16} weight="bold" /> Préparer pour WhatsApp</button>
          ))}
        {status === "brouillon" && <Link href={`/admin/devis/${id}/modifier`} className={secondaryButton}><PencilSimpleIcon size={16} weight="bold" /> Modifier</Link>}
        <Link href={`/admin/devis/nouveau?copie=${id}`} className={secondaryButton}><CopyIcon size={16} weight="bold" /> Copier</Link>
      </div>
      {status === "brouillon" && <p className="text-sm font-medium text-[#6B625B]">Une fois finalisé, le devis perd la mention « Brouillon » et ne se modifie plus.</p>}
      {whatsapp && <p className="text-sm font-medium text-[#6B625B]">Le lien du devis marche pendant 7 jours.</p>}
      {error && <p role="alert" className="rounded-2xl bg-[#FBE3DF] px-4 py-3 text-sm font-semibold text-[#8E2A1E]">{error}</p>}
    </div>
  );
}
