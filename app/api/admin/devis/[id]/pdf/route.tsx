import React from "react";
import { NextResponse } from "next/server";
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import { requireViewerCan } from "../../../team-tasks/_shared";
import { DevisPdf } from "@/lib/devis/pdf";
import { devisError, getDevis } from "@/lib/devis/server";
import { UUID, pdfResponse } from "@/lib/ventes-3d/route-helpers";
import { sharePdf } from "@/lib/ventes-3d/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET               the quote PDF (?telecharger=1 to download).
// GET ?partage=1    stores it privately and returns a signed link (7 days) for WhatsApp.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireViewerCan("quotes.manage");
  if (viewer instanceof NextResponse) return viewer;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Devis introuvable." }, { status: 404 });
  try {
    const devis = await getDevis(id);
    if (!devis) return NextResponse.json({ error: "Devis introuvable." }, { status: 404 });
    const url = new URL(req.url);
    const share = url.searchParams.get("partage") === "1";
    if (share && devis.status === "brouillon") return NextResponse.json({ error: "Marquez d’abord le devis comme envoyé." }, { status: 409 });
    const element = (<DevisPdf devis={devis} />) as React.ReactElement<DocumentProps>;
    const bytes = new Uint8Array(await renderToBuffer(element));
    if (share) {
      const link = await sharePdf(`devis/${id}`, `devis-${devis.reference}`, bytes);
      if (!link) return NextResponse.json({ error: "Le lien de partage n’a pas pu être créé." }, { status: 500 });
      return NextResponse.json({ success: true, url: link });
    }
    return pdfResponse(bytes, `Devis ${devis.reference} - ${devis.client_name}.pdf`, url.searchParams.get("telecharger") !== "1");
  } catch (error) {
    return devisError("GET pdf", error);
  }
}
