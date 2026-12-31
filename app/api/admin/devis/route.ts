import { NextResponse } from "next/server";
import { readJson, requireViewerCan, respond } from "../team-tasks/_shared";
import { parseDevis } from "@/lib/devis/core";
import { createDevis, devisError } from "@/lib/devis/server";

export const dynamic = "force-dynamic";

// Devis (migration 124). Capability "quotes.manage" (Fondateur, Directeur).
// POST  a new quote, saved as a draft.
export async function POST(req: Request) {
  const viewer = await requireViewerCan("quotes.manage");
  if (viewer instanceof NextResponse) return viewer;
  const parsed = parseDevis(await readJson(req));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    return respond(await createDevis(viewer, parsed.value));
  } catch (error) {
    return devisError("POST", error);
  }
}
