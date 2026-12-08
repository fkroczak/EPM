/**
 * Typen und kleine Hilfen der Systemverwaltung (GET /api/system/uebersicht/ und Aufträge), gemeinsam für
 * Administration › System, die Ampeln und die Kacheln der Startseite. Ohne React-Bausteine, damit die Startseite
 * beim Nachladen nicht die Admin-Seiten mitzieht.
 */
import type { ScansStand } from "@/lib/typen";
import type { ZugangStand } from "@/seiten/admin/SystemZugang";

export type Platte = { pfad: string; bezeichnung: string; gesamt: number; frei: number };
export type Speicher = { gesamt: number | null; verfuegbar: number | null; swap_gesamt: number | null; swap_frei: number | null } | null;
export type Paket = { name: string; von: string; nach: string; sicherheit: boolean };
export type HostStatus = {
  zeit: string; alter_s: number | null; aktuell: boolean; trocken?: boolean;
  rechner?: string; system?: string; kernel?: string; laufzeit_s?: number | null;
  cpu?: { kerne: number | null; last: number[]; prozent: number | null };
  speicher?: Speicher; platten?: Platte[];
  groessen?: { dokumente: number; sicherungen: number; images: number };
  updates?: { verfuegbar: boolean; anzahl?: number; sicherheit?: number; pakete?: Paket[]; zurueckgehalten?: string[];
    listen_am?: string | null; hinweis?: string };
  neustart_noetig?: boolean; neustart_pakete?: string[];
  container?: { verfuegbar: boolean; liste: { dienst: string; name: string; zustand: string; gesundheit: string; image: string;
    status: string; exitcode?: number | null }[]; hinweis?: string };
  sicherung?: { verfuegbar: boolean; anzahl?: number; gesamt?: number; letzte_am?: string | null; letzte_groesse?: number };
  dienste?: Record<string, string>;
  // Wartung ohne SSH (F179)
  versionen?: { verfuegbar: boolean; aktiv: string; quelle: string; hinweis?: string;
    liste: { tag: string; erstellt: string; backend: boolean; web: boolean; aktiv: boolean; vollstaendig: boolean }[] };
  pakete?: { erstellt: PaketDatei[]; bereit: PaketDatei[] };
  // Signatur der Update-Pakete (17.10.2026): übernommener Schlüssel (VPS), eigener Signaturschlüssel (Test-VM)
  paket_schluessel?: { vertraut: string | null; vertraut_seit?: string | null; bau: string | null;
    zuruecksetzen: { beantragt_am: string; wirksam_ab: string; von: string } | null; fehler?: string };
  zertifikat?: { vorhanden: boolean; name?: string; ca_schluessel?: boolean; ca_download?: boolean; inhaber?: string; aussteller?: string;
    gueltig_bis?: string | null; gueltig_ab?: string | null; tage?: number; namen?: string; selbst_signiert?: boolean; eigene_ca?: boolean; hinweis?: string };
  uhr?: { verfuegbar: boolean; synchronisiert: boolean; ntp: boolean; zeitzone: string; zeit_unix?: number; server?: string[];
    dienst?: "chrony" | "timesyncd"; zeitzonen?: string[] };
  journal?: { verfuegbar: boolean; groesse?: number } | null;
  image_dateien?: { datei: string; tag: string; art: "images" | "paket"; groesse: number; zeit: string; geschuetzt: boolean }[];
  /** Notfallpaket (F188) */
  notfall?: { letztes: NotfallStand | null; bereit: { datei: string; groesse: number; bis: string }[]; schaetzung: number;
    eigene_ca: boolean; passwort: boolean };
  ocr_vorrat?: { vorhanden: boolean; dateien: number; groesse: number; geaendert: string | null };
  werkzeuge?: { epm_update: boolean; epm_zertifikat: boolean; epm_ocr_modelle: boolean };
  protokolle?: { quelle: string; name: string }[];
  /** Zugang: SSH auf Zeit, erlaubte Netze, Firewall, Fail2ban (11.10.2026) */
  zugang?: ZugangStand;
  /** Selbstheilung (13.10.2026): Wächter im Status-Lauf des Systemagenten */
  heilung?: HeilungStand;
  /** Automatische Wartung (04.12.2026): nachts alle Updates, Neustart, Zurückspielen bei Fehlern */
  wartung?: WartungStand;
};
export type WartungLauf = { id: string; beginn: string; ende: string | null; art: "nachts" | "von_hand";
  ergebnis: "laeuft" | "ok" | "nichts" | "zurueckgesetzt" | "fehler"; text: string; pakete: { name: string; von: string; nach: string }[];
  neustart: boolean; probelauf: boolean; sicherung?: string | null; vorher?: string; nachher?: string;
  images?: { image: string; alt: string; neu: string }[] };
export type WartungStand = { an: boolean; uhrzeit: string; tage: "taeglich" | "werktags"; neustart: boolean; naechster: string | null;
  phase: "laeuft" | "neustart" | null; laeufe: WartungLauf[]; gesperrt: { name: string; version: string; neu: string; zeit: string }[];
  repack?: boolean; fehler?: string };
export type HeilungAktion = { id: string; zeit: string; dienst: string; art: "start" | "neustart" | "rueckfall" | "aufraeumen" | "abschalten" | "netz"; befehl: string;
  ok: boolean; rueckgabe: number; text: string; ausgabe: string; probelauf: boolean };
export type HeilungStand = {
  an: boolean; aktiv: boolean; grund: string | null; laufend?: string; gut?: string; gut_vorhanden?: boolean; gut_ist_laufend?: boolean;
  update_laeuft?: boolean; rueckfall_moeglich?: boolean; rueckfall_versucht?: string;
  rueckfall?: { id: string; zeit: string; quelle: string; von: string; nach: string; ok: boolean; grund: string } | null;
  platte?: { id: string; pfad: string; bezeichnung: string; frei: number; gesamt: number } | null;
  zaehler?: Record<string, number>; aktionen?: HeilungAktion[];
  /** Netzwächter (08.12.2026): öffentliche Karten immer aus, Verwaltungs-IP repariert, Netplan dauerhaft? */
  netz?: NetzStand | null;
};
export type NetzStand = {
  verwaltung: { name: string; mac: string; ip: string; da: boolean; fremd: string[]; dauerhaft: boolean } | null;
  oeffentlich: { name: string; mac: string; aus: boolean; dauerhaft: boolean }[];
  warnungen: string[]; ip_fehlt: boolean; fehler?: string;
};
export type NotfallStand = { zeit: string; epm_version: string; datei: string; groesse: number; sha256: string;
  mit_sicherung: boolean; sicherung: string | null; fehlt: string[]; ubuntu: string };
export type PaketDatei = { tag: string; datei: string; groesse: number; zeit: string; bis?: string };
/** Aufträge der Wartung ohne SSH (eigene Endpunkte): Bestätigung und Beschreibung vom Backend */
export type VerwaltungAktion = { name: string; bestaetigung: "keine" | "einfach" | "2fa"; beschreibung: string; sichern?: boolean;
  warnen?: boolean; recht?: string; mehrfach?: boolean };
export type Konto = { id: number; anzeigename: string; benutzername: string };
export type Aktion = { code: string; name: string; bestaetigung: "keine" | "einfach" | "2fa"; beschreibung: string; sichern: boolean;
  warnen: boolean; erlaubt: boolean };
export type Aufgabe = { code: string; name: string; bestaetigung: "keine" | "einfach"; beschreibung: string };
export type Sitzung = { id: number; benutzer: number; name: string; benutzername: string; rolle: string; browser: string; ip: string | null;
  angemeldet_am: string; zuletzt_am: string; eigene: boolean };
export type Hinweis = { id: number; text: string; art: "info" | "warnung"; gueltig_bis: string | null; angelegt_am: string;
  angelegt_von_name: string | null; auftrag: number | null };
export type Uebersicht = {
  host: HostStatus | null;
  container: { kerne: number | null; last: number[] | null; speicher: Speicher; laufzeit_s: number | null; platten: Platte[] };
  agent: { verzeichnis: boolean; erreichbar: boolean };
  epm: {
    version: string; python: string; django: string; zeitzone: string;
    datenbank: { version: string; groesse: number; verbindungen: number; letzte_wartung: string | null; tote_zeilen: number;
      tabellen: { name: string; groesse: number; zeilen: number; tot: number }[] };
    migrationen_offen: number;
    schutz: { erwartet: number; vorhanden: number; fehlend: string[] };
    patienten: { in_betreuung: number; abgeschlossen: number; testpatienten: number };
    dokumente: { anzahl: number; groesse: number; ungeprueft: number; platz: { gesamt: number; frei: number } | null };
    konten: { aktiv: number; gesperrt: number; ohne_2fa: number; einmal_kennwort_offen: number; admins: number;
      zweiter_faktor?: "freiwillig" | "admins" | "alle"; ohne_2fa_konten?: Konto[]; einmal_kennwort_konten?: Konto[]; gesperrt_konten?: Konto[] };
    /** Scans und OCR-Dienst (F167) */
    texterkennung?: { verfahren: ScansStand["verfahren"] & { fehler?: string }; dienst: ScansStand["dienst"]; scans: ScansStand };
  };
  angemeldet: Sitzung[];
  hinweis: Hinweis | null;
  aktionen: Aktion[];
  aufgaben: Aufgabe[];
  minuten: number[];
  /** Schalter der Testphase (Festlegung 03.10.2026, U27/U32) */
  einstellungen?: Einstellungen;
  /** „Datenbank leeren“ nur für die Rolle Admin */
  leeren_erlaubt?: boolean;
  /** Echtbetrieb: „Datenbank leeren“ gesperrt (Festlegung 05.12.2026); aufheben nur auf dem Server */
  leeren_gesperrt?: boolean;
  verwaltung?: Record<string, VerwaltungAktion>;
  uploads?: { upload: string; art: string; name: string; groesse: number; erhalten: number; vollstaendig: boolean; von: string;
    begonnen_am: string | null }[];
  upload?: { teil: number; max: Record<string, number> };
  austausch?: boolean;
  dienste?: string[];
};
export type Einstellungen = { musterdaten_automatisch: boolean; import_ausgeblendet: boolean };
export type LeerenKonto = { id: number; anzeigename: string; benutzername: string; rolle: string; ist_test: boolean; nur_historisch: boolean;
  eigene: boolean };
export type LeerenVorbereitung = { code: string; gueltig_bis: string; benutzer: LeerenKonto[];
  umfang: { patienten: number; testpatienten: number; kontakte: number; dokumente: number; loeschprotokoll: number; versorger: number;
    aerzte: number; importlaeufe: number; scans?: number } };
export type Auftrag = { id: number; kennung: string; ziel: "server" | "epm"; aktion: string; name: string;
  status: "wartet" | "laeuft" | "erledigt" | "fehler" | "abgebrochen"; status_name: string; offen: boolean;
  parameter: { minuten?: number; pruefsummen?: boolean; quelle?: string; zeilen?: number; tag?: string; dienst?: string; upload?: string; datei?: string }; angefordert_von_name: string | null; angefordert_am: string;
  begonnen_am: string | null; beendet_am: string | null; ergebnis: string; ausgabe: string; rueckgabe: number | null; probelauf: boolean };

export function dauer(s: number | null | undefined) {
  if (s == null) return "—";
  const t = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return t ? `${t} T ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}
export function anteil(belegt: number | null | undefined, gesamt: number | null | undefined) {
  return belegt != null && gesamt ? Math.round((100 * belegt) / gesamt) : null;
}
export function stufe(p: number | null): "ok" | "warn" | "fehler" {
  return p == null || p < 75 ? "ok" : p < 90 ? "warn" : "fehler";
}
