// The quote PDF. The order of the blocks follows the quote the team already
// used (« entete kazedra.docx »): boxed number, « Doit », numbered table,
// totals, the amount in words, then the signature. The letterhead and the
// legal footer are Roogo's (« roogo_complet.docx »).

import fs from "fs";
import path from "path";
import React from "react";
import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { frenchDate } from "@/lib/ventes-3d/core";
import { amountInWords, money } from "@/lib/ventes-3d/pdf";
import { VAT_PERCENT, lineAmount, scheduleOf, totalsOf } from "./core";
import type { DevisRow } from "./server";

const BRAND = "#A8521D";
const INK = "#1F1A16";
const MUTED = "#6B625B";
const LINE = "#CFC3B5";
const SOFT = "#F7F1EA";

const s = StyleSheet.create({
  page: { paddingTop: 34, paddingBottom: 92, paddingHorizontal: 44, fontFamily: "Helvetica", fontSize: 9.5, color: INK, lineHeight: 1.4 },
  head: { flexDirection: "row", alignItems: "center", marginBottom: 10 },
  logo: { width: 74, height: 74, marginRight: 12 },
  brand: { fontFamily: "Helvetica-Bold", fontSize: 13, color: BRAND, lineHeight: 1.3 },
  box: { borderWidth: 1.5, borderColor: INK, paddingVertical: 6, marginBottom: 10, textAlign: "center", fontFamily: "Helvetica-Bold", fontSize: 12, lineHeight: 1.2 },
  bold: { fontFamily: "Helvetica-Bold" },
  muted: { color: MUTED },
  h: { fontFamily: "Helvetica-Bold", fontSize: 10, color: BRAND, marginTop: 12, marginBottom: 4 },
  table: { borderTopWidth: 1, borderLeftWidth: 1, borderColor: LINE },
  tr: { flexDirection: "row" },
  c: { borderRightWidth: 1, borderBottomWidth: 1, borderColor: LINE, paddingHorizontal: 5, paddingVertical: 3.5 },
  th: { backgroundColor: SOFT, fontFamily: "Helvetica-Bold" },
  ref: { width: 30, textAlign: "center" },
  wide: { flex: 1 },
  qty: { width: 34, textAlign: "center" },
  num: { width: 92, textAlign: "right" },
  foot: { position: "absolute", bottom: 24, left: 44, right: 44, borderTopWidth: 1, borderTopColor: LINE, paddingTop: 6, fontSize: 7.5, color: MUTED, lineHeight: 1.45 },
});

let logo: string | null = null;
function roogoLogo(): string {
  logo ??= `data:image/png;base64,${fs.readFileSync(path.join(process.cwd(), "public", "logo.png")).toString("base64")}`;
  return logo;
}

/** « Quatre millions de francs CFA », « Cent mille francs CFA ». */
export function sumInWords(n: number): string {
  return `${amountInWords(n)} ${n >= 1_000_000 && n % 1_000_000 === 0 ? "de " : ""}francs CFA`;
}

function TotalRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const weight = strong ? [s.bold, { backgroundColor: SOFT }] : [];
  return (
    <View style={s.tr} wrap={false}>
      <Text style={[s.c, s.wide, { textAlign: "right" }, ...weight]}>{label}</Text>
      <Text style={[s.c, s.num, ...weight]}>{value}</Text>
    </View>
  );
}

export function DevisPdf({ devis: d }: { devis: DevisRow }) {
  const shape = { lines: d.lines, official: d.official, vat: d.vat, depositPercent: d.deposit_percent };
  const t = totalsOf(shape);
  const steps = scheduleOf(shape, t);
  const hasRate = d.lines.some((l) => l.rate);
  const contact = [d.client_address, d.client_phone, d.client_email].filter(Boolean).join(" · ");
  return (
    <Document title={`Devis ${d.reference} - ${d.client_name}`} author="Roogo, Kazedra Technologies SARL">
      <Page size="A4" style={s.page}>
        <View style={s.head}>
          <Image src={roogoLogo()} style={s.logo} />
          <View>
            <Text style={s.brand}>PLATEFORME IMMOBILIÈRE EN LIGNE</Text>
            <Text>bonjour@roogobf.com | roogobf.com</Text>
            <Text>Tél. : (+226) 67 00 61 16 / 53 11 11 19</Text>
            <Text style={s.muted}>Ouagadougou, Burkina Faso</Text>
          </View>
        </View>

        <Text style={s.box}>{`DEVIS ESTIMATIF N° : ${d.reference}`}</Text>
        {d.status === "brouillon" && <Text style={[s.bold, { color: "#8E2A1E", textAlign: "center", marginBottom: 8 }]}>BROUILLON, À NE PAS ENVOYER</Text>}

        <Text style={{ textAlign: "right", marginBottom: 4 }}>{`Ouagadougou, le ${frenchDate(d.issued_on)}`}</Text>
        <Text style={{ fontSize: 11 }}>
          <Text style={s.bold}>{`Doit : ${d.client_name}`}</Text>
        </Text>
        {contact ? <Text style={s.muted}>{contact}</Text> : null}
        <Text style={{ marginTop: 4, marginBottom: 2 }}>
          <Text style={s.bold}>Objet : </Text>
          {d.subject}
        </Text>

        <Text style={s.h}>{d.official.length ? "A. HONORAIRES ROOGO" : "HONORAIRES ROOGO"}</Text>
        <View style={s.table}>
          <View style={s.tr} wrap={false}>
            <Text style={[s.c, s.th, s.ref]}>Réf</Text>
            <Text style={[s.c, s.th, s.wide]}>Prestation</Text>
            <Text style={[s.c, s.th, s.qty]}>Qté</Text>
            <Text style={[s.c, s.th, s.num]}>Prix unitaire</Text>
            <Text style={[s.c, s.th, s.num]}>Montant</Text>
          </View>
          {d.lines.map((l, i) => (
            <View key={i} style={s.tr} wrap={false}>
              <Text style={[s.c, s.ref]}>{i + 1}</Text>
              <View style={[s.c, s.wide]}>
                <Text>{l.label}</Text>
                {l.detail ? <Text style={s.muted}>{l.detail}</Text> : null}
              </View>
              {l.rate ? (
                <Text style={[s.c, { width: 34 + 92 + 92, textAlign: "right" }]}>{l.rate}</Text>
              ) : (
                <>
                  <Text style={[s.c, s.qty]}>{l.quantity}</Text>
                  <Text style={[s.c, s.num]}>{money(l.unitPrice)}</Text>
                  <Text style={[s.c, s.num]}>{money(lineAmount(l))}</Text>
                </>
              )}
            </View>
          ))}
          {t.fees > 0 && d.vat && (
            <>
              <TotalRow label="Honoraires HT" value={money(t.fees)} />
              <TotalRow label={`TVA ${VAT_PERCENT} %`} value={money(t.vat)} />
            </>
          )}
          {t.fees > 0 && <TotalRow label={d.vat ? "Total des honoraires TTC" : "Total des honoraires"} value={money(t.feesWithVat)} strong />}
        </View>
        {hasRate && (
          <Text style={[s.muted, { marginTop: 3 }]}>
            Les prix en pourcentage se calculent sur le loyer. Ils ne sont pas compris dans le total.
          </Text>
        )}

        {d.official.length > 0 && (
          <>
            <Text style={s.h} minPresenceAhead={60}>B. FRAIS OFFICIELS, EN PLUS DES HONORAIRES</Text>
            <View style={s.table}>
              {d.official.map((l, i) => (
                <View key={i} style={s.tr} wrap={false}>
                  <Text style={[s.c, s.ref]}>{i + 1}</Text>
                  <Text style={[s.c, s.wide]}>{l.label}</Text>
                  <Text style={[s.c, s.num]}>{l.amount === null ? "À confirmer" : money(l.amount)}</Text>
                </View>
              ))}
              {t.official > 0 && <TotalRow label={t.officialPending ? "Total des frais officiels déjà connus" : "Total des frais officiels"} value={money(t.official)} strong />}
            </View>
            <Text style={[s.muted, { marginTop: 3 }]}>
              Montants estimatifs, fixés par l’administration ou par des tiers. Ils sont à confirmer avant paiement.
            </Text>
          </>
        )}

        {t.total > 0 && (
          <View wrap={false} style={{ marginTop: 12 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", backgroundColor: INK, color: "#FFFFFF", padding: 8 }}>
              <Text style={[s.bold, { fontSize: 11 }]}>{t.officialPending ? "TOTAL, HORS FRAIS À CONFIRMER" : "TOTAL À PAYER"}</Text>
              <Text style={[s.bold, { fontSize: 11 }]}>{money(t.total)}</Text>
            </View>
            <Text style={{ marginTop: 5 }}>
              {"Arrêté le présent devis à la somme de : "}
              <Text style={s.bold}>{`${sumInWords(t.total)} (${money(t.total)})`}</Text>
              {t.officialPending ? ", hors frais officiels à confirmer." : "."}
            </Text>
          </View>
        )}

        {steps.length > 0 && (
          <View wrap={false}>
            <Text style={s.h}>PAIEMENT</Text>
            <View style={s.table}>
              {steps.map((p, i) => (
                <View key={i} style={s.tr}>
                  <Text style={[s.c, s.ref]}>{i + 1}</Text>
                  <Text style={[s.c, s.wide]}>{p.label}</Text>
                  <Text style={[s.c, s.num]}>{p.amount === null ? "À confirmer" : `${money(p.amount)}${p.pending ? " + frais à confirmer" : ""}`}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {d.notes ? (
          <View>
            <Text style={s.h}>À NOTER</Text>
            <Text>{d.notes}</Text>
          </View>
        ) : null}

        <Text style={{ marginTop: 10 }}>{`Devis valable jusqu’au ${frenchDate(d.valid_until)}.`}</Text>

        <View wrap={false} style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 14 }}>
          <View style={{ width: 210 }}>
            <Text style={s.bold}>Le client</Text>
            <Text style={s.muted}>Date, signature et mention « Bon pour accord »</Text>
            <View style={{ height: 48 }} />
          </View>
          <View style={{ width: 170, textAlign: "right" }}>
            <Text style={s.bold}>{d.signatory_role}</Text>
            <View style={{ height: 48 }} />
            <Text style={s.bold}>{d.signatory_name}</Text>
          </View>
        </View>

        <View style={s.foot} fixed>
          <Text style={[s.bold, { color: INK }]}>Roogo, une plateforme de Kazedra Technologies SARL</Text>
          <Text>RCCM : BF-OUA-01-2025-B13-19584 | IFU : 00293472W | Régime simplifié d’imposition</Text>
          <Text>Secteur 51, section TC, lot 15, parcelle 23, Ouagadougou, Burkina Faso | 01 BP 6594 OUAGA CNT 10020</Text>
          <Text style={{ position: "absolute", right: 0, top: 6 }} render={({ pageNumber, totalPages }) => `Page ${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
