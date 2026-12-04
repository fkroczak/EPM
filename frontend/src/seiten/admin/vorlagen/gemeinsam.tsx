/**
 * Dokumentvorlagen – gemeinsame Typen, Konstanten und kleine Bausteine für Liste, Editor, Eigenschaften und Vorschau
 * (aus Dokumentvorlagen.tsx, 04.12.2026, unverändert): Platzhalter als Chips, Einsetzen an der Schreibmarke.
 */
import { Fragment, createContext, useContext, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { Chip, Eingabe, Feld, Textfeld, cx } from "@/components/ui/basis";
import type { Bandform } from "../vorlagenRaster";

export type Art = "infusionsplan" | "patientendatenblatt" | "datenschutzinformation" | "einwilligung" | "schweigepflichtentbindung"
  // Schreiben mit E-Mail (Vorlagen von Alice Hessel, 09.10.2026; F172, F173)
  | "patientenaufnahme" | "terminbestaetigung" | "reisebescheinigung" | "patientenankuendigung"
  // eigene Schreiben, unter Vorlagen angelegt (F176)
  | `eigen-${string}`;
const SCHREIBEN_FEST: Art[] = ["patientenaufnahme", "terminbestaetigung", "reisebescheinigung", "patientenankuendigung"];
const istEigen = (art: Art) => art.startsWith("eigen-");
export const mitEmailArt = (art: Art) => SCHREIBEN_FEST.includes(art) || istEigen(art);
export type Optionen = {
  schrift?: "klein" | "normal" | "gross"; ausrichtung?: "links" | "mitte" | "rechts"; fett?: boolean; kursiv?: boolean;
  ausblenden_wenn_leer?: boolean; nicht_teilen?: boolean; ueberschrift?: boolean; linie_oben?: boolean;
  /** „raster“: in der Zeile des vorherigen Blocks; Drittel/Hälfte/zwei Drittel nur noch in älteren Vorlagen */
  neben_vorherigem?: "drittel" | "haelfte" | "zwei_drittel" | "raster"; spalten?: 2 | 3;
  /** 6-Spalten-Raster: von Spalte … bis Spalte (ohne Angabe die ganze Breite) */
  raster_von?: number; raster_bis?: number;
};
export type Eintrag = { label: string; wert: string };
export type Block = {
  id: string; typ: string; bezeichnung?: string; optionen?: Optionen;
  text?: string; zusatz_label?: string; zusatz?: string; spalten?: number; felder?: Eintrag[]; quelle?: string;
  linie?: string; hoehe_mm?: number; links?: string; rechts?: string; rechts_klein?: boolean;
  absender?: boolean; linienfarbe?: string; falzmarken?: boolean; mit_linie?: boolean;
  /** Briefpapier einer Firma 1:1 (14.10.2026): „rgc“ = Bänder oben und unten wie auf dem Briefpapier der Klinik */
  briefpapier?: string;
  untertitel?: string; darstellung?: "paare" | "befund"; spaltenkoepfe?: boolean; neben_logo?: boolean;
  /** Block „E-Mail“ der Schreiben (F172): steht nicht auf der PDF */
  betreff?: string;
  /** Kopfband des Briefkopfs (14.10.2026) */
  kopfband?: Bandform | ""; bandfarbe?: string; textfarbe?: string; bandhoehe_mm?: number; band_seiten?: "alle" | "erste";
  logo_rechts?: boolean; fussband?: boolean;
  /** Fußzeile mit eigenem Band (14.10.2026); Farben in bandfarbe/textfarbe */
  band?: Bandform | "";
  /** Anschriftfeld nach DIN 5008: Form A/B, Rücksendeangabe (Anschrift in text, Informationsblock in rechts) */
  form?: "A" | "B"; ruecksendung?: string;
};
export type Ausrichtung = "hoch" | "quer";
type Version = {
  id: number; version: number | null; status: "entwurf" | "aktiv" | "abgeloest"; notiz: string; erstellt_am: string;
  geaendert_am: string; geaendert_von: string | null; veroeffentlicht_am: string | null; veroeffentlicht_von: string | null;
  /** Seitenformat der Fassung (13.10.2026) und Firma einer eigenen Vorlage (leer = gemeinsam, 11.10.2026) */
  ausrichtung?: Ausrichtung; firma?: string | null;
};
/** Vorlagen je Firma (11.10.2026): nutzt die aktive Firma die gemeinsame Vorlage oder ihre eigene? */
type FirmaInfo = { aktiv: string | null; name: string | null; mehrere: boolean; eigene: boolean; gebunden: boolean; moeglich: boolean };
export type Uebersicht = { art: Art; name: string; aktiv: Version; entwurf: Version | null; versionen: Version[];
  firma?: FirmaInfo; ausrichtung?: Ausrichtung; querformat_moeglich?: boolean;
  /** vor dem Import der Altdaten ersetzt Freigeben die Fassung 1 (14.10.2026) */
  nur_fassung_1?: boolean; naechste_fassung?: number;
  /** Vordrucke: Wasserzeichen „ENTWURF“ der Startvorlage, manuell abschaltbar (U17) */
  entwurfsmodus?: { moeglich: boolean; aktiv: boolean; aus: boolean };
  /** eigenes Schreiben (F176) */
  eigen?: { beschreibung: string; mit_termin: boolean; aktiv: boolean } | null;
  /** Vorlagen-Portal (F180): Gruppe der Liste, wofür die Vorlage ist und wo sie in der Praxis benutzt wird */
  gruppe?: Gruppe; wofuer?: string; wo?: string };
export type Gruppe = "schreiben" | "eigen" | "anforderungen" | "formulare" | "fall" | "plaene" | "datenschutz";
export type Datenfeld = { name: string; beschreibung: string; html: boolean; bezeichnung?: string; gruppe?: string };
export type Aufbau = Uebersicht & {
  bausteine: { typ: string; name: string }[];
  felder: Datenfeld[];
  tabellen: { quelle: string; name: string; spalten: string[] }[];
};
export type Entwurf = Version & { ist_entwurf: boolean; grundlage?: number; bloecke: Block[] };

export const TYPNAME: Record<string, string> = {
  briefkopf: "Briefkopf", titel: "Titel", text: "Text", zweispaltig: "Zwei Spalten", datenfelder: "Datenfelder", tabelle: "Tabelle", trennlinie: "Trennlinie",
  leerraum: "Leerraum", unterschrift: "Unterschrift", seitenumbruch: "Seitenumbruch", fusszeile: "Fußzeile", kopfkarte: "Kopfkarte",
  email: "E-Mail", anschriftfeld: "Anschriftfeld (DIN 5008)",
};
export const HINWEIS: Record<string, string> = {
  briefkopf: "Logo (und auf Wunsch Absender) aus „Briefkopf und Logo“, auf Wunsch darunter eine farbige Linie; Falzmarken am linken Rand.",
  kopfkarte: "Kasten wie der Kopf der Akte in EPM: Name groß, darunter weitere Zeilen, rechts ein kleiner Text, unten Kennzahlen nebeneinander.",
  titel: "Überschrift des Dokuments, rechts daneben ein Zusatz wie „gültig ab“.",
  text: "Freier Text. Datenfelder werden beim Erzeugen eingesetzt; Zeilen ohne Wert entfallen.",
  zweispaltig: "Zwei Textspalten nebeneinander, z. B. Anschrift links und „Unsere Zeichen“ rechts. Zeilen ohne Wert entfallen.",
  datenfelder: "Bezeichnung links, Wert rechts. Mehrere Spalten setzen Paare nebeneinander. „Wie Laborbefund“: Menge rechtsbündig, Einheit in eigener Spalte.",
  tabelle: "Feste Spalten; die Zeilen kommen aus der Akte bzw. dem Plan.",
  trennlinie: "Waagerechte Linie.",
  leerraum: "Abstand in Millimetern.",
  unterschrift: "Angaben zur Freigabe und eine Linie für die Unterschrift.",
  seitenumbruch: "Alles danach beginnt auf einer neuen Seite.",
  email: "Betreff und Text der E-Mail, mit der das Schreiben verschickt wird (die PDF hängt an). Steht nicht auf der PDF; im Dialog vor dem Versand änderbar.",
  anschriftfeld: "Für den Fensterumschlag: Rücksendeangabe und Anschrift links, Informationsblock rechts – an den festen Stellen nach DIN 5008 auf der ersten Seite. Der Text beginnt darunter.",
  fusszeile: "Steht auf jeder Seite unten, auf Wunsch auf einem eigenen farbigen Band (bis 8 Zeilen links, rechts z. B. die Seitenzahl). {Seite} und {Seiten} werden zur Seitenzahl.",
};
/** Bausteine aus dem Entwurf; Briefkopf, Titel und Fußzeile gibt es je Vorlage einmal */
export const BAUSTEINE = ["text", "zweispaltig", "datenfelder", "tabelle", "kopfkarte", "trennlinie", "leerraum", "unterschrift", "seitenumbruch", "titel", "briefkopf", "fusszeile", "email"];
const PLATZHALTER = /\{\{\s*([^{}]+?)\s*\}\}/g;

function neueId(typ: string, bloecke: Block[]): string {
  let i = 1;
  while (bloecke.some((b) => b.id === `${typ}-${i}`)) i += 1;
  return `${typ}-${i}`;
}

export function neuerBlock(typ: string, bloecke: Block[], tabellen: Aufbau["tabellen"]): Block {
  const b: Block = { id: neueId(typ, bloecke), typ, bezeichnung: TYPNAME[typ] };
  if (typ === "titel") Object.assign(b, { text: "Titel", zusatz_label: "", zusatz: "" });
  if (typ === "text") b.text = "Text";
  if (typ === "fusszeile") Object.assign(b, { text: "{{Absender.Name}}", rechts: "{Seite}/{Seiten}" });
  if (typ === "zweispaltig") Object.assign(b, { links: "{{Patient.Name}}", rechts: "Patienten-Nr.: {{Patient.Nummer}}", rechts_klein: true });
  if (typ === "briefkopf") Object.assign(b, { absender: false, linienfarbe: "#EE8D4D", falzmarken: true, mit_linie: true });
  if (typ === "kopfkarte") Object.assign(b, { text: "{{Patient.Name}}", untertitel: "", rechts: "", felder: [{ label: "Patienten-Nr.", wert: "{{Patient.Nummer}}" }] });
  if (typ === "datenfelder") Object.assign(b, { spalten: 1, felder: [{ label: "Bezeichnung", wert: "{{Heute}}" }] });
  if (typ === "tabelle") b.quelle = tabellen[0]?.quelle;
  if (typ === "unterschrift") Object.assign(b, { felder: [], linie: "Unterschrift" });
  if (typ === "leerraum") b.hoehe_mm = 6;
  if (typ === "email") Object.assign(b, { betreff: "Betreff", text: "{{Patient.Briefanrede}},\n\n" });
  return b;
}

/** Anschriftfeld nach DIN 5008 mit den Angaben, die es in dieser Vorlage gibt */
export function neuesAnschriftfeld(bloecke: Block[], felder: Datenfeld[]): Block {
  const da = (n: string) => felder.some((f) => f.name === n);
  const nur = (...namen: string[]) => namen.filter(da).map((n) => `{{${n}}}`);
  const name = da("Patient.Vorname_Name") ? ["{{Patient.Vorname_Name}}"] : nur("Patient.Name");
  return {
    id: neueId("anschriftfeld", bloecke), typ: "anschriftfeld", bezeichnung: "Anschriftfeld", form: "B", falzmarken: true,
    ruecksendung: nur("Absender.Name", "Absender.Straße", "Absender.PLZ_Ort").join(" · "),
    text: [...name, ...nur("Patient.Straße", "Patient.PLZ_Ort")].join("\n") || "Empfänger",
    rechts: da("Heute") ? "Datum: {{Heute}}" : "",
  };
}

/** Lesbare Namen der erlaubten Datenfelder (F180): Platzhalter erscheinen als „Briefanrede“ statt Patient.Briefanrede */
export const FeldNamen = createContext<Map<string, Datenfeld> | null>(null);

/** Ein Platzhalter als Chip: lesbarer Name, technischer Name im Tooltip; unbekannte rot (der Server weist sie ab) */
function FeldChip({ name }: { name: string }) {
  const felder = useContext(FeldNamen);
  const f = felder?.get(name);
  if (felder && !f) return <span className="feldchip feldchip-unbekannt" title={`Unbekannte Angabe {{${name}}} – bitte aus der Liste rechts einfügen`}>{name}?</span>;
  return <span className="feldchip" title={f ? `{{${name}}} · ${f.beschreibung}` : undefined}>{f?.bezeichnung ?? name}</span>;
}

/** Text mit Platzhaltern als Chips (wie im Entwurf) */
export function MitFeldern({ text }: { text?: string }) {
  const teile: ReactNode[] = [];
  let pos = 0;
  for (const m of (text ?? "").matchAll(PLATZHALTER)) {
    teile.push(text!.slice(pos, m.index));
    teile.push(<FeldChip key={m.index} name={m[1]} />);
    pos = (m.index ?? 0) + m[0].length;
  }
  teile.push((text ?? "").slice(pos));
  return <>{teile.map((t, i) => typeof t === "string" ? <Fragment key={`t${i}`}>{t.split("\n").map((z, j) => <Fragment key={j}>{j ? <br /> : null}{z}</Fragment>)}</Fragment> : t)}</>;
}

export function stil(o?: Optionen): string {
  return cx(o?.fett && "font-semibold", o?.kursiv && "italic", o?.ausrichtung === "mitte" && "text-center",
    o?.ausrichtung === "rechts" && "text-right");
}

/** Grundschrift eines Blocks in der Seitenvorschau; alles im Block ist relativ dazu (em), wie im PDF (9,5 / 8 / 11,5 pt) */
export const SCHRIFT_PX: Record<string, number> = { klein: 8.4, normal: 10, gross: 12.1 };

/** Gemeinsame oder eigene Vorlage der aktiven Firma (nur mit mehreren Firmen) */
export function FirmaChip({ f }: { f?: FirmaInfo }) {
  if (!f || !f.mehrere) return null;
  if (f.gebunden) return <Chip art="neutral" title="Diese Vorlage gehört fest zu dieser Firma">nur {f.name}</Chip>;
  return f.eigene ? <Chip art="akzent" title={`Eigene Vorlage der ${f.name}; die anderen Firmen nutzen die gemeinsame`}>eigene Vorlage {f.name}</Chip>
    : <Chip art="neutral" title="Gilt in allen Firmen, solange keine eigene Vorlage angelegt ist">gemeinsam</Chip>;
}

/** Stand einer Vorlage in Alltagssprache (Liste und Kopf des Editors) */
export function vorlageStatus(u: Uebersicht): { text: string; art: "ok" | "warn" | "neutral" } {
  if (u.eigen && !u.eigen.aktiv) return { text: "deaktiviert", art: "neutral" };
  if (u.entwurf) return { text: "Änderungen noch nicht freigegeben", art: "warn" };
  if (u.entwurfsmodus?.aktiv) return { text: "Mustertext, noch nicht geprüft", art: "warn" };
  return { text: `in Gebrauch · Fassung ${u.aktiv.version}`, art: "ok" };
}

/** Schreiben, die sich als eigene Vorlage kopieren lassen (die Ankündigung hat eigene Datenfelder, F173) */
export const kopierbar = (art: Art) => mitEmailArt(art) && art !== "patientenankuendigung";

export type Ansicht = "seite" | "vorschau";

export type Fokus = { current: { setze: (f: string) => void } | null };

/** Einsetzen an der Schreibmarke; war das Feld noch nie fokussiert, am Ende (F180: ohne vorher hineinzuklicken) */
export function useEinsetzen(ref: { current: HTMLInputElement | HTMLTextAreaElement | null }, wert: string, onWert: (w: string) => void, fokus: Fokus) {
  const aktuellerWert = useRef(onWert);
  aktuellerWert.current = onWert;
  const benutzt = useRef(false);
  const ziel = useRef({
    setze: (feld: string) => {
      // aktuellen Inhalt aus dem Feld lesen, nicht den Stand beim Fokussieren
      const el = ref.current;
      const aktuell = el?.value ?? wert;
      const pos = benutzt.current ? el?.selectionStart ?? aktuell.length : aktuell.length;
      const ende = benutzt.current ? el?.selectionEnd ?? pos : pos;
      const einfuegen = `{{${feld}}}`;
      aktuellerWert.current(aktuell.slice(0, pos) + einfuegen + aktuell.slice(ende));
      requestAnimationFrame(() => { benutzt.current = true; el?.focus(); el?.setSelectionRange(pos + einfuegen.length, pos + einfuegen.length); });
    },
  });
  // abmelden, wenn das Feld verschwindet
  useEffect(() => () => { if (fokus.current === ziel.current) fokus.current = null; }, [fokus]);
  return {
    anmelden: () => { fokus.current = ziel.current; },
    onFocus: () => { benutzt.current = true; fokus.current = ziel.current; },
  };
}

/** Die Angaben im Text als lesbare Chips („Briefanrede“ statt {{Patient.Briefanrede}}) */
function AngabenImText({ text }: { text: string }) {
  const namen = [...new Set([...text.matchAll(PLATZHALTER)].map((m) => m[1]))];
  if (!namen.length) return null;
  return (
    <span className="flex flex-wrap items-center gap-1 text-[0.75rem] gedaempft" data-testid="angaben-im-text">
      Angaben: {namen.map((n) => <FeldChip key={n} name={n} />)}
    </span>
  );
}

/** Textfeld, in das „Angabe aus der Akte einfügen“ an der Schreibmarke einsetzt. Das erste Textfeld eines Blocks
 *  meldet sich gleich an, damit ein Klick auf eine Angabe auch ohne vorheriges Hineinklicken etwas einfügt. */
export function FeldText({ label, wert, onWert, fokus, mehrzeilig }: {
  label: string; wert: string; onWert: (w: string) => void; fokus: Fokus; mehrzeilig?: boolean;
}) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const einsetzen = useEinsetzen(ref, wert, onWert, fokus);
  useEffect(() => { if (!fokus.current) einsetzen.anmelden(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="flex flex-col gap-1">
      <Feld label={label}>
        {(p) => mehrzeilig
          ? <Textfeld {...p} ref={ref} rows={5} value={wert} onFocus={einsetzen.onFocus} onChange={(e) => onWert(e.target.value)} className="text-[0.8438rem] leading-normal" />
          : <Eingabe {...p} ref={ref} value={wert} onFocus={einsetzen.onFocus} onChange={(e) => onWert(e.target.value)} className="text-[0.8438rem]" />}
      </Feld>
      <AngabenImText text={wert} />
    </div>
  );
}

export type Testpatient = { id: number; nachname: string; vorname: string; nummer: number };
