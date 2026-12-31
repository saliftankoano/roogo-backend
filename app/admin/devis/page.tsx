import Link from "next/link";
import { LoadFailed, MoneyPage, primaryButton } from "@/components/admin/argent/shell";
import { DevisNotInstalledNote, StatusChip } from "@/components/admin/devis/shared";
import { totalsOf } from "@/lib/devis/core";
import { DevisNotInstalled, listDevis, type DevisRow } from "@/lib/devis/server";
import { dayKey } from "@/lib/team-tasks/core";
import { frenchDate, money } from "@/lib/ventes-3d/core";

export const dynamic = "force-dynamic";
export const metadata = { title: "Devis" };

export default async function DevisPage() {
  let rows: DevisRow[];
  try {
    rows = await listDevis();
  } catch (error) {
    if (error instanceof DevisNotInstalled) return <MoneyPage><DevisNotInstalledNote /></MoneyPage>;
    console.error("[devis] list page failed", { message: (error as Error)?.message });
    return <MoneyPage><LoadFailed what="La liste des devis" /></MoneyPage>;
  }
  const today = dayKey(new Date());
  return (
    <MoneyPage>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-[34px] font-black leading-none tracking-tight sm:text-[44px]">Devis</h1>
        <Link href="/admin/devis/nouveau" className={primaryButton}>Nouveau devis</Link>
      </header>
      {rows.length === 0 ? (
        <p className="py-16 text-center text-sm font-semibold text-[#6B625B]">Aucun devis pour le moment. Le premier prend une minute.</p>
      ) : (
        <ul className="mt-8 space-y-3">
          {rows.map((d) => {
            const t = totalsOf({ lines: d.lines, official: d.official, vat: d.vat, depositPercent: d.deposit_percent });
            return (
              <li key={d.id}>
                <Link href={`/admin/devis/${d.id}`} className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] bg-white px-5 py-4 transition-transform hover:-translate-y-0.5">
                  <div className="min-w-0">
                    <p className="text-[11px] font-extrabold tracking-[0.06em] text-[#6B625B]">{d.reference} · {frenchDate(d.issued_on)}</p>
                    <p className="truncate text-lg font-extrabold">{d.client_name}</p>
                    <p className="truncate text-sm font-medium text-[#6B625B]">{d.subject}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-extrabold tabular-nums">{t.total > 0 ? money(t.total) : "En pourcentage"}</span>
                    <StatusChip devis={d} todayKey={today} />
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </MoneyPage>
  );
}
