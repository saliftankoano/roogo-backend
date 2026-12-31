import { BackLink, LoadFailed, MoneyPage } from "@/components/admin/argent/shell";
import { DevisForm } from "@/components/admin/devis/DevisForm";
import { DevisNotInstalledNote, inputOf } from "@/components/admin/devis/shared";
import { DevisNotInstalled, getDevis, type DevisRow } from "@/lib/devis/server";
import { UUID } from "@/lib/ventes-3d/route-helpers";

export const dynamic = "force-dynamic";
export const metadata = { title: "Nouveau devis" };

export default async function NewDevisPage({ searchParams }: { searchParams: Promise<{ copie?: string | string[] }> }) {
  const { copie } = await searchParams;
  let source: DevisRow | null = null;
  if (typeof copie === "string" && UUID.test(copie)) {
    try {
      source = await getDevis(copie);
    } catch (error) {
      if (error instanceof DevisNotInstalled) return <MoneyPage><DevisNotInstalledNote /></MoneyPage>;
      console.error("[devis] copy failed", { message: (error as Error)?.message });
      return <MoneyPage><LoadFailed what="Le devis à copier" /></MoneyPage>;
    }
  }
  return (
    <MoneyPage className="max-w-3xl">
      <BackLink href="/admin/devis">Devis</BackLink>
      <DevisForm initial={source ? inputOf(source) : undefined} />
    </MoneyPage>
  );
}
