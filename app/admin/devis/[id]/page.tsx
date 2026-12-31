import { notFound } from "next/navigation";
import { BackLink, LoadFailed, MoneyPage } from "@/components/admin/argent/shell";
import { DevisActions } from "@/components/admin/devis/DevisActions";
import { DevisNotInstalledNote, StatusChip } from "@/components/admin/devis/shared";
import { VAT_PERCENT, lineAmount, scheduleOf, totalsOf } from "@/lib/devis/core";
import { DevisNotInstalled, getDevis, type DevisRow } from "@/lib/devis/server";
import { dayKey } from "@/lib/team-tasks/core";
import { frenchDate, money } from "@/lib/ventes-3d/core";
import { UUID } from "@/lib/ventes-3d/route-helpers";

export const dynamic = "force-dynamic";
export const metadata = { title: "Devis" };

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <li className={`flex items-baseline justify-between gap-4 text-[15px] ${strong ? "font-extrabold" : "font-semibold text-[#4A4540]"}`}>
      <span>{label}</span>
      <span className="shrink-0 tabular-nums">{value}</span>
    </li>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 rounded-[22px] bg-white p-5">
      <h2 className="text-[13px] font-extrabold uppercase tracking-[0.06em] text-[#A8521D]">{title}</h2>
      <ul className="space-y-1.5">{children}</ul>
    </section>
  );
}

export default async function DevisDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  let d: DevisRow | null;
  try {
    d = await getDevis(id);
  } catch (error) {
    if (error instanceof DevisNotInstalled) return <MoneyPage><DevisNotInstalledNote /></MoneyPage>;
    console.error("[devis] detail page failed", { message: (error as Error)?.message });
    return <MoneyPage><LoadFailed what="Ce devis" /></MoneyPage>;
  }
  if (!d) notFound();
  const shape = { lines: d.lines, official: d.official, vat: d.vat, depositPercent: d.deposit_percent };
  const t = totalsOf(shape);
  const steps = scheduleOf(shape, t);
  return (
    <MoneyPage className="max-w-3xl">
      <BackLink href="/admin/devis">Devis</BackLink>
      <div className="space-y-6">
        <header>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[13px] font-extrabold tracking-[0.06em] text-[#6B625B]">{d.reference}</p>
            <StatusChip devis={d} todayKey={dayKey(new Date())} />
          </div>
          <h1 className="mt-1 text-[34px] font-black leading-none tracking-tight sm:text-[40px]">{d.client_name}</h1>
          <p className="mt-2 text-sm font-medium text-[#6B625B]">{d.subject}</p>
          <p className="mt-1 text-sm font-medium text-[#6B625B]">Du {frenchDate(d.issued_on)}, valable jusqu’au {frenchDate(d.valid_until)}</p>
          {t.total > 0 && <p className="mt-4 text-[40px] font-black leading-none tabular-nums">{money(t.total)}</p>}
          {t.officialPending && <p className="mt-1 text-sm font-bold text-[#6E4300]">Des frais officiels restent à confirmer.</p>}
        </header>
        <DevisActions id={d.id} reference={d.reference} status={d.status} phone={d.client_phone} />
        <Block title="Honoraires Roogo">
          {d.lines.map((l, i) => <Line key={i} label={l.quantity > 1 ? `${l.label} × ${l.quantity}` : l.label} value={l.rate ?? money(lineAmount(l))} />)}
          {d.vat && <Line label={`TVA ${VAT_PERCENT} %`} value={money(t.vat)} />}
          {t.fees > 0 && <Line label="Total des honoraires" value={money(t.feesWithVat)} strong />}
        </Block>
        {d.official.length > 0 && (
          <Block title="Frais officiels">
            {d.official.map((l, i) => <Line key={i} label={l.label} value={l.amount === null ? "À confirmer" : money(l.amount)} />)}
          </Block>
        )}
        {steps.length > 0 && (
          <Block title="Paiement">
            {steps.map((s) => <Line key={s.label} label={s.label} value={s.amount === null ? "À confirmer" : money(s.amount)} />)}
          </Block>
        )}
      </div>
    </MoneyPage>
  );
}
