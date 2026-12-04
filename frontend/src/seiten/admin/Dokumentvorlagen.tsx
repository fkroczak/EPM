/**
 * Entwurf 18 · Dokumentvorlagen: Infusionsplan, Patientendatenblatt, Schreiben und Vordrucke aus Blöcken (WYSIWYG).
 * Aufbau links, Seite in der Mitte, Eigenschaften des markierten Blocks rechts. Platzhalter nur aus der festen Liste
 * des Servers. Entwurf → Veröffentlichen; jede Version bleibt erhalten, freigegebene Pläne behalten ihr PDF.
 *
 * Vorlagen-Portal einfacher (F180): zuerst die Liste aller Vorlagen mit „Wofür?“, „Wo benutzt?“ und Stand; im Editor
 * der geführte Ablauf „1 Bearbeiten → 2 Vorschau prüfen → 3 Freigeben“, Live-Vorschau mit Testpatient neben den
 * Eigenschaften, Angaben aus der Akte per Klick aus einer lesbaren Liste, frühere Fassung ansehen/wiederherstellen,
 * „Als eigene Vorlage kopieren“. In der Oberfläche heißt eine Version „Fassung“ und Veröffentlichen „Freigeben“.
 *
 * Freie Gestaltung am Raster (14.10.2026): Blöcke mit der Maus auf der Seite verschieben und an 6 Spalten einrasten,
 * am Rand breiter oder schmaler ziehen, Bausteine aus der Leiste auf die Seite ziehen, Text per Doppelklick direkt auf
 * der Seite schreiben; Kopfband in Farbe und Form (eckig, schräg, wellig, Bogen) mit Fußband; Anschriftfeld nach
 * DIN 5008 für den Fensterumschlag per Schalter (vorlagenRaster.ts).
 */
import { useState } from "react";
import { useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Chip, Eingabe, Fehleranzeige, Knopf, Laden } from "@/components/ui/basis";
import { FirmaChip, vorlageStatus } from "./vorlagen/gemeinsam";
import type { Art, Gruppe, Uebersicht } from "./vorlagen/gemeinsam";
import { EditorFuerArt, EigeneVorlageDialog } from "./vorlagen/Editor";

export type VorlagenUebersicht = Uebersicht;
const GRUPPEN: { gruppe: Gruppe; titel: string; leer?: string }[] = [
  { gruppe: "schreiben", titel: "Briefe und E-Mails an Patienten" },
  { gruppe: "eigen", titel: "Eigene Vorlagen",
    leer: "Noch keine eigenen Vorlagen. „+ Neue Vorlage“ legt z. B. ein Schreiben an Hausärzte an; „Als eigene Vorlage kopieren“ im Editor nimmt ein bestehendes Schreiben als Grundlage." },
  // mitgelieferte Vorlagen der Regeneration Clinic (13.10.2026), nur in der Firma RGC sichtbar
  { gruppe: "anforderungen", titel: "Anforderungen: Labor, Bildgebung, Funktionsdiagnostik" },
  { gruppe: "formulare", titel: "Aufklärungen, Erklärungen und Abrechnung" },
  // Dokumente der Behandlungsfälle der RGC (26.10.2026): OP-Bericht, Entlassungsbrief, Konsil, Rechnung je Sprache
  { gruppe: "fall", titel: "Dokumente der Behandlungsfälle" },
  { gruppe: "plaene", titel: "Pläne, Berichte und Unterlagen" },
  { gruppe: "datenschutz", titel: "Vordrucke zum Datenschutz" },
];

/** Bereich „Dokumentvorlagen“ der Seite Vorlagen (wie Briefkopf, Auswahllisten, Grenzwerte). Ohne ``?art=`` die Liste
 *  aller Vorlagen, mit ``?art=…`` der Editor; die Knöpfe stehen oben rechts im Seitenkopf, wo die anderen Bereiche
 *  „Speichern“ haben. */
export function DokumentvorlagenBereich({ aktionenZiel, onGeaendert }: {
  aktionenZiel: HTMLElement | null; onGeaendert: (geaendert: boolean) => void;
}) {
  const [parameter, setParameter] = useSearchParams();
  const art = parameter.get("art") as Art | null;
  const waehle = (a: Art | null) => setParameter(a ? { art: a } : {});
  if (!art) return <VorlagenListe onWahl={waehle} />;
  return <EditorFuerArt key={art} art={art} onArt={waehle} aktionenZiel={aktionenZiel} onGeaendert={onGeaendert} />;
}

function VorlagenListe({ onWahl }: { onWahl: (a: Art) => void }) {
  const liste = useQuery({ queryKey: ["vorlagen", "liste"], queryFn: () => api<Uebersicht[]>("vorlagen/") });
  const [neu, setNeu] = useState(false);
  const [filter, setFilter] = useState("");
  const s = filter.trim().toLocaleLowerCase("de");
  const passend = (liste.data ?? []).filter((v) => !s || `${v.name} ${v.wofuer ?? ""}`.toLocaleLowerCase("de").includes(s));
  return (
    <div className="stapel flex flex-col gap-5" data-testid="vorlagenliste">
      <div className="flex items-center gap-3 flex-wrap">
        <Eingabe type="search" aria-label="Vorlage suchen" placeholder="Vorlage suchen …" value={filter}
          onChange={(e) => setFilter(e.target.value)} className="w-[18rem] max-w-full" />
        <Knopf icon="plus" onClick={() => setNeu(true)}>Neue Vorlage</Knopf>
        <span className="text-[0.8125rem] gedaempft">Vorlage anklicken, um Text und Aussehen zu ändern. Geändert wird erst, was Sie freigeben.</span>
      </div>
      <Fehleranzeige fehler={liste.error} />
      {liste.isLoading ? <Laden /> : null}
      {GRUPPEN.map((g) => {
        const eintraege = passend.filter((v) => (v.gruppe ?? "plaene") === g.gruppe);
        if (!eintraege.length && (s || !g.leer)) return null;
        return (
          <section key={g.gruppe} aria-label={g.titel} className="flex flex-col gap-2.5">
            <h2 className="lbl m-0">{g.titel}</h2>
            {eintraege.length ? (
              <ul className="m-0 p-0 list-none grid gap-3 grid-cols-1 md:grid-cols-2 2xl:grid-cols-3">
                {eintraege.map((v) => {
                  const st = vorlageStatus(v);
                  return (
                    <li key={v.art} className="flex min-w-0">
                      <button type="button" onClick={() => onWahl(v.art)} data-testid="vorlage-karte"
                        className="card flex-1 min-w-0 flex flex-col gap-1.5 px-4 py-3 text-left cursor-pointer border border-transparent hover:border-akzent bg-flaeche text-tinte font-[inherit]">
                        <span className="flex flex-wrap items-start justify-between gap-2 w-full">
                          <span className="font-semibold text-[0.9375rem] leading-snug min-w-0 [overflow-wrap:anywhere]">{v.name}</span>
                          <span className="flex gap-1.5 shrink-0"><FirmaChip f={v.firma} /><Chip art={st.art}>{st.text}</Chip></span>
                        </span>
                        {v.wofuer ? <span className="text-[0.8438rem] leading-normal">{v.wofuer}</span> : null}
                        {v.wo ? <span className="text-[0.7812rem] gedaempft leading-normal"><strong className="font-medium text-text2">Wo benutzt:</strong> {v.wo}</span> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : <span className="text-[0.8125rem] gedaempft">{g.leer}</span>}
          </section>
        );
      })}
      {s && !passend.length ? <span className="text-sm gedaempft">Keine Vorlage enthält „{filter.trim()}“.</span> : null}
      <EigeneVorlageDialog offen={neu} onOffen={setNeu} onAngelegt={onWahl} />
    </div>
  );
}
