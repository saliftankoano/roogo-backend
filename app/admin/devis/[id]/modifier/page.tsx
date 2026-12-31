import { notFound, redirect } from "next/navigation";
import { BackLink, LoadFailed, MoneyPage } from "@/components/admin/argent/shell";
import { DevisForm } from "@/components/admin/devis/DevisForm";
import { inputOf } from "@/components/admin/devis/shared";
import { getDevis, type DevisRow } from "@/lib/devis/server";
import { UUID } from "@/lib/ventes-3d/route-helpers";

export const dynamic = "force-dynamic";
export const metadata = { title: "Modifier le devis" };

export default async function EditDevisPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  let devis: DevisRow | null;
  try {
    devis = await getDevis(id);
  } catch (error) {
    console.error("[devis] edit page failed", { message: (error as Error)?.message });
    return <MoneyPage><LoadFailed what="Ce devis" /></MoneyPage>;
  }
  if (!devis) notFound();
  if (devis.status !== "brouillon") redirect(`/admin/devis/${id}`);
  return (
    <MoneyPage className="max-w-3xl">
      <BackLink href={`/admin/devis/${id}`}>{devis.reference}</BackLink>
      <DevisForm id={id} initial={inputOf(devis)} />
    </MoneyPage>
  );
}
