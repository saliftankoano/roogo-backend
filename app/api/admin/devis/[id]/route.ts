import { NextResponse } from "next/server";
import { readJson, requireViewerCan, respond } from "../../team-tasks/_shared";
import { STATUSES, parseDevis, type DevisStatus } from "@/lib/devis/core";
import { devisError, setDevisStatus, updateDevis } from "@/lib/devis/server";
import { UUID } from "@/lib/ventes-3d/route-helpers";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

// PUT    the whole quote, while it is still a draft.
// PATCH  { status }: sent, accepted or refused.
export async function PUT(req: Request, { params }: Ctx) {
  const viewer = await requireViewerCan("quotes.manage");
  if (viewer instanceof NextResponse) return viewer;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Devis introuvable." }, { status: 404 });
  const parsed = parseDevis(await readJson(req));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    return respond(await updateDevis(id, parsed.value));
  } catch (error) {
    return devisError("PUT", error);
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  const viewer = await requireViewerCan("quotes.manage");
  if (viewer instanceof NextResponse) return viewer;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Devis introuvable." }, { status: 404 });
  const status = (await readJson(req))?.status as DevisStatus;
  if (!STATUSES.includes(status)) return NextResponse.json({ error: "Statut inconnu." }, { status: 400 });
  try {
    return respond(await setDevisStatus(id, status));
  } catch (error) {
    return devisError("PATCH", error);
  }
}
