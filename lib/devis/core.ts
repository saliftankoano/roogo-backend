// Devis (quotes, migration 124). Pure rules only, so the browser, the server
// and node:test share one source: the service menu, totals, the payment
// schedule, numbering and validation.
//
// The layout and the numbering follow the quote the team already used
// (« DEVIS ESTIMATIF N: 001-06-DG-KZD »). Two lists are kept apart on purpose:
// Roogo's fee, and official fees billed on top and collected in full before
// Roogo pays an office (Salif, 2026-12-31).

/** A fee line. `rate` is a price in words (« 7 % de chaque loyer »), never added to the total. */
export type FeeLine = { label: string; detail: string | null; quantity: number; unitPrice: number; rate: string | null };
/** An official fee. A null amount means « à confirmer ». */
export type OfficialLine = { label: string; amount: number | null };

export const STATUSES = ["brouillon", "envoye", "accepte", "refuse"] as const;
export type DevisStatus = (typeof STATUSES)[number];
export const STATUS_LABELS: Record<DevisStatus, string> = {
  brouillon: "Brouillon",
  envoye: "Envoyé",
  accepte: "Accepté",
  refuse: "Refusé",
};

/** Where each status may go. Only a draft is edited; a sent quote is copied. */
export const NEXT_STATUSES: Record<DevisStatus, DevisStatus[]> = {
  brouillon: ["envoye"],
  envoye: ["accepte", "refuse"],
  accepte: [],
  refuse: [],
};

export const VAT_PERCENT = 18;
export const DEFAULT_DEPOSIT = 50;
export const DEFAULT_VALIDITY_DAYS = 30;
export const DEFAULT_SIGNATORY = { name: "ZAGRE Ablassé", role: "Le Directeur Général" };

// ── Service menu ───────────────────────────────────────────────────────────
// Official amounts are left empty on purpose: the team fills in what the
// office asks for that file (Salif, 2026-12-31).
export type Service = {
  id: string;
  group: "Papiers" | "Location" | "Visites 3D et chantier";
  name: string;
  /** False: the price is a suggestion Salif has not approved. The form says so. */
  approved: boolean;
  /** Shown to the team in the form, never on the quote. */
  caution?: string;
  lines: FeeLine[];
  official: OfficialLine[];
};

const fee = (label: string, unitPrice: number, detail: string | null = null): FeeLine => ({ label, detail, quantity: 1, unitPrice, rate: null });
const rate = (label: string, words: string, detail: string | null = null): FeeLine => ({ label, detail, quantity: 1, unitPrice: 0, rate: words });

const BUILT_PLOT = "Seulement pour une parcelle déjà bâtie.";

export const SERVICES: Service[] = [
  {
    id: "mutation",
    group: "Papiers",
    name: "Mutation",
    approved: true,
    lines: [fee("Mutation : changement de nom sur les papiers du terrain", 250_000, "Constitution et suivi du dossier")],
    official: [
      { label: "Droits de mutation", amount: null },
      { label: "Extrait de plan", amount: null },
      { label: "Timbres", amount: null },
    ],
  },
  {
    id: "puh",
    group: "Papiers",
    name: "Permis urbain d’habiter",
    approved: false,
    caution: BUILT_PLOT,
    lines: [fee("Permis urbain d’habiter (PUH) : constitution et suivi du dossier", 250_000)],
    official: [
      { label: "Taxe de jouissance, selon la surface", amount: null },
      { label: "Évaluation et extrait de plan", amount: null },
      { label: "Timbres", amount: null },
    ],
  },
  {
    id: "titre-foncier",
    group: "Papiers",
    name: "Titre foncier",
    approved: false,
    caution: BUILT_PLOT,
    lines: [fee("Titre foncier : constitution et suivi du dossier", 250_000)],
    official: [
      { label: "Frais du titre foncier", amount: null },
      { label: "Bornage", amount: null },
    ],
  },
  {
    id: "permis-construire",
    group: "Papiers",
    name: "Permis de construire",
    approved: false,
    lines: [fee("Permis de construire : constitution et suivi du dossier", 100_000)],
    official: [
      { label: "Architecte et ingénieur, selon leurs devis", amount: null },
      { label: "Frais de dossier", amount: null },
    ],
  },
  {
    id: "bail",
    group: "Location",
    name: "Bail écrit et enregistrement",
    approved: false,
    lines: [fee("Bail écrit et enregistrement", 15_000)],
    official: [{ label: "Enregistrement : 3 % du total des loyers sur la durée du bail", amount: null }],
  },
  {
    id: "gestion",
    group: "Location",
    name: "Gestion locative",
    approved: true,
    lines: [rate("Gestion locative", "7 % de chaque loyer", "Suivi du locataire et des loyers")],
    official: [],
  },
  {
    id: "locataire",
    group: "Location",
    name: "Recherche de locataire",
    approved: true,
    caution: "Rien à facturer si le locataire est déjà en place.",
    lines: [rate("Recherche de locataire", "50 % d’un mois de loyer", "Une seule fois")],
    official: [],
  },
  {
    // « Le chemin » (the « trajet »): 15 000 FCFA, sold on top of the tour
    // (Salif, 2026-11-22 and 2026-11-24). It is filming, not a travel cost.
    id: "chemin-3d",
    group: "Visites 3D et chantier",
    name: "Option Le chemin",
    approved: true,
    lines: [fee("Option Le chemin", 15_000, "Du point de repère connu jusqu’à l’entrée")],
    official: [],
  },
  {
    id: "deplacement-3d",
    group: "Visites 3D et chantier",
    name: "Déplacement",
    approved: true,
    caution: "Hors de Ouagadougou seulement. Écrivez le montant convenu avec le client.",
    lines: [fee("Déplacement hors de Ouagadougou", 0)],
    official: [],
  },
  {
    id: "chantier",
    group: "Visites 3D et chantier",
    name: "Visite de chantier",
    approved: false,
    lines: [fee("Visite de chantier", 25_000)],
    official: [],
  },
];

/**
 * The fee lines of a 3D tour. The tier is passed in, so its one home stays
 * lib/ventes-3d/core.ts.
 */
export function visite3dLines(spaces: number, tier: { firstSpaces: number; firstPrice: number; nextPrice: number }): FeeLine[] {
  const first = Math.min(spaces, tier.firstSpaces);
  const next = spaces - first;
  const line = (label: string, quantity: number, unitPrice: number): FeeLine => ({ label, detail: null, quantity, unitPrice, rate: null });
  if (next <= 0) return [line("Visite virtuelle 3D, par espace", first, tier.firstPrice)];
  return [
    line(`Visite virtuelle 3D, espaces 1 à ${tier.firstSpaces}`, first, tier.firstPrice),
    line(`Visite virtuelle 3D, à partir du ${tier.firstSpaces + 1}e espace`, next, tier.nextPrice),
  ];
}

// ── Totals ─────────────────────────────────────────────────────────────────
export const lineAmount = (l: Pick<FeeLine, "quantity" | "unitPrice" | "rate">) => (l.rate ? 0 : l.quantity * l.unitPrice);

export type Totals = {
  fees: number;
  vat: number;
  feesWithVat: number;
  official: number;
  /** At least one official fee has no amount yet, so the total is not final. */
  officialPending: boolean;
  total: number;
  deposit: number;
  balance: number;
};

export function totalsOf(d: { lines: FeeLine[]; official: OfficialLine[]; vat: boolean; depositPercent: number }): Totals {
  const fees = d.lines.reduce((sum, l) => sum + lineAmount(l), 0);
  // VAT applies to Roogo's fee only, never to money passed on to an office.
  const vat = d.vat ? Math.round((fees * VAT_PERCENT) / 100) : 0;
  const feesWithVat = fees + vat;
  const official = d.official.reduce((sum, l) => sum + (l.amount ?? 0), 0);
  const deposit = Math.floor((feesWithVat * d.depositPercent) / 100);
  return {
    fees,
    vat,
    feesWithVat,
    official,
    officialPending: d.official.some((l) => l.amount === null),
    total: feesWithVat + official,
    deposit,
    balance: feesWithVat - deposit,
  };
}

export type ScheduleStep = { label: string; amount: number | null; pending: boolean };

/** When the client pays what. The official part is never split. */
export function scheduleOf(d: { official: OfficialLine[]; depositPercent: number }, t: Totals): ScheduleStep[] {
  const steps: ScheduleStep[] = [];
  if (t.deposit > 0) steps.push({ label: `Honoraires Roogo, ${d.depositPercent} % à la commande`, amount: t.deposit, pending: false });
  if (d.official.length) {
    steps.push({
      label: "Frais officiels, en totalité, avant tout paiement à l’administration ou à un tiers",
      amount: t.official > 0 ? t.official : null,
      pending: t.officialPending,
    });
  }
  if (t.balance > 0) steps.push({ label: `Honoraires Roogo, ${100 - d.depositPercent} % à la fin de la prestation`, amount: t.balance, pending: false });
  return steps;
}

// ── Numbering ──────────────────────────────────────────────────────────────
/** « 001-06-2026-DG-RGO »: order in the year, month, year. */
export function nextReference(existing: string[], issuedOn: string): string {
  const year = issuedOn.slice(0, 4);
  let max = 0;
  for (const ref of existing) {
    const m = /^(\d+)-\d{2}-(\d{4})-DG-RGO$/.exec(ref);
    if (m && m[2] === year) max = Math.max(max, Number(m[1]));
  }
  return `${String(max + 1).padStart(3, "0")}-${issuedOn.slice(5, 7)}-${year}-DG-RGO`;
}

export function isExpired(d: { status: DevisStatus; valid_until: string }, todayKey: string): boolean {
  return d.status === "envoye" && d.valid_until < todayKey;
}

// ── Validation ─────────────────────────────────────────────────────────────
export type DevisInput = {
  clientName: string;
  clientPhone: string | null;
  clientEmail: string | null;
  clientAddress: string | null;
  subject: string;
  issuedOn: string;
  validUntil: string;
  lines: FeeLine[];
  official: OfficialLine[];
  vat: boolean;
  depositPercent: number;
  notes: string | null;
  signatoryName: string;
  signatoryRole: string;
};

const MAX_AMOUNT = 1_000_000_000;
const MAX_LINES = 30;

function text(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  return v.trim().slice(0, max) || null;
}

/** A whole number of 0 or more; « 250 000 » is read, « 12,5 » and « abc » are not. */
export function wholeAmount(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v.replace(/\s/g, "")) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= MAX_AMOUNT ? n : null;
}

function realDay(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
}

const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && !v.trim());

export function parseDevis(body: unknown): { error: string } | { value: DevisInput } {
  const b = (body ?? {}) as Record<string, unknown>;
  const clientName = text(b.clientName, 160);
  if (!clientName) return { error: "Indiquez le nom du client." };
  const subject = text(b.subject, 200);
  if (!subject) return { error: "Indiquez l’objet du devis." };
  const clientEmail = text(b.clientEmail, 160);
  if (clientEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) return { error: "Adresse e-mail invalide." };
  const issuedOn = realDay(b.issuedOn);
  if (!issuedOn) return { error: "Date du devis invalide." };
  const validUntil = realDay(b.validUntil);
  if (!validUntil || validUntil < issuedOn) return { error: "La date de validité doit suivre la date du devis." };

  if (!Array.isArray(b.lines) || !b.lines.length) return { error: "Ajoutez au moins une prestation." };
  if (b.lines.length > MAX_LINES) return { error: `Pas plus de ${MAX_LINES} prestations.` };
  const lines: FeeLine[] = [];
  for (const [i, raw] of b.lines.entries()) {
    const l = (raw ?? {}) as Record<string, unknown>;
    const label = text(l.label, 200);
    if (!label) return { error: `Prestation ${i + 1} : indiquez ce qui est fait.` };
    const words = text(l.rate, 80);
    const quantity = words ? 1 : wholeAmount(l.quantity);
    if (!quantity || quantity > 1000) return { error: `Prestation ${i + 1} : quantité entre 1 et 1 000.` };
    const unitPrice = words ? 0 : wholeAmount(l.unitPrice);
    if (!words && !unitPrice) return { error: `Prestation ${i + 1} : indiquez le prix en FCFA.` };
    lines.push({ label, detail: text(l.detail, 300), quantity, unitPrice: unitPrice ?? 0, rate: words });
  }

  const rawOfficial = b.official ?? [];
  if (!Array.isArray(rawOfficial) || rawOfficial.length > MAX_LINES) return { error: `Pas plus de ${MAX_LINES} frais officiels.` };
  const official: OfficialLine[] = [];
  for (const [i, raw] of rawOfficial.entries()) {
    const l = (raw ?? {}) as Record<string, unknown>;
    const label = text(l.label, 200);
    if (!label) return { error: `Frais officiel ${i + 1} : indiquez de quoi il s’agit.` };
    const amount = isBlank(l.amount) ? null : wholeAmount(l.amount);
    if (!isBlank(l.amount) && !amount) return { error: `Frais officiel ${i + 1} : montant invalide. Laissez vide s’il reste à confirmer.` };
    official.push({ label, amount });
  }

  const depositPercent = wholeAmount(b.depositPercent);
  if (depositPercent === null || depositPercent > 100) return { error: "L’acompte doit être entre 0 et 100 %." };
  const signatoryName = text(b.signatoryName, 120);
  const signatoryRole = text(b.signatoryRole, 80);
  if (!signatoryName || !signatoryRole) return { error: "Indiquez qui signe le devis et sa fonction." };

  return {
    value: {
      clientName,
      clientPhone: text(b.clientPhone, 40),
      clientEmail,
      clientAddress: text(b.clientAddress, 200),
      subject,
      issuedOn,
      validUntil,
      lines,
      official,
      vat: b.vat === true,
      depositPercent,
      notes: text(b.notes, 1000),
      signatoryName,
      signatoryRole,
    },
  };
}
