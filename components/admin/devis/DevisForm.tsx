"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { PlusIcon, TrashIcon } from "@phosphor-icons/react";
import {
  DEFAULT_DEPOSIT,
  DEFAULT_SIGNATORY,
  DEFAULT_VALIDITY_DAYS,
  SERVICES,
  VAT_PERCENT,
  scheduleOf,
  totalsOf,
  visite3dLines,
  wholeAmount,
  type DevisInput,
  type Service,
} from "@/lib/devis/core";
import { addDays, dayKey } from "@/lib/team-tasks/core";
import { TIER_FIRST_PRICE, TIER_FIRST_SPACES, TIER_NEXT_PRICE, money } from "@/lib/ventes-3d/core";
import { cn } from "@/lib/utils";
import { callApi } from "@/components/admin/team/ui";
import { Field, inputClass, primaryButton } from "@/components/admin/argent/shell";

// Numbers stay strings while they are typed. The server reads them again.
type LineDraft = { key: number; label: string; detail: string; quantity: string; unitPrice: string; rate: string; byRate: boolean };
type OfficialDraft = { key: number; label: string; amount: string };

let nextKey = 1;
const toLine = (l: DevisInput["lines"][number]): LineDraft => ({
  key: nextKey++, label: l.label, detail: l.detail ?? "", quantity: String(l.quantity), unitPrice: l.unitPrice ? String(l.unitPrice) : "", rate: l.rate ?? "", byRate: !!l.rate,
});
const toOfficial = (l: DevisInput["official"][number]): OfficialDraft => ({ key: nextKey++, label: l.label, amount: l.amount === null ? "" : String(l.amount) });
const emptyLine = () => toLine({ label: "", detail: null, quantity: 1, unitPrice: 0, rate: null });

const heading = "text-[13px] font-extrabold uppercase tracking-[0.06em] text-[#C96A2E]";
const removeButton = "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#8A7F75] hover:bg-[#EEE6DC]";
const addButton = "inline-flex h-10 items-center gap-1.5 text-sm font-extrabold text-[#A8521D]";
const TIER = { firstSpaces: TIER_FIRST_SPACES, firstPrice: TIER_FIRST_PRICE, nextPrice: TIER_NEXT_PRICE };
const GROUPS = [...new Set(SERVICES.map((s) => s.group))];

/** `id` set: edits that draft. `initial` alone: a copy of another quote. */
export function DevisForm({ id, initial }: { id?: string; initial?: DevisInput }) {
  const router = useRouter();
  const today = dayKey(new Date());
  const [f, setF] = useState({
    clientName: initial?.clientName ?? "",
    clientPhone: initial?.clientPhone ?? "",
    clientEmail: initial?.clientEmail ?? "",
    clientAddress: initial?.clientAddress ?? "",
    subject: initial?.subject ?? "",
    issuedOn: id && initial ? initial.issuedOn : today,
    validUntil: id && initial ? initial.validUntil : addDays(today, DEFAULT_VALIDITY_DAYS),
    depositPercent: String(initial?.depositPercent ?? DEFAULT_DEPOSIT),
    notes: initial?.notes ?? "",
    signatoryName: initial?.signatoryName ?? DEFAULT_SIGNATORY.name,
    signatoryRole: initial?.signatoryRole ?? DEFAULT_SIGNATORY.role,
  });
  const [vat, setVat] = useState(initial?.vat ?? false);
  const [lines, setLines] = useState<LineDraft[]>(() => (initial?.lines ?? []).map(toLine));
  const [official, setOfficial] = useState<OfficialDraft[]>(() => (initial?.official ?? []).map(toOfficial));
  const [picked, setPicked] = useState<Service[]>([]);
  const [spaces, setSpaces] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const setLine = (key: number, patch: Partial<LineDraft>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const setFee = (key: number, patch: Partial<OfficialDraft>) => setOfficial((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  function addService(service: Service) {
    setLines((all) => [...all, ...service.lines.map(toLine)]);
    setOfficial((all) => [...all, ...service.official.map(toOfficial)]);
    setPicked((all) => (all.includes(service) ? all : [...all, service]));
    setF((s) => (s.subject.trim() ? s : { ...s, subject: service.lines[0].label.split(",")[0] }));
  }

  const spaceCount = wholeAmount(spaces) ?? 0;
  const spacesValid = spaceCount >= 1 && spaceCount <= 200;
  function addVisite3d() {
    setLines((all) => [...all, ...visite3dLines(spaceCount, TIER).map(toLine)]);
    setF((s) => (s.subject.trim() ? s : { ...s, subject: "Visite virtuelle 3D" }));
    setSpaces("");
  }

  const { totals, steps } = useMemo(() => {
    const shape = {
      lines: lines.map((l) => ({ label: l.label, detail: null, quantity: wholeAmount(l.quantity) ?? 0, unitPrice: wholeAmount(l.unitPrice) ?? 0, rate: l.byRate ? l.rate || "à préciser" : null })),
      official: official.map((l) => ({ label: l.label, amount: wholeAmount(l.amount) })),
      vat,
      depositPercent: Math.min(100, wholeAmount(f.depositPercent) ?? 0),
    };
    const t = totalsOf(shape);
    return { totals: t, steps: scheduleOf(shape, t) };
  }, [lines, official, vat, f.depositPercent]);

  const notes = picked.filter((s) => !s.approved || s.caution);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const missingRate = lines.findIndex((l) => l.byRate && !l.rate.trim());
    if (missingRate >= 0) return setError(`Prestation ${missingRate + 1} : écrivez le prix en pourcentage.`);
    setBusy(true);
    setError(null);
    try {
      const body = JSON.stringify({ ...f, vat, lines: lines.map((l) => ({ ...l, rate: l.byRate ? l.rate : null })), official });
      const res = await callApi<{ id: string }>(id ? `/api/admin/devis/${id}` : "/api/admin/devis", { method: id ? "PUT" : "POST", body });
      router.push(`/admin/devis/${res.id}`);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-10">
      <header>
        <h1 className="text-[34px] font-black leading-none tracking-tight sm:text-[40px]">{id ? "Modifier le devis" : "Nouveau devis"}</h1>
        <p className="mt-2 text-sm font-medium text-[#6B625B]">Choisissez les prestations, vérifiez les prix, puis enregistrez. Le PDF se fait tout seul.</p>
      </header>

      <section className="space-y-4">
        <h2 className={heading}>Le client</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nom"><input required maxLength={160} value={f.clientName} onChange={set("clientName")} className={inputClass} /></Field>
          <Field label="Téléphone" hint="Pour l’envoi par WhatsApp"><input maxLength={40} value={f.clientPhone} onChange={set("clientPhone")} className={inputClass} inputMode="tel" placeholder="+226 …" /></Field>
          <Field label="E-mail"><input maxLength={160} value={f.clientEmail} onChange={set("clientEmail")} className={inputClass} type="email" /></Field>
          <Field label="Adresse"><input maxLength={200} value={f.clientAddress} onChange={set("clientAddress")} className={inputClass} /></Field>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className={heading}>Les prestations</h2>
        <div className="space-y-3">
          {GROUPS.map((group) => (
            <div key={group}>
              <p className="mb-1.5 text-xs font-bold text-[#6B625B]">{group}</p>
              {group === "Visites 3D et chantier" && (
                <div className="mb-2 flex items-end gap-2">
                  <Field label="Espaces à filmer en 3D" className="w-44">
                    <input
                      value={spaces}
                      onChange={(e) => setSpaces(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        if (spacesValid) addVisite3d();
                      }}
                      className={inputClass}
                      inputMode="numeric"
                      placeholder="Ex. 6"
                    />
                  </Field>
                  <button type="button" disabled={!spacesValid} onClick={addVisite3d} className="inline-flex h-11 items-center gap-1.5 rounded-full bg-[#EEE6DC] px-4 text-sm font-extrabold hover:bg-[#E4DBD0] disabled:opacity-50">
                    <PlusIcon size={14} weight="bold" /> Visite 3D
                  </button>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {SERVICES.filter((s) => s.group === group).map((s) => (
                  <button key={s.id} type="button" onClick={() => addService(s)} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#EEE6DC] px-4 text-sm font-extrabold hover:bg-[#E4DBD0]">
                    <PlusIcon size={14} weight="bold" /> {s.name}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        {notes.length > 0 && (
          <ul className="space-y-1 rounded-2xl bg-[#FCEFD4] px-4 py-3 text-sm font-semibold text-[#6E4300]">
            {notes.map((s) => (
              <li key={s.id}>
                {s.name} : {!s.approved && "prix proposé, à valider par le Fondateur. "}
                {s.caution}
              </li>
            ))}
          </ul>
        )}

        <Field label="Objet du devis"><input required maxLength={200} value={f.subject} onChange={set("subject")} className={inputClass} /></Field>

        <ol className="space-y-3">
          {lines.map((l, i) => (
            <li key={l.key} className="space-y-3 rounded-[22px] bg-white p-4">
              <div className="flex items-end gap-2">
                <Field label={`Prestation ${i + 1}`} className="flex-1"><input required maxLength={200} value={l.label} onChange={(e) => setLine(l.key, { label: e.target.value })} className={inputClass} /></Field>
                <button type="button" aria-label={`Retirer la prestation ${i + 1}`} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))} className={removeButton}><TrashIcon size={18} /></button>
              </div>
              <Field label="Précision (facultatif)"><input maxLength={300} value={l.detail} onChange={(e) => setLine(l.key, { detail: e.target.value })} className={inputClass} /></Field>
              {l.byRate ? (
                <Field label="Prix en pourcentage" hint="Écrit sur le devis, pas ajouté au total"><input maxLength={80} value={l.rate} onChange={(e) => setLine(l.key, { rate: e.target.value })} className={inputClass} placeholder="7 % de chaque loyer" /></Field>
              ) : (
                <div className="grid grid-cols-[90px_1fr] gap-3">
                  <Field label="Quantité"><input value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value })} className={inputClass} inputMode="numeric" /></Field>
                  <Field label="Prix unitaire (FCFA)"><input value={l.unitPrice} onChange={(e) => setLine(l.key, { unitPrice: e.target.value })} className={inputClass} inputMode="numeric" /></Field>
                </div>
              )}
              <label className="flex min-h-9 items-center gap-2 text-sm font-semibold">
                <input type="checkbox" checked={l.byRate} onChange={(e) => setLine(l.key, { byRate: e.target.checked })} className="h-5 w-5 accent-[#C96A2E]" /> Prix en pourcentage
              </label>
            </li>
          ))}
        </ol>
        <button type="button" onClick={() => setLines((all) => [...all, emptyLine()])} className={addButton}><PlusIcon size={16} weight="bold" /> Autre prestation</button>
      </section>

      <section className="space-y-4">
        <div>
          <h2 className={heading}>Les frais officiels</h2>
          <p className="mt-1 text-sm font-medium text-[#6B625B]">En plus des honoraires. Le client les paie en totalité avant que Roogo ne paie l’administration. Laissez le montant vide s’il reste à confirmer.</p>
        </div>
        {official.map((l, i) => (
          <div key={l.key} className="flex items-end gap-2">
            <Field label={`Frais ${i + 1}`} className="min-w-0 flex-[2]"><input required maxLength={200} value={l.label} onChange={(e) => setFee(l.key, { label: e.target.value })} className={inputClass} /></Field>
            <Field label="Montant (FCFA)" className="min-w-0 flex-1"><input value={l.amount} onChange={(e) => setFee(l.key, { amount: e.target.value })} className={inputClass} inputMode="numeric" placeholder="À confirmer" /></Field>
            <button type="button" aria-label={`Retirer les frais ${i + 1}`} onClick={() => setOfficial((all) => all.filter((x) => x.key !== l.key))} className={removeButton}><TrashIcon size={18} /></button>
          </div>
        ))}
        <button type="button" onClick={() => setOfficial((all) => [...all, toOfficial({ label: "", amount: null })])} className={addButton}><PlusIcon size={16} weight="bold" /> Ajouter des frais officiels</button>
      </section>

      <section className="space-y-4">
        <h2 className={heading}>Paiement et signature</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Acompte (%)" hint="Sur les honoraires seulement"><input value={f.depositPercent} onChange={set("depositPercent")} className={inputClass} inputMode="numeric" /></Field>
          <Field label="Date du devis"><input required type="date" value={f.issuedOn} onChange={set("issuedOn")} className={inputClass} /></Field>
          <Field label="Valable jusqu’au"><input required type="date" value={f.validUntil} onChange={set("validUntil")} className={inputClass} /></Field>
          <Field label="Signataire"><input required maxLength={120} value={f.signatoryName} onChange={set("signatoryName")} className={inputClass} /></Field>
          <Field label="Fonction"><input required maxLength={80} value={f.signatoryRole} onChange={set("signatoryRole")} className={inputClass} /></Field>
        </div>
        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
          <input type="checkbox" checked={vat} onChange={(e) => setVat(e.target.checked)} className="h-5 w-5 accent-[#C96A2E]" /> Ajouter la TVA de {VAT_PERCENT} % sur les honoraires
        </label>
        <Field label="À noter (facultatif)" hint="Écrit sur le devis : délai, pièces à fournir, conditions"><textarea maxLength={1000} rows={3} value={f.notes} onChange={set("notes")} className={cn(inputClass, "h-auto py-2")} /></Field>
      </section>

      <section aria-label="Résumé" className="space-y-3 rounded-[22px] bg-white p-5">
        <p className="text-xs font-extrabold uppercase tracking-[0.06em] text-[#6B625B]">{totals.officialPending ? "Total, hors frais à confirmer" : "Total à payer"}</p>
        <p className="text-[40px] font-black leading-none tabular-nums">{money(totals.total)}</p>
        <ol className="space-y-1.5 text-[15px]">
          {steps.map((s) => (
            <li key={s.label} className="flex items-baseline justify-between gap-3">
              <span className="font-semibold text-[#4A4540]">{s.label}</span>
              <span className="shrink-0 font-extrabold tabular-nums">{s.amount === null ? "À confirmer" : money(s.amount)}</span>
            </li>
          ))}
        </ol>
      </section>

      {error && <p role="alert" className="rounded-2xl bg-[#FBE3DF] px-4 py-3 text-sm font-semibold text-[#8E2A1E]">{error}</p>}
      <div className="sticky bottom-4 flex justify-end">
        <button type="submit" disabled={busy || !lines.length} className={cn(primaryButton, "h-12 px-7 shadow-lg")}>{busy ? "Enregistrement…" : "Enregistrer le devis"}</button>
      </div>
    </form>
  );
}
