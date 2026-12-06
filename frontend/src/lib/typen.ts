/** Datenformen der API (siehe docs/BACKEND-FUNKTIONEN.md). */
import type { Darstellung } from "./darstellung";

export type Recht =
  | "akten_lesen" | "eintraege_erfassen" | "akten_bearbeiten" | "dokumente_umhaengen" | "dokumente_loeschen"
  | "plaene_anlegen" | "plaene_freigeben" | "plaene_abschliessen"
  | "datenschutz_bearbeiten" | "datenschutz_entscheiden" | "akten_loeschen"
  | "akten_abschliessen" | "akten_wieder_oeffnen" | "versorger_pflegen" | "vorlagen_pflegen" | "audit_lesen"
  | "benutzer_verwalten" | "backup_verwalten" | "testdaten_zuruecksetzen" | "testdaten_sehen" | "system_verwalten"
  | "altdaten_importieren" | "berichte_freigeben" | "scans_bearbeiten" | "schreiben_freigeben" | "diktieren"
  | "ki_ansehen" | "ki_pruefen" | "ki_uebernehmen" | "ki_berichte" | "ki_verwalten" | "ki_training_freigeben"
  | "dokumente_finalisieren" | "datenpflege_freigeben" | "sammelfreigabe" | "statistik_ansehen";

/** Kacheln der Startseite (S11): klinische und – mit dem jeweiligen Recht – die der Administration (S12–S14) */
export type KartenId =
  | "termine" | "wieder" | "meine" | "gewicht" | "plaene" | "pruefen" | "aktiv"
  | "betrieb" | "verlauf" | "sicherung" | "server" | "updates" | "konten" | "angemeldet" | "hinweis" | "zugriffe" | "testumgebung";
/** Größe im Raster: Spalten × Zeilen, je 1 oder 2 */
export type Karte = { id: KartenId; sichtbar: boolean; breite: 1 | 2; hoehe: 1 | 2 };

export type Ich = {
  id: number;
  benutzername: string;
  anzeigename: string;
  titel: string;
  vorname: string;
  nachname: string;
  kuerzel: string | null;
  funktion: string;
  rolle: "betrachter" | "mitarbeiter" | "mitarbeiter_plus" | "mediziner" | "admin" | "keine";
  ist_test: boolean;
  darstellung: Partial<Darstellung>;
  /** karten: vollständig, in Anzeigereihenfolge (fehlende ergänzt der Server mit dem Standard der Rolle);
   *  notfallhinweis_bei: Hinweis zu den Notfall-Codes bei dieser Anzahl ausgeblendet (S08) */
  startseite: { karten: Karte[]; notfallhinweis_bei?: number | null; zweifaktorhinweis_aus?: boolean };
  /** Spaltenteiler je Seite und Fensterstufe (S17): {"akte_uebersicht@fhd": [0.6667]} */
  aufteilung: Record<string, number[]>;
  /** Größe der Karten je Seite (Akte, System): {"akte_uebersicht": {"gewicht": {breite: 2, hoehe: 0}}} */
  bereiche: Record<string, Record<string, Bereichsgroesse>>;
  /** Authenticator-App eingerichtet / für dieses Konto Pflicht (sonst freiwillig, Festlegung 02.10.2026) */
  zweiter_faktor: boolean;
  zweiter_faktor_pflicht: boolean;
  /** womit bestätigt werden kann (Festlegung 08.10.2026): Code aus der App und/oder Passkey */
  authenticator?: boolean;
  passkey?: boolean;
  /** Testbenutzer ausgeblendet (gesperrt, aus allen Listen) – Festlegung 03.10.2026 */
  ausgeblendet_am?: string | null;
  rechte: Recht[];
  /** Admins: Patientendaten nur bei Testpatienten schreiben (echte Akten nur lesen) */
  schreibt_nur_testpatienten: boolean;
  /** aktive Firma (Umschalter unter dem Logo, Anforderung 11.10.2026) und alle Firmen mit Zugang samt Rolle */
  firma?: string;
  firmen?: FirmaZugang[];
  alle_firmen?: Firma[];
  /** Menüpunkt „Import“ nach der Übernahme ausgeblendet (Administration › System, Festlegung 03.10.2026, U32) */
  import_ausgeblendet?: boolean;
  /** Sprache der Oberfläche (wirksam, wenn die aktive Firma sie anbietet: ``sprachen``) */
  sprache?: "de" | "en" | "lv";
  /** Eigenschaften der aktiven Firma (Plan „EPM neutral“, Stufe 1) – statt Abfragen auf das Kürzel */
  funktionen?: Funktion[];
  /** abgeschaltete Bereiche der aktiven Firma (Standard: alle an) */
  abgeschaltet?: Bereich[];
  sprachen?: ("de" | "en" | "lv")[];
  firma_darstellung?: FirmaDarstellung;
};

/** zuschaltbare Funktionen einer Firma (``Firma.FUNKTIONEN`` im Backend) */
export type Funktion = "faelle" | "eingriffe" | "dokumentreiter" | "labor_aus_vorlagen";
/** abschaltbare Bereiche (``Firma.ABSCHALTBAR``) */
export type Bereich = "infusionen" | "katheter" | "bia" | "versorger" | "scans" | "diktate" | "freigaben" | "statistik" | "ki";
/** Aussehen einer Firma: Farbwelt, Logo direkt auf der Leiste, Vorschlag für die Farben, Farbproben */
export type FirmaDarstellung = {
  thema?: string;
  logo_auf_leiste?: boolean;
  standard?: Partial<Darstellung>;
  schema_farben?: [string, string, string];
  individuell_farben?: [string, string, string];
  /** Farben aus dem Einrichtungsassistenten (Hex): gelten im Schema „Standard“ */
  farben?: { akzent?: string; hintergrund?: string };
};

export type Firma = { kuerzel: string; name: string; kurzname: string; hauptfirma?: boolean; logo?: string };
export type FirmaZugang = {
  kuerzel: string; name: string; kurzname: string; rolle: Ich["rolle"]; altdaten: boolean;
  hauptfirma?: boolean; funktionen?: Funktion[]; sprachen?: string[]; darstellung?: FirmaDarstellung;
  /** mitgeliefertes Logo: "stiftung", "rgc" oder leer */
  logo?: string;
};

/** Breite in Spalten des Rasters (1–5), Höhe in Rasterzeilen (0 = automatisch nach Inhalt, sonst 1–4) */
export type Bereichsgroesse = { breite: number; hoehe: number };

export type Schritt = "anmelden" | "kennwort_aendern" | "2fa_einrichten" | "2fa" | "fertig";

export type Status = {
  schritt: Schritt;
  benutzer?: Ich;
  organisation?: { name: string; anschrift: string; firmen?: { kurzname: string; name: string }[] };
  notfallcodes?: string[];
  /** Passkeys auf diesem Server möglich? (nur über den Namen mit Zertifikat der eigenen CA) */
  passkey?: { verfuegbar: boolean; rp_id: string; grund: string };
  /** im Schritt „2fa“: womit sich die Person anmelden kann */
  faktoren?: { authenticator: boolean; passkey: boolean };
  /** gerade eingerichteter Passkey */
  passkey_neu?: PasskeyEintrag;
};

export type PasskeyEintrag = { id: number; name: string; angelegt_am: string; zuletzt_am: string | null; synchronisiert: boolean };

export const ROLLEN: Record<string, string> = {
  betrachter: "Betrachter",
  mitarbeiter: "Mitarbeiter",
  mitarbeiter_plus: "Mitarbeiter (erweitert)",
  mediziner: "Mediziner",
  admin: "Admin",
  keine: "Keine Berechtigung",
};

export const ABSCHLUSSANLAESSE: Record<string, string> = {
  verstorben: "verstorben",
  therapie_beendet: "Therapie beendet",
  betreuung_gewechselt: "Betreuung gewechselt",
};

export const GESCHLECHTER: Record<string, string> = { w: "weiblich", m: "männlich", d: "divers", "": "—" };

/** Protonenpumpenhemmer als Kurzinfusion; Codes wie im Altsystem (Feld pantozol) */
export const PROTONENPUMPENHEMMER: [number, string][] = [[0, "kein"], [1, "Pantozol® 40 mg"], [3, "Pantozol® 20 mg"], [2, "Nexium®"]];
/** Gabezeiten als Bitmaske wie im Altsystem (Feld panzeit): morgens 4, mittags 2, abends 1 */
export const PPI_ZEITEN: [number, string][] = [[4, "morgens"], [2, "mittags"], [1, "abends"]];

export function ppiName(code: number | string): string {
  return PROTONENPUMPENHEMMER.find(([c]) => String(c) === String(code))?.[1] ?? String(code);
}

export function ppiZeiten(maske: number | string | null | undefined): string {
  const m = Number(maske);
  return m ? PPI_ZEITEN.filter(([bit]) => m & bit).map(([, n]) => n).join(", ") : "";
}

export type Trend = { richtung: "down" | "up" | "flat" | null; prozent: number; warnung: boolean };

/** Kontakt fällig in zwei Stufen (S04) */
export type Kontaktstufe = "bald" | "ueberfaellig";

export type Kennzahlen = {
  gewicht: { kg: number; am: string } | null;
  trend: Trend | null;
  letzter_kontakt: string | null;
  kontakt_stufe: Kontaktstufe | null;
  termin_woche: boolean;
  hinweise: { art: HinweisArt; text: string; stufe?: Kontaktstufe }[];
  /** weggeklickte Hinweise dieser Akte (F119) – sie erscheinen nicht in „hinweise“ */
  hinweise_stumm?: HinweisArt[];
  /** letzter Laborbefund bzw. letzte BIA-Messung mit Fälligkeit (F120) */
  labor?: { am: string | null; alt: boolean };
  bia?: { am: string | null; alt: boolean };
  /** nur in der Patientenliste (breite Spalten, S16) */
  naechster_termin?: { id: number; art: string; faellig_am: string; uhrzeit: string | null; titel: string } | null;
  plan?: { gueltig_ab: string | null; alt: boolean; entwurf: boolean } | null;
  kein_plan?: boolean;
  erklaerungen_fehlen?: ErklaerungsArt[];
};

export type PatientZeile = {
  id: number;
  nummer: number;
  nachname: string;
  vorname: string;
  geburtsdatum: string;
  alter: number;
  ort: string;
  katheter: number | null;
  katheter_name: string | null;
  versorger: number | null;
  versorger_name: string | null;
  ansprechpartner: number | null;
  ansprechpartner_name: string | null;
  nickelallergie: "ja" | "nein" | "unbekannt";
  kein_katheter: boolean;
  kein_versorger: boolean;
  ist_abgeschlossen: boolean;
  abgeschlossen_am: string | null;
  abschluss_anlass: string;
  ist_test: boolean;
  /** Firmen der Akte (Kürzel, 11.10.2026) */
  firmen?: string[];
  /** Verarbeitung eingeschränkt (Art. 18 DSGVO): nur sichtbar, solange die eigene Einsicht läuft */
  ist_eingeschraenkt: boolean;
  kennzahlen: Kennzahlen | null;
  /** Nur Doppelungsprüfung (`patienten/doppelte/`, 16.10.2026): warum die Akte gemeldet wird, z. B. „Vor-/Nachname vertauscht“ */
  grund?: string;
  /** Nur Doppelungsprüfung: Rangfolge, 0 = gleicher Name und Geburtsdatum (exakte Treffer zuerst) */
  rang?: number;
};

/** Aufbewahrungsfrist einer abgeschlossenen Akte */
/** beginn: Abschlussdatum – oder der Tag des letzten Kontakts, wenn der später liegt */
export type Aufbewahrung = { jahre: number; beginn: string | null; regulaer_bis: string | null; verlaengert_bis: string | null;
  grund: string; bis: string | null; abgelaufen: boolean };

export type ErklaerungsArt = "datenschutzinformation" | "einwilligung" | "schweigepflichtentbindung" | "firmen";
export const ERKLAERUNGEN: Record<ErklaerungsArt, string> = {
  datenschutzinformation: "Datenschutzinformation",
  einwilligung: "Einwilligung in die Datenverarbeitung",
  schweigepflichtentbindung: "Schweigepflichtentbindung",
  // Voraussetzung, damit DSKM und Regeneration Clinic eine Akte gemeinsam führen (11.10.2026)
  firmen: "Einwilligung Austausch DSKM und Regeneration Clinic",
};
export const ERKLAERUNGEN_KURZ: Record<ErklaerungsArt, string> = {
  datenschutzinformation: "Datenschutzinformation", einwilligung: "Einwilligung", schweigepflichtentbindung: "Schweigepflichtentbindung",
  firmen: "Einwilligung Firmen",
};
export type ErklaerungsStand = { status: "nicht_erfasst" | "liegt_vor" | "widerrufen"; am: string | null; id: number | null };

export type Erklaerung = {
  id: number; patient: number; art: ErklaerungsArt; art_name: string; status: "liegt_vor" | "widerrufen"; erteilt_am: string;
  dokument: number | null; dokument_titel: string | null; vorlage_version: number | null; notiz: string;
  widerrufen_am: string | null; widerruf_notiz: string; erfasst_am: string; erfasst_von_name: string | null; hinweis?: string;
};

export const ANFRAGEARTEN: Record<string, string> = {
  auskunft: "Auskunft / Kopie der Akte", berichtigung: "Berichtigung", loeschung: "Löschung",
  einschraenkung: "Einschränkung der Verarbeitung", widerruf: "Widerruf einer Einwilligung", sonstiges: "Sonstiges",
};
export const ANFRAGE_ERGEBNISSE: Record<string, string> = {
  erfuellt: "erfüllt", eingeschraenkt: "Verarbeitung eingeschränkt statt gelöscht", abgelehnt: "abgelehnt",
  zurueckgezogen: "zurückgezogen",
};

export type Datenschutzanfrage = {
  id: number; patient: number; patient_name: string; patient_nummer: number; patient_ist_test: boolean;
  patient_eingeschraenkt: boolean; art: string; art_name: string; eingegangen_am: string; gestellt_von: string; inhalt: string;
  frist_verlaengert: boolean; verlaengerung_grund: string; frist_bis: string; ueberfaellig: boolean; ist_offen: boolean;
  ergebnis: string; ergebnis_name: string; begruendung: string; mitgeteilt_am: string | null; erledigt_am: string | null;
  erledigt_von_name: string | null; erfasst_am: string; erfasst_von_name: string | null;
};

export type Loeschpruefung = { moeglich: boolean; rechtsgrund: "frist" | "antrag" | null; hinweis: string;
  frist_laeuft_bis: string | null; antrag: number | null; antrag_vom: string | null };

/** Reiter „Datenschutz“ einer Akte */
export type AktenDatenschutz = {
  aufbewahrung: Aufbewahrung;
  einschraenkung: { am: string; von: string | null; grund: string } | null;
  einsicht_bis: string | null;
  erklaerungen: Erklaerung[];
  stand: Record<ErklaerungsArt, ErklaerungsStand>;
  pflicht: ErklaerungsArt[];
  vorlagen: Record<ErklaerungsArt, { version: number; entwurf: boolean }>;
  /** weitere Vordrucke der aktiven Firma (Patientenerklärungen der Regeneration Clinic, 13.10.2026): nur zum Drucken */
  anfragen: Datenschutzanfrage[];
  kopien: { zeitpunkt: string; person: string | null }[];
  loeschen: Loeschpruefung;
};

/** name: null bei einer eingeschränkten Akte, wenn die angemeldete Person keine Einsicht nehmen dürfte */
type AktenZeile = { id: number; nummer: number; name: string | null; ist_test: boolean };
export type DatenschutzUebersicht = {
  anfragen_offen: Datenschutzanfrage[];
  anfragen_ueberfaellig: number;
  /** offene Anfragen zu eingeschränkten Akten, die diese Person nicht sieht */
  anfragen_verborgen: number;
  aufbewahrung_abgelaufen: (AktenZeile & { abgeschlossen_am: string; aufbewahrung_bis: string; verlaengert: boolean; eingeschraenkt: boolean })[];
  aufbewahrung_laeuft_ab: (AktenZeile & { abgeschlossen_am: string; aufbewahrung_bis: string; verlaengert: boolean; eingeschraenkt: boolean })[];
  eingeschraenkt: (AktenZeile & { am: string; von: string | null; grund: string | null })[];
  erklaerungen_fehlen: number;
  abschluss_pruefen: number;
  loeschprotokoll: { id: number; nummer: number; ist_test: boolean; geloescht_am: string; geloescht_von: string | null;
    rechtsgrund: string; rechtsgrund_name: string; grund: string; abgeschlossen_am: string | null;
    aufbewahrung_bis: string | null; umfang: Record<string, number | string> }[];
  einstellungen: { aufbewahrung_jahre: number; abschluss_pruefen_monate: number; protokoll_aufbewahrung_jahre: number;
    pflicht_erklaerungen: ErklaerungsArt[] };
  darf_entscheiden: boolean;
};

export type Versionskopf = { version: number; zeitpunkt: string; person: string } | null;

export type Patient = {
  id: number;
  nummer: number;
  nachname: string;
  vorname: string;
  geburtsdatum: string;
  geschlecht: "" | "w" | "m" | "d";
  strasse: string;
  plz: string;
  ort: string;
  telefon: string;
  telefon2: string;
  email: string;
  /** Versichertendaten (F118): Art, Name der Versicherung („krankenkasse“) und Versichertennummer */
  versicherungsart: "" | "gkv" | "pkv" | "selbstzahler" | "sonstige";
  /** Kombinationen (Wunsch 16.11.2026): mit Beihilfe, stationäre Zusatzversicherung */
  beihilfe: boolean;
  zusatz_stationaer: boolean;
  krankenkasse: string;
  versichertennummer: string;
  hausarzt: string;
  ueberweisung_durch: string;
  groesse_cm: number | null;
  katheter: number | null;
  versorger: number | null;
  ansprechpartner: number | null;
  nickelallergie: "ja" | "nein" | "unbekannt";
  /** bewusst kein Katheter / kein Versorger (leer = noch nicht erfasst) */
  kein_katheter: boolean;
  kein_versorger: boolean;
  diagnose: string;
  therapie: string;
  empfehlung: string;
  befunde: string;
  bemerkung: string;
  abgeschlossen_am: string | null;
  abschluss_anlass: string;
  abschluss_notiz: string;
  ist_abgeschlossen: boolean;
  ist_test: boolean;
  ist_eingeschraenkt: boolean;
  eingeschraenkt_am: string | null;
  /** Firmen der Akte (Kürzel, 11.10.2026) und ob die Einwilligung zum Austausch zwischen ihnen vorliegt */
  firmen?: string[];
  firmen_einwilligung?: boolean;
  /** nur bei abgeschlossenen Akten */
  aufbewahrung: Aufbewahrung | null;
  angelegt_am: string;
  angelegt_von_name: string | null;
  geaendert_am: string;
  kopf: {
    gewicht: { kg: number; am: string } | null;
    gewichtstrend: {
      prozent: number; von: string; bis: string; tage: number; warnung: boolean; vergleich_kg: number; aktuell_kg: number;
    } | null;
    bmi: number | null;
    katheter: string | null;
    versorger: string | null;
    ansprechpartner: string | null;
    ansprechpartner_telefon: string | null;
    nickelallergie: string;
    /** Erklärungen zum Datenschutz, nachgehalten wie die Nickelallergie */
    erklaerungen: { stand: Record<ErklaerungsArt, ErklaerungsStand>; pflicht: ErklaerungsArt[]; fehlt: ErklaerungsArt[] };
    datenschutz_anfragen: number;
    kein_katheter: boolean;
    kein_versorger: boolean;
    /** Bezugspersonen mit Schweigepflichtentbindung */
    auskunft: { id: number; name: string; beziehung: string | null; telefon: string }[];
    hausarzt: { id: number; name: string; praxis: string; telefon: string } | null;
    aktueller_plan: { id: number; gueltig_ab: string; kcal: number; laufzeit_h: number | null } | null;
    /** offener Entwurf eines Infusionsplans (Aktenkopf „Entwurf fortsetzen“, 08.10.2026) */
    plan_entwurf?: { id: number; erstellt_am: string } | null;
    /** „Kein Infusionsplan nötig“ bestätigt (Ergänzung zur Fehlerliste 02.10.2026) */
    kein_plan?: { grund: string; am: string | null; von: string | null } | null;
    naechster_termin: {
      id: number; art: string; titel: string; faellig_am: string; uhrzeit: string | null; ort: string | null; bei: string;
    } | null;
    versionen: Record<"diagnose" | "therapie" | "empfehlung" | "befunde" | "bemerkung", Versionskopf>;
    /** Hinweise wie in der Patientenliste, dazu fehlende Angaben (F186); ausgeblendete unter ``hinweise_stumm`` */
    hinweise?: { art: HinweisArt; text: string; stufe?: Kontaktstufe }[];
    hinweise_stumm?: HinweisArt[];
    /** Schnellerfassung (S02): Zeitpunkt des letzten gültigen Kontakts */
    letzter_kontakt: string | null;
    /** Merkliste der angemeldeten Person (S05) */
    gemerkt: boolean;
    zaehler: { kontakte: number; gewichte: number; dokumente: number; termine_offen: number; infusionsplaene: number;
      bezugspersonen: number; aerzte: number; erklaerungen: number;
      /** eigene Reiter seit 07.10.2026 (F121) */
      diagnosen: number; laborbefunde: number; bia_messungen: number; berichte: number;
      /** Medikamentenplan (Wunsch 11.10.2026): aktuell eingenommene Medikamente */
      medikamente?: number;
      /** Korrespondenz (14.10.2026): alle Schreiben der Akte */
      korrespondenz?: number;
      /** Fälle der Regeneration Clinic (26.10.2026): offene Behandlungsfälle */
      faelle?: number;
      /** eigene Reiter der RGC (21.11.2026): Eingriffe (nicht entfernte) und Dokumente je Kennung des Dokumenttyps */
      eingriffe?: number; dokumentarten?: Record<string, number>;
      /** Katheter-Historie (F196): erfasste Katheter ohne zurückgenommene */
      katheter?: number };
  } | null;
};

/** PDF zum Anhängen an die E-Mails der Schreiben (F174) */
export type Anlage = {
  id: number;
  name: string;
  beschreibung: string;
  dateiname: string;
  groesse: number;
  aktiv: boolean;
  reihenfolge: number;
  mitgeliefert: boolean;
  hochgeladen_am: string;
  hochgeladen_von: string | null;
};

/** Text der E-Mail eines Schreibens (F172), im Dialog anpassbar */
export type Mailtext = { an: string; betreff: string; text: string; dateiname: string };

export type Termin = {
  id: number;
  patient: number;
  patient_name: string;
  patient_ist_test: boolean;
  art: "praxistermin" | "rueckruf" | "wiedervorlage" | "sonstiges";
  ort: number | null;
  ort_name: string | null;
  faellig_am: string;
  uhrzeit: string | null;
  bei: string;
  titel: string;
  notiz: string;
  kontakt: number | null;
  erledigt_am: string | null;
  erledigt_von_name: string | null;
  angelegt_am: string;
  angelegt_von_name: string | null;
  /** Ausblenden mit „×“ im Kalender (F142): heute ausgeblendet, Frist oder „nicht mehr nötig“, Grund, wer und wann */
  ausgeblendet?: boolean;
  ausgeblendet_bis?: string | null;
  ausgeblendet_dauerhaft?: boolean;
  ausblende_grund?: string;
  ausgeblendet_am?: string | null;
  ausgeblendet_von_name?: string | null;
  /** Terminbestätigung (F185): wann zuletzt als PDF oder E-Mail erstellt (beim Verschieben wieder leer) */
  bestaetigung_am?: string | null;
  bestaetigung_von_name?: string | null;
  /** auf welchem Weg bestätigt: "" = PDF/E-Mail aus EPM, sonst telefonisch, persoenlich, anderweitig (11.10.2026) */
  bestaetigung_weg?: "" | "telefonisch" | "persoenlich" | "anderweitig";
  /** nur bei Praxisterminen: ``angebot`` = „Terminbestätigung schicken?“ anbieten bzw. „Bestätigung fehlt“ zeigen */
  bestaetigung?: { angebot: boolean; email: boolean; anrede: string } | null;
  /** Firma, in der erfasst (11.10.2026) */
  firma_kurz?: string | null;
};

export const TERMINARTEN: Record<string, string> = {
  praxistermin: "Praxistermin",
  rueckruf: "Rückruf",
  wiedervorlage: "Wiedervorlage",
  sonstiges: "Sonstiges",
};

export type Gewicht = {
  id: number;
  patient: number;
  gewicht_kg: number;
  gemessen_am: string;
  datum_ungenau: boolean;
  quelle: string;
  notiz: string;
  erfasst_am: string;
  erfasst_von_name: string | null;
  firma_kurz?: string | null;
};

export const GEWICHTSQUELLEN: Record<string, string> = {
  telefonisch: "Telefonisch (Patient)",
  ambulanz: "Ambulanz / Praxis",
  versorger: "Versorger",
  arztbrief: "Arztbrief",
  altsystem: "Altsystem",
};

export type Kontakt = {
  id: number;
  patient: number;
  zeitpunkt: string;
  art: number | null;
  art_name: string | null;
  text: string;
  erfasst_am: string;
  erfasst_von_name: string | null;
  storniert_am: string | null;
  storniert_von_name: string | null;
  storno_grund: string;
  termine: { id: number; art: string; faellig_am: string; uhrzeit: string | null; ort: string | null; erledigt: boolean }[];
  firma_kurz?: string | null;
};

export type Auswahlwert = { id: number; liste: string; wert: string; reihenfolge: number; aktiv: boolean;
  /** feste Kennung, an der ein Reiter hängt (z. B. „op_bericht“, RGC 21.11.2026); sonst leer */
  kennung?: string };

export type Praeparat = {
  id: number;
  kategorie: string;
  name: string;
  konzentration: string;
  einheit: string;
  /** kurzer Hinweis, z. B. „reines Taurolidin 2 %“ (F111) */
  hinweis: string;
  reihenfolge: number;
  aktiv: boolean;
  anzeige: string;
  in_plaenen: number;
};

export type Ansprechpartner = {
  id: number;
  versorger: number;
  name: string;
  zustaendigkeit: string;
  telefon: string;
  mobil: string;
  email: string;
  notiz: string;
  aktiv: boolean;
  patienten_anzahl: number;
};

export type Versorger = {
  id: number;
  name: string;
  strasse: string;
  plz: string;
  ort: string;
  telefon: string;
  fax: string;
  email: string;
  notiz: string;
  aktiv: boolean;
  ansprechpartner: Ansprechpartner[];
  patienten_anzahl: number;
};

/** Gemeinsame Ärzteliste (Festlegung 01.10.2026) */
export type Arzt = {
  id: number;
  name: string;
  praxis: string;
  fachrichtung: string;
  strasse: string;
  plz: string;
  ort: string;
  telefon: string;
  fax: string;
  email: string;
  notiz: string;
  aktiv: boolean;
  patienten_anzahl: number;
};

export const ARZTROLLEN: Record<string, string> = {
  hausarzt: "Hausarzt", facharzt: "Facharzt", ueberweisend: "Überweisend", klinik: "Klinik", sonstige: "Sonstige",
};

/** Arzt eines Patienten (Zuordnung mit Rolle) */
export type PatientArzt = {
  id: number;
  patient: number;
  arzt: number;
  arzt_daten: Omit<Arzt, "notiz" | "patienten_anzahl">;
  rolle: keyof typeof ARZTROLLEN;
  rolle_name: string;
  notiz: string;
  aktiv: boolean;
  angelegt_am: string;
  angelegt_von_name: string | null;
  firma_kurz?: string | null;
};

/** Bezugsperson (Mutter, Vater, Betreuer/in …) */
export type Bezugsperson = {
  id: number;
  patient: number;
  beziehung: number | null;
  beziehung_name: string | null;
  name: string;
  telefon: string;
  mobil: string;
  email: string;
  strasse: string;
  plz: string;
  ort: string;
  notiz: string;
  auskunft_erlaubt: boolean;
  aktiv: boolean;
  angelegt_am: string;
  angelegt_von_name: string | null;
  firma_kurz?: string | null;
};

export type Dokument = {
  id: number;
  patient: number;
  typ: number | null;
  typ_name: string | null;
  titel: string;
  datum: string | null;
  datum_quelle: "eingabe" | "pdf" | "exif" | "dateidatum";
  typ_geprueft: boolean;
  notiz: string;
  ausgeblendet: boolean;
  originalname: string;
  mime: string;
  groesse: number;
  sha256: string;
  herkunft: "upload" | "altsystem" | "system" | "scan";
  hochgeladen_am: string;
  hochgeladen_von_name: string | null;
  /** erkannter Text vorhanden (aus „Scans“, F163) – lesen über dokumente/{id}/text/ */
  hat_text?: boolean;
  /** „Text erkennen“ (F170): letzter Auftrag */
  erkennung?: { id: number; status: "wartet" | "laeuft" | "fertig" | "fehler"; schritt: string; fehler: string;
    angefordert_am: string; beendet_am: string | null; seiten: number | null } | null;
  text_erkennbar?: { moeglich: boolean; grund: string };
  firma_kurz?: string | null;
};

export type Plan = {
  id: number;
  patient: number;
  patient_name: string;
  status: "entwurf" | "aktuell" | "abgeloest";
  vorgaenger: number | null;
  gueltig_ab: string;
  basis_praeparat: number | null;
  basis_ml: number | null;
  glucose_praeparat: number | null;
  glucose_g: number | null;
  aminosaeuren_praeparat: number | null;
  aminosaeuren_g: number | null;
  lipide_praeparat: number | null;
  lipide_g: number | null;
  albumin_praeparat: number | null;
  albumin_ml: number | null;
  ca_mg_mmol: number | null;
  ca_mg_grenze_mmol: number | null;
  /** wie im Altsystem: Ca + Mg ≤ Gesamtvolumen ÷ 100 */
  ca_mg_stabil: boolean | null;
  natrium_mmol: number | null;
  kalium_mmol: number | null;
  phosphat_mmol: number | null;
  calcium_mmol: number | null;
  magnesium_mmol: number | null;
  spurenelemente: number | null;
  vitamine: number[];
  vitamine_namen: string[];
  kcal_manuell: number | null;
  mischbeutel_ml_manuell: number | null;
  gesamtvolumen_ml_manuell: number | null;
  kcal_berechnet: number;
  kcal: number;
  /** berechnet wie im Altsystem: Körpergewicht × 35 ml, bei Freigabe eingefroren */
  gesamtvolumen_ml: number | null;
  volumen_gewicht_kg: number | null;
  /** Gesamtvolumen wie auf der alten PDF: Mischbeutel + Zusatzvolumen (Basislösung) */
  volumen_summe_ml: number | null;
  laufzeit_h: number | null;
  /** Gesamtvolumen ÷ Laufzeit */
  rate_ml_h: number | null;
  /** Infusionstage je Beutelart (F110): PE (Mischbeutel), Zusatzvolumen, infusionsfreie Tage */
  tage_pro_woche: number | null;
  zusatz_tage_pro_woche: number | null;
  freie_tage_pro_woche: number | null;
  katheterschutz: number | null;
  pantozol_stufe: number;
  pantozol_tage: number | null;
  bemerkung: string;
  positionen: {
    id?: number; praeparat: number; praeparat_name?: string; kategorie?: string; menge: number | null; einheit: string;
    haeufigkeit: string; bemerkung: string; reihenfolge?: number;
  }[];
  geaenderte_felder: string[];
  erstellt_am: string;
  erstellt_von_name: string | null;
  freigegeben_am: string | null;
  freigegeben_von_name: string | null;
  /** Freigabe außerhalb von EPM (z. B. per E-Mail): Weg, Datum, wer den Plan im System abgeschlossen hat, Nachweis */
  freigabe_weg: "" | "system" | "email" | "telefon" | "persoenlich" | "schriftlich";
  freigabe_weg_name: string;
  freigabe_datum: string | null;
  abgeschlossen_von_name: string | null;
  freigabe_nachweis: number | null;
  freigabevermerk: string | null;
  /** aus dem Altsystem übernommene Pläne: ohne Freigabe im Sinne des EPM und ohne gespeicherte PDF */
  herkunft: "epm" | "altsystem";
  pdf_datei: string;
  pdf_sha256: string;
  vorlage_version: number | null;
  firma_kurz?: string | null;
};

/** Weg der Freigabe eines Plans (im System durch den Mediziner selbst oder außerhalb von EPM) */
export const FREIGABEWEGE: Record<string, string> = {
  system: "im System", email: "per E-Mail", telefon: "telefonisch", persoenlich: "persönlich", schriftlich: "schriftlich",
};

export type Vergleich = {
  /** der tatsächlich verglichene Plan (Name aus der Zeit, als immer mit dem Vorgänger verglichen wurde) */
  vorgaenger: { id: number; gueltig_ab: string; status: string } | null;
  zeilen: { schluessel: string; wert: string; vorher: string | null; jetzt: string | null; geaendert: boolean }[];
  anzahl_geaendert: number;
  /** Festlegung 16.10.2026: Standard ist der letzte freigegebene Plan davor, wählbar ist jeder andere Plan des Patienten.
   *  grund: gewaehlt (über ?mit=), letzter_freigegebener (Standard), vorgaenger (Rückfall ohne freigegebenen Plan) */
  vergleich_mit: { id: number; gueltig_ab: string; status: Plan["status"]; text: string;
    grund: "gewaehlt" | "letzter_freigegebener" | "vorgaenger" } | null;
  /** Plan, mit dem ohne Auswahl verglichen wird (null: es gibt keinen) */
  standard_id: number | null;
  /** wählbare Pläne desselben Patienten (ohne den Plan selbst), neueste zuerst */
  auswahl: { id: number; gueltig_ab: string; status: Plan["status"] }[];
};

export type Verlaufseintrag = {
  objekt_id: number;
  art: string;
  zeitpunkt: string;
  person: string | null;
  person_id: number | null;
  grund: string | null;
  bereich: string;
  aktion: string;
  aenderungen: { feld: string; alt: string; neu: string }[];
};

export type Benutzer = {
  id: number;
  username: string;
  titel: string;
  first_name: string;
  last_name: string;
  kuerzel: string | null;
  funktion: string;
  email: string;
  rolle: string;
  /** Rolle je Firma (11.10.2026): {"dskm": "mediziner", "rg": "keine"}; die der Hauptfirma ist ``rolle`` */
  firmenrollen?: Record<string, string>;
  /** darf die angemeldete Admin-Person das Konto kontoweit verwalten (sperren, Einmal-Passwort, Kontodaten)? Nur, wer in
   *  jeder Firma mit Rolle der Person Admin ist (Festlegung 11.10.2026); fehlt bei älteren Antworten → erlaubt */
  verwaltbar?: boolean;
  ist_test: boolean;
  is_active: boolean;
  nur_historisch: boolean;
  anzeigename: string;
  zweiter_faktor: boolean;
  zweiter_faktor_pflicht: boolean;
  /** womit bestätigt werden kann (Festlegung 08.10.2026): Code aus der App und/oder Passkey */
  authenticator?: boolean;
  passkey?: boolean;
  /** Testbenutzer ausgeblendet (gesperrt, aus allen Listen) – Festlegung 03.10.2026 */
  ausgeblendet_am?: string | null;
  muss_kennwort_aendern: boolean;
  einmal_kennwort_gueltig_bis: string | null;
  gesperrt_am: string | null;
  sperrgrund: string;
  fehlversuche: number;
  last_login: string | null;
  date_joined: string;
};

export type Systemereignis = {
  id: number;
  zeitpunkt: string;
  art: string;
  art_name: string;
  gruppe: string;
  gruppe_name: string;
  beschreibung: string;
  benutzer: number | null;
  person: string;
  benutzername: string;
  objekt: string;
  details: Record<string, unknown>;
  ip: string | null;
  geraet: string;
};

/** Zahlen und Texte; ``pflicht_erklaerungen`` ist die einzige Liste (siehe Vorlagen › Grenzwerte) */
export type Einstellungen = Record<string, number | string>;


// ================================================================= Wünsche aus der Praxis (06.10.2026)
export const VERSICHERUNGSARTEN: Record<string, string> = {
  "": "nicht erfasst",
  gkv: "GKV (gesetzlich)",
  pkv: "PKV (privat)",
  selbstzahler: "Selbstzahler",
  sonstige: "Sonstige",
};

const VERSICHERUNG_KURZ: Record<string, string> = { gkv: "GKV", pkv: "PKV", selbstzahler: "Selbstzahler", sonstige: "Sonstige" };

/** „PKV (privat) mit Beihilfe, stationäre Zusatzversicherung“ – wie Patient.versicherungsart_text() im Backend */
export function versicherungsartText(p: { versicherungsart: string; beihilfe?: boolean; zusatz_stationaer?: boolean }, kurz = false): string {
  let text = p.versicherungsart ? (kurz ? VERSICHERUNG_KURZ : VERSICHERUNGSARTEN)[p.versicherungsart] ?? "" : "";
  if (p.beihilfe) text = text ? `${text} mit Beihilfe` : "Beihilfe";
  if (p.zusatz_stationaer) text = text ? `${text}, ${kurz ? "stat. Zusatz" : "stationäre Zusatzversicherung"}` : "Stationäre Zusatzversicherung";
  return text;
}

/** Zusatzkennzeichen der Diagnose: G gesichert, V Verdacht, Z Zustand nach, A Ausschluss (F117) */
export const DIAGNOSE_KENNZEICHEN: Record<string, string> = {
  G: "G – gesichert",
  V: "V – Verdacht auf",
  Z: "Z – Zustand nach",
  A: "A – Ausschluss von",
};

export type Diagnose = {
  id: number;
  patient: number;
  bezeichnung: string;
  icd_code: string;
  kennzeichen: "G" | "V" | "Z" | "A";
  kennzeichen_name: string;
  anzeige: string;
  seit: string | null;
  notiz: string;
  reihenfolge: number;
  aktiv: boolean;
  beendet_am: string | null;
  angelegt_am: string;
  angelegt_von_name: string | null;
  firma_kurz?: string | null;
};

/** Dokumenttypen mit eigenem Reiter (RGC, 21.11.2026): Kennung → Name im Reiter und im Text */
export const DOKUMENT_REITER: Record<string, { reiter: string; einzahl: string; mehrzahl: string; knopf: string }> = {
  op_bericht: { reiter: "OP-Berichte", einzahl: "OP-Bericht", mehrzahl: "OP-Berichte", knopf: "Neuer OP-Bericht" },
  radiologie: { reiter: "Röntgen", einzahl: "Röntgen- bzw. radiologischer Befund", mehrzahl: "Röntgen- und radiologische Befunde",
    knopf: "Neuer Röntgenbefund" },
  ueberweisung: { reiter: "Überweisungen", einzahl: "Überweisung", mehrzahl: "Überweisungen", knopf: "Neue Überweisung" },
  einweisung: { reiter: "Einweisungen", einzahl: "stationäre Einweisung", mehrzahl: "stationäre Einweisungen", knopf: "Neue Einweisung" },
};

/** Ablauf eines Eingriffs (RGC, 21.11.2026); ab „genehmigt“ steht die Diagnose in der Diagnoseliste */
export const EINGRIFF_STATUS: Record<Eingriff["status"], string> = {
  beantragt: "beantragt",
  genehmigt: "genehmigt",
  durchgefuehrt: "durchgeführt",
  abgelehnt: "abgelehnt",
};

/** Durchgeführte Therapie oder Operation mit OPS- und ICD-Code (RGC, 21.11.2026) */
export type Eingriff = {
  id: number;
  patient: number;
  art: "operation" | "therapie";
  art_name: string;
  bezeichnung: string;
  ops_codes: string;
  icd_code: string;
  diagnose_bezeichnung: string;
  kennzeichen: "G" | "V" | "Z" | "A";
  kennzeichen_name: string;
  status: "beantragt" | "genehmigt" | "durchgefuehrt" | "abgelehnt";
  status_name: string;
  datum: string | null;
  genehmigt_am: string | null;
  genehmigung: string;
  notiz: string;
  diagnose: number | null;
  diagnose_anzeige: string | null;
  dokument: number | null;
  dokument_titel: string | null;
  aktiv: boolean;
  angelegt_am: string;
  angelegt_von_name: string | null;
  firma_kurz?: string | null;
};

/** Medikament im Medikamentenplan (Wunsch 11.10.2026), aufgebaut wie der bundeseinheitliche Medikationsplan */
export type Medikament = {
  id: number;
  patient: number;
  wirkstoff: string;
  handelsname: string;
  staerke: string;
  darreichungsform: string;
  morgens: string;
  mittags: string;
  abends: string;
  nachts: string;
  /** wenn das Schema nicht passt, z. B. „1× wöchentlich montags“ */
  dosierung_frei: string;
  einheit: string;
  bedarf: boolean;
  hinweise: string;
  grund: string;
  seit: string | null;
  aktiv: boolean;
  abgesetzt_am: string | null;
  absetzgrund: string;
  reihenfolge: number;
  /** „1 – 0 – 1 – 0“, leer bei nur freier Dosierung */
  schema: string;
  /** Schema und freie Dosierung in einer Zeile */
  dosierung: string;
  angelegt_am: string;
  angelegt_von_name: string | null;
  firma_kurz?: string | null;
};

/** Komplikation an einem Katheter (Katheter-Historie, F196) */
export type KatheterKomplikation = {
  id: number;
  patient: number;
  katheter: number;
  datum: string;
  /** Auswahlwert der Liste „katheter_komplikation“ */
  art: number;
  art_name: string | null;
  /** zählt für die Kennzahl „Infektionen je 1000 Kathetertage“ */
  ist_infektion: boolean;
  notiz: string;
  /** false = als falsch erfasst zurückgenommen */
  aktiv: boolean;
  angelegt_am: string;
  angelegt_von_name: string | null;
  firma_kurz?: string | null;
};

/** Katheter der Katheter-Historie (F196, 15.10.2026) */
export type Katheter = {
  id: number;
  patient: number;
  /** Auswahlwert der Liste „katheter“ (wie Patient.katheter) */
  typ: number;
  typ_name: string | null;
  /** Lage/Zugang, z. B. „V. subclavia rechts“ */
  lage: string;
  anlage_am: string;
  entfernt_am: string | null;
  /** Auswahlwert der Liste „katheter_entfernung“ */
  entfernungsgrund: number | null;
  entfernungsgrund_name: string | null;
  notiz: string;
  /** false = als falsch erfasst zurückgenommen */
  aktiv: boolean;
  /** noch nicht entfernt */
  liegt: boolean;
  liegedauer_tage: number | null;
  komplikationen: KatheterKomplikation[];
  angelegt_am: string;
  angelegt_von_name: string | null;
  firma_kurz?: string | null;
  /** nur in der Antwort auf POST: Typ in die Kerndaten (Patient.katheter) übernommen (Festlegung 16.10.2026) */
  kerndaten_aktualisiert?: boolean;
  /** nur in der Antwort auf POST, z. B. „Vorheriger Katheter noch nicht als entfernt eingetragen“ */
  hinweise?: string[];
};

/** GET /api/katheter/kennzahlen/?patient=ID */
export type KatheterKennzahlen = {
  aktuell: { id: number; typ: string; lage: string; anlage_am: string; liegedauer_tage: number | null } | null;
  /** Anzahl noch liegender Katheter */
  offen: number;
  anzahl: number;
  kathetertage: number;
  infektionen: number;
  /** Infektionen je 1000 Kathetertage; null ohne Kathetertage */
  infektionen_je_1000: number | string | null;
  /** Kerndaten nennen einen Katheter, die Historie ist leer → „Anlagedatum nicht erfasst – bitte nachtragen“ */
  anlagedatum_fehlt: boolean;
  kerndaten_typ: string | null;
  kerndaten_typ_id: number | null;
  hinweise: string[];
};

/** Vorschläge für Darreichungsform und Einheit (Freitext bleibt erlaubt) */
export const DARREICHUNGSFORMEN = ["Tablette", "Filmtablette", "Kapsel", "Brausetablette", "Tropfen", "Saft", "Pulver",
  "Injektion", "Infusion", "Pflaster", "Spray", "Zäpfchen", "Salbe"];
export const MEDIKAMENT_EINHEITEN = ["Stück", "ml", "Tropfen", "IE", "Hub", "Beutel", "mg", "g"];

/** Schritt im Verlauf der Therapie (Wunsch 10.10.2026) */
export type Therapieschritt = {
  id: number; patient: number; datum: string; text: string; aktiv: boolean; angelegt_am: string; angelegt_von_name: string | null;
  firma_kurz?: string | null;
};

export type Diagnosevorlage = { id: number; icd_code: string; bezeichnung: string; aktiv: boolean; anzeige: string };
/** OPS-Liste (RGC, 21.11.2026): wächst beim Eintragen von Eingriffen */
export type Opsvorlage = { id: number; ops_code: string; bezeichnung: string; aktiv: boolean; anzeige: string };

export const LABORGRUPPEN: Record<string, string> = {
  transaminasen: "Transaminasen",
  niere: "Nierenwerte",
  eisen: "Eisenhaushalt",
  eiweiss_fett: "Eiweiß- und Fettstoffwechsel",
  elektrolyte: "Elektrolyte",
  spurenelemente: "Spurenelemente",
  haematologie: "Hämatologie",
  vitamine: "Vitamine",
  knochen: "Knochenstoffwechsel",
  pankreas: "Pankreasenzyme",
  diabetes: "Blutzucker / Diabetes",
  schilddruese: "Schilddrüse",
  tumormarker: "Tumormarker",
  genetik: "Genetische Parameter",
  // weitere Gruppen für die Parameter der RGC-Laboranforderungen (Dreisprachigkeit, 18.11.2026)
  gerinnung: "Gerinnung",
  hormone: "Hormone",
  immunologie: "Immunologie und Autoantikörper",
  allergologie: "Allergologie und Mastzellen",
  urin_stuhl: "Urin und Stuhl",
  sonstiges: "Weitere Parameter",
};

export type Laborparameter = {
  id: number;
  gruppe: string;
  gruppe_name: string;
  /** deutscher Name; Englisch und Lettisch daneben (leer = keine Übersetzung) */
  name: string;
  name_en?: string;
  name_lv?: string;
  kurzname: string;
  einheit: string;
  referenz_von: number | null;
  referenz_bis: number | null;
  reihenfolge: number;
  aktiv: boolean;
  in_befunden: number;
  /** weitere Schreibweisen für die Werterkennung in „Scans“ (F166), durch Komma getrennt */
  suchbegriffe?: string;
};

export type Laborwert = {
  id?: number;
  parameter: number | null;
  freitext_name: string;
  bezeichnung?: string;
  wert: number | string | null;
  wert_text: string;
  anzeige_wert?: string;
  einheit: string;
  referenz_von: number | null;
  referenz_bis: number | null;
  ausserhalb?: "hoch" | "niedrig" | null;
  bemerkung: string;
  reihenfolge?: number;
  gruppe?: string | null;
  gruppe_name?: string | null;
};

export type Laborbefund = {
  id: number;
  patient: number;
  patient_name?: string;
  abgenommen_am: string;
  labor: string;
  beurteilung: string;
  dokument: number | null;
  werte: Laborwert[];
  anzahl_werte: number;
  erfasst_am: string;
  erfasst_von_name: string | null;
  firma_kurz?: string | null;
};

export type BiaMessung = {
  id: number;
  patient: number;
  gemessen_am: string;
  gewicht_kg: number | null;
  bcm_kg: number | null;
  fettmasse_kg: number | null;
  ecw_prozent: number | null;
  koerperwasser_l: number | null;
  bmi: number | null;
  phasenwinkel_grad: number | null;
  bmi_berechnet: number | null;
  magermasse_kg: number | null;
  beurteilung: string;
  dokument: number | null;
  gewichtsmessung: number | null;
  erfasst_am: string;
  erfasst_von_name: string | null;
  firma_kurz?: string | null;
};

/** Schreiben im Reiter „Korrespondenz“ (14.10.2026): Entwurf → freigegeben → versendet */
export type Korrespondenzschreiben = {
  id: number;
  patient: number;
  status: "entwurf" | "freigegeben" | "versendet";
  status_name: string;
  /** Schlüssel der Dokumentvorlage (feste Schreiben oder „eigen-…“) */
  vorlage: string;
  vorlage_name: string;
  vorlage_version: number | null;
  titel: string;
  empfaenger: string;
  text: string;
  termin: number | null;
  termin_text: string | null;
  optionen: { attest?: boolean; tage?: number };
  kopie_von: number | null;
  erstellt_am: string;
  erstellt_von_name: string | null;
  freigegeben_am: string | null;
  freigegeben_von_name: string | null;
  freigabevermerk: string | null;
  dokument: number | null;
  pdf_sha256: string;
  versendet_am: string | null;
  versandweg: "" | "post" | "email" | "fax" | "persoenlich" | "portal" | "sonstiges";
  versandweg_name: string;
  versand_notiz: string;
  versendet_von_name: string | null;
  versand_erfasst_am: string | null;
  firma_kurz?: string | null;
};

export const VERSANDWEGE: Record<Exclude<Korrespondenzschreiben["versandweg"], "">, string> = {
  post: "Post", email: "E-Mail", fax: "Fax", persoenlich: "persönlich übergeben", portal: "Portal", sonstiges: "anderer Weg",
};

export type Bericht = {
  id: number;
  patient: number;
  patient_name?: string;
  status: "entwurf" | "freigegeben";
  status_name: string;
  art: number | null;
  art_name: string | null;
  titel: string;
  datum: string;
  empfaenger: string;
  inhalt: string;
  erstellt_am: string;
  erstellt_von_name: string | null;
  freigegeben_am: string | null;
  freigegeben_von_name: string | null;
  freigabevermerk: string | null;
  dokument: number | null;
  pdf_sha256: string;
  vorlage_version: number | null;
  firma_kurz?: string | null;
};

// ================================================================= Diktate (23.10.2026)
/** Wort der Abschrift: [Text mit führendem Leerzeichen, von ms, bis ms, Sicherheit 0–1] */
export type DiktatWort = [string, number, number, number];
export type Diktat = {
  id: number;
  /** null: noch keinem Patienten zugeordnet (Eingang unter „Diktate“) */
  patient: number | null;
  patient_name: string | null;
  patient_nummer: number | null;
  bericht: number | null;
  bericht_titel: string | null;
  bericht_status: "entwurf" | "freigegeben" | null;
  zweck: "bericht" | "plan";
  status: "wartet" | "laeuft" | "fertig" | "fehler";
  status_name: string;
  wann: "sofort" | "nachts";
  uebergabe: "selbst" | "sekretariat";
  dauer_s: number;
  text?: string;
  woerter?: DiktatWort[];
  unsicher: number;
  modell: string;
  rechenzeit_s: number | null;
  schritt: string;
  fehler: string;
  erstellt_am: string;
  erstellt_von_name: string | null;
  abgeschrieben_am: string | null;
  uebernommen_am: string | null;
  uebernommen_von_name: string | null;
  audio: boolean;
};
export type DiktatStand = { bereit: boolean; grund: string; dienst_laeuft: boolean; wartend: number; offen?: number };


// ================================================================= Hinweise stummschalten (07.10.2026, F119)
export type HinweisArt = "gewicht" | "plan" | "ohne_plan" | "versorger" | "kontakt" | "labor" | "bia"
  // fehlende Angaben (F186)
  | "hausarzt" | "telefon" | "gewicht_fehlt" | "diagnose" | "termin_ort"
  // wegklickbar wie die übrigen (Wunsch 11.10.2026)
  | "nickelallergie";

/** Fristen, die beim Wegklicken zur Wahl stehen; „nicht mehr nötig“ ist die vierte Möglichkeit */
export const RUHE_FRISTEN = [3, 6, 12] as const;

export type Hinweisruhe = {
  id: number;
  art: HinweisArt;
  art_name: string;
  /** leer = nicht mehr nötig, bis jemand es zurücknimmt */
  bis: string | null;
  grund: string;
  laeuft: boolean;
  gesetzt_am: string;
  gesetzt_von_name: string | null;
  aufgehoben_am: string | null;
  aufgehoben_von_name: string | null;
};

// ================================================================= Scans (F160 ff.)
/** Wort der Erkennung: Text, x, y, Breite, Höhe (Pixel der aufbereiteten Seite), Sicherheit 0–1, andere Lesart */
export type ScanWort = [string, number, number, number, number, number, string?];
export type ScanStueck = { q: "p" | "t" | "m" | "d"; w: ScanWort[] };
export type ScanErgebnis = {
  breite: number; hoehe: number; verfahren?: string[]; reihen: ScanStueck[][];
  zeit?: Record<string, number | null> | number; bereiche?: number[][];
};
export type SeitenEinstellungen = {
  ecken: "auto" | "aus" | number[][];
  glaetten: "auto" | "ein" | "aus";
  drehung: 0 | 90 | 180 | 270 | null;
  schraeglage: "auto" | "aus" | number;
  schatten: boolean;
  modus: "graustufen" | "farbe" | "sw";
  kontrast: number;
  helligkeit: number;
  textebene?: boolean;
};
export type ScanSeite = {
  id: number; nr: number; status: "wartet" | "fertig" | "fehler"; fehler: string;
  roh_breite: number; roh_hoehe: number; herkunft: "pdf" | "bild"; kamera: boolean;
  einstellungen: Partial<SeitenEinstellungen>;
  info: { ecken?: number[][]; ecken_quelle?: "auto" | "hand"; foto?: boolean; drehung?: number; drehung_quelle?: string;
    schraeglage?: number; geglaettet?: boolean; textebene?: boolean; skala?: number; entrauscht?: number;
    texthoehe?: number | null;
    /** nach Abbrüchen des Dienstes sparsamer erkannt: 1 = ohne Glätten, kleinere Zeilensuche; 2 = nur Tesseract */
    sparstufe?: number };
  auftrag: { art: "seite" | "bereich"; box?: number[]; staerke?: number } | null;
  breite: number; hoehe: number; ergebnis: ScanErgebnis | Record<string, never>; text: string;
  sicherheit: number | null; unsicher: number; erkannt_am: string | null; textebene_vorhanden: boolean;
};
export type ScanLaborwert = {
  /** „gelernt“: aus Korrekturen beim Übernehmen gelernt, sicher; „gelernt_vorschlag“: erst einmal bestätigt (F182) */
  parameter: number | null; parameter_name: string | null; erkannt_als: string;
  zuordnung: "genau" | "aehnlich" | "frei" | "gelernt" | "gelernt_vorschlag";
  freitext_name: string; wert: string | null; wert_text: string; einheit: string; einheit_gelesen: string;
  referenz_von: string | null; referenz_bis: string | null; markierung: string; seite: number; box: number[] | null;
  zeile: string; sicherheit: number; hinweise: string[]; vorschlag: boolean;
  umrechnung?: { von: string; faktor: string; wert_gelesen: string };
  wert_x?: number; wert_zeichen?: number;
  /** F189: aus einem markierten Bereich gelesen; „Falsch erkannt“ angemerkt (Grund) */
  bereich?: number[] | null; verworfen?: string;
};
export type ScanBiaWert = { wert: string; einheit: string; erkannt_als: string; seite: number; box: number[] | null;
  sicherheit: number; vorschlag: boolean; hinweise?: string[]; zuordnung?: "gelernt" | "gelernt_vorschlag";
  verworfen?: string };
export type ScanDiagnose = { bezeichnung: string; icd_code: string; kennzeichen: "G" | "V" | "Z" | "A"; zeile: string;
  seite: number; box: number[] | null; sicherheit: number; vorschlag: boolean; erkannt_als?: string;
  hinweise?: string[]; zuordnung?: "gelernt" | "gelernt_vorschlag" | "liste" | "liste_vorschlag";
  /** im Brief ohne ICD-Code (Freitext unter „Diagnosen:“); Code aus Gelerntem oder Diagnoseliste, sonst leer */
  freitext?: boolean;
  /** gelernte Korrektur, erst einmal bestätigt: zum Übernehmen angeboten (F182) */
  gelernt?: { bezeichnung: string; icd_code: string }; verworfen?: string };
export type ScanAuswertung = {
  arten?: ("labor" | "bia" | "arztbrief")[];
  datum?: string | null; datum_quelle?: string;
  labor?: { name: string; werte: ScanLaborwert[] };
  bia?: { werte: Partial<Record<"gewicht_kg" | "bcm_kg" | "fettmasse_kg" | "ecw_prozent" | "koerperwasser_l" | "bmi" | "phasenwinkel_grad", ScanBiaWert>>;
    weitere: { name: string; wert: string; einheit: string; seite: number; box: number[] | null }[] };
  diagnosen?: ScanDiagnose[];
  abschnitte?: Partial<Record<"diagnosen" | "anamnese" | "befund" | "therapie" | "verlauf" | "procedere", string>>;
  originale?: { name: string; mime: string }[];
};
export type ScanVorschlag = { id: number; nummer: number; name: string; geburtsdatum: string | null; ist_test: boolean;
  abgeschlossen: boolean; punkte: number; grund: string;
  /** F183: „sicher“ = Name und Geburtsdatum erkannt; „unsicher“ nur als Hinweis */
  stufe?: "sicher" | "wahrscheinlich" | "unsicher"; nachname?: string; vorname?: string };
export type ScanZeile = {
  id: number; titel: string; originalname: string; mime: string; groesse: number;
  status: "wartet" | "laeuft" | "fertig" | "fehler"; fortschritt: number; schritt: string; fehler: string;
  hochgeladen_am: string; hochgeladen_von_name: string | null; eigener: boolean; ist_test: boolean;
  laeuft_ab_am: string; hoechst_bis: string; verlaengerbar: boolean; verlaengert_anzahl: number; seiten_anzahl: number;
  vorschau: string | null; sicherheit: number | null; unsicher: number; arten: string[]; dokumentdatum: string | null;
  verfahren: string[]; belegt: number; erkannt_am: string | null; dauer_s: number | null;
  /** Arbeitskopie eines Dokuments der Akte („Werte übernehmen“, F171) */
  quelle?: { dokument: number; titel: string; patient: { id: number; nummer: number; nachname: string; vorname: string;
    geburtsdatum: string | null; ist_test: boolean } } | null;
};
export type Scan = ScanZeile & { text: string; seiten: ScanSeite[]; auswertung: ScanAuswertung; vorschlaege?: ScanVorschlag[] };
export type ScansStand = {
  offen: number; laufend: number; in_arbeit: number; wartend: number; abbrueche: number; fehler: number; gesamt: number; laeuft_bald_ab: number; belegt: number; grenze: number;
  prozent: number; anzahl_grenze: number; anzahl_alle: number; frist_tage: number; hoechst_tage: number;
  verlaengerung_tage: number; max_mb: number; max_seiten: number; upload_max_mb: number;
  /** läuft der OCR-Dienst (Lebenszeichen jünger als drei Minuten)? null = noch nie gelaufen */
  dienst_laeuft?: boolean | null;
  verfahren?: { tesseract: { bereit: boolean; text: string }; ocrmypdf?: { bereit: boolean; text: string }; paddle: { bereit: boolean; glaetten: boolean; text: string; sparsam?: boolean; speicher_mb?: number | null } };
  dienst?: { gestartet: string; lebenszeichen: string; laeuft: boolean; bearbeitet: number; threads: string;
    /** Speicher des Containers „ocr“ in Bytes (cgroup v2), Höchststand seit dem Start */
    speicher?: { belegt: number; hoechst: number | null; grenze: number | null } | null } | null;
};

// ====================================================================== Fälle und Abrechnung (RGC, 26.10.2026)
/** Zahlen aus Decimal-Feldern kommen als JSON-Zahl; zur Sicherheit auch als Text zulassen */
export type Dezimal = number | string;

export type FallDokumentArt = "op_bericht" | "entlassbrief" | "konsil" | "rechnung" | "storno" | "vorlage";
export type FallDokumentStatus = "entwurf" | "erzeugt" | "final";
export type FinalWeg = "signatur" | "signatur_extern" | "scan" | "finalisiert";

export type Fall = {
  id: number;
  patient: number;
  nummer: string;
  status: "offen" | "abgeschlossen";
  status_name: string;
  titel: string;
  kostentraegertyp: number;
  kostentraegertyp_name: string;
  kostentraeger: string;
  land: string;
  versichertennummer: string;
  aktenzeichen: string;
  kooperationspartner: number | null;
  kooperationspartner_name: string | null;
  rechnungsempfaenger: string;
  sprache: "de" | "lv" | "en";
  fachbereich: "" | "orthopaedie" | "hno" | "adipositas" | "sonstige";
  aufnahme: string | null;
  entlassung: string | null;
  op_datum: string | null;
  eingriff: string;
  diagnose: string;
  behandelnder_arzt: number | null;
  behandelnder_arzt_name: string | null;
  operateur: string;
  assistenz: string;
  anaesthesie: string;
  op_indikation: string;
  op_verlauf: string;
  op_befund: string;
  entlass_verlauf: string;
  entlass_befunde: string;
  entlass_medikation: string;
  entlass_empfehlung: string;
  konsil_empfaenger: string;
  konsil_fragestellung: string;
  konsil_befund: string;
  konsil_beurteilung: string;
  bemerkung: string;
  erstellt_am: string;
  erstellt_von_name: string | null;
  dokumente_stand: { entwurf: number; erzeugt: number; final: number };
  firma_kurz?: string | null;
};

export type DokumentFassung = {
  id: number;
  nummer: number;
  art: string;
  art_name: string;
  final: boolean;
  sha256: string;
  vorlage: string;
  vorlage_version: number | null;
  grund: string;
  erzeugt_am: string;
  erzeugt_von_name: string | null;
  mime: string;
};

export type FallDokument = {
  id: number;
  patient: number;
  fall: number;
  art: FallDokumentArt;
  art_name: string;
  vorlage: string;
  titel: string;
  status: FallDokumentStatus;
  status_name: string;
  aus_paket: boolean;
  freitext: string;
  rechnungsnummer: string | null;
  rechnungsdatum: string | null;
  zahlungsziel_tage: number;
  storno_zu: number | null;
  storniert_am: string | null;
  storniert_von_name: string | null;
  storno_grund: string;
  stornorechnung: number | null;
  unterzeichner: number | null;
  unterzeichner_name: string | null;
  final_weg: FinalWeg | "";
  final_weg_name: string;
  final_am: string | null;
  final_von_name: string | null;
  erstellt_am: string;
  versionen_anzahl: number;
  letzte_version: DokumentFassung | null;
  veraltet: boolean;
  summe: string | null;
  hat_docx: boolean;
};

export type Rechnungsposition = {
  id: number;
  dokument: number;
  reihenfolge: number;
  leistung: number | null;
  code: string;
  text: string;
  datum: string | null;
  menge: Dezimal;
  einheit: string;
  einzelpreis: Dezimal;
  ust_satz: Dezimal;
  betrag: Dezimal;
};

export type Leistung = {
  id: number;
  code: string;
  bezeichnung: string;
  bezeichnung_lv: string;
  bezeichnung_en: string;
  gruppe: string;
  einheit: string;
  preis: Dezimal;
  ust_satz: Dezimal;
  aktiv: boolean;
};

export type Kostentraegertyp = {
  id: number;
  kuerzel: string;
  name: string;
  land: string;
  beschreibung: string;
  paket: string[];
  reihenfolge: number;
  aktiv: boolean;
};

/** Was in ein Dokumentenpaket darf (``/kostentraegertypen/optionen/``) */
export type PaketOption = { wert: string; name: string; gruppe: string };

export type Kooperationspartner = {
  id: number;
  name: string;
  kurzname: string;
  anschrift: string;
  kontakt: string;
  aktiv: boolean;
};

export type Unterzeichner = {
  id: number;
  name: string;
  funktion: string;
  benutzer: number | null;
  benutzer_name: string | null;
  hat_zertifikat: boolean;
  zertifikat_info: string;
  zertifikat_bis: string | null;
  reihenfolge: number;
  aktiv: boolean;
};

export const FALL_SPRACHEN: Record<Fall["sprache"], string> = { de: "Deutsch", lv: "Lettisch", en: "Englisch" };
export const FACHBEREICHE: Record<Fall["fachbereich"], string> = {
  "": "—", orthopaedie: "Orthopädie / Traumatologie", hno: "HNO", adipositas: "Adipositas und Stoffwechselerkrankungen",
  sonstige: "anderer Fachbereich",
};
export const FINAL_WEGE: Record<FinalWeg, { name: string; text: string }> = {
  signatur: { name: "Elektronisch signieren (EPM)", text: "Mit dem eigenen Zertifikat und dessen Kennwort. Nur die unterschriftsberechtigte Person selbst." },
  signatur_extern: { name: "Extern signierte PDF hochladen", text: "Die PDF wurde außerhalb von EPM signiert, z. B. qualifiziert." },
  scan: { name: "Scan der Papierunterschrift hochladen", text: "Ausgedruckt, von Hand unterschrieben und eingescannt (PDF, JPG oder PNG)." },
  finalisiert: { name: "Ohne Unterschrift finalisieren", text: "Die zuletzt erzeugte PDF gilt als endgültig." },
};

/** Statistik (F197, ``GET /api/statistik/``): nur geschützte Werte – 1 bis 4 Fälle als „< 5“ (``wert`` null), im
 *  Bestand bei einer solchen Zelle alles auf volle 5 gerundet („≈“, ``status`` „gerundet“). */
export type StatistikZelle = { wert: number | null; anzeige: string; status: "exakt" | "klein" | "gerundet" };
export type StatistikZeitraum = { art: "jahr" | "quartal" | "frei"; von: string; bis: string; ende: string; stichtag: string;
  titel: string; laufend: boolean };
export type StatistikKennzahl = "aktiv" | "betreut" | "neuaufnahmen" | "abgeschlossen" | "kontakte" | "plaene_erstellt"
  | "plaene_freigegeben";
export type StatistikVerteilung = "abschlussanlass" | "versorger" | "altersgruppen" | "katheter";
export type StatistikWerte = {
  kennzahlen: Record<StatistikKennzahl, StatistikZelle>;
  verteilungen: Record<StatistikVerteilung, { schluessel: string; text: string; zelle: StatistikZelle }[]>;
  gerundet: boolean;
};
export type Statistik = {
  firma: { kuerzel: string; name: string; kurzname: string } | null;
  zeitraum: StatistikZeitraum;
  vergleich: StatistikZeitraum;
  werte: StatistikWerte;
  vorher: StatistikWerte;
  kennzahlen: { schluessel: StatistikKennzahl; text: string }[];
  verteilungen: { schluessel: StatistikVerteilung; text: string }[];
  regel: string;
  hinweise: string[];
  erstellt_am: string;
};
