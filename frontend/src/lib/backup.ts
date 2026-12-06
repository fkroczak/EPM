/**
 * Typen der Seite Administration › Backup (GET /api/backup/) und kleine Hilfen – gemeinsam für die Seite, ihre Dialoge,
 * die Ampeln unter System und die Kachel „Datensicherung“ der Startseite.
 */

export type Sicherung = {
  stempel: string; zeitpunkt: string | null; art: string; art_name: string; ausgeloest_von: string;
  verschluesselt: boolean; verfahren: string; passwort_nr: number | null; groesse: number; dateien: string[];
  dokumente: boolean; loeschliste: boolean; pruefsummen: boolean; epm_version: string; uebertragen_am: string | null;
  uebertragen: boolean; wiederherstellbar: boolean; nicht_wiederherstellbar_weil: string;
  /** voll: alle Dokumente; teil: nur die Änderungen seit der Vollsicherung ``basis`` (Datenbank immer vollständig) */
  typ?: "voll" | "teil"; basis?: string | null;
};
export type Version = { nr: number; gesetzt_am: string | null; gesetzt_von: string; entfernt_am: string | null; sicherungen: number };
export type Kurz = { zustand: "ok" | "warnung" | "fehler" | "unbekannt"; letzte_am: string | null; verschluesselt: boolean | null;
  titel: string; hinweise: string[] };
export type Ziel = { eingerichtet: boolean; url?: string; benutzer?: string; ordner?: string; von?: string; bis?: string;
  hersteller?: string; gesetzt_am?: string | null; gesetzt_von?: string;
  /** Tage, die Sicherungen im Ziel bleiben; 0 = nie löschen (Festlegung 03.10.2026, Standard 30) */
  aufbewahrung_tage?: number };
/** Aufbewahrung im Übertragungsziel (wie im Systemagenten) */
export const ZIEL_AUFBEWAHRUNG = [0, 14, 30, 60, 90, 180, 365];
export const zielAufbewahrung = (t: number | undefined) => (t === 0 ? "nie löschen" : `${t ?? 30} Tage`);
export type Uebertragung = { letzter_versuch?: string | null; letzter_erfolg?: string | null; letzter_fehler?: string; laeuft?: boolean;
  offen?: number; im_zeitfenster?: boolean; naechstes_fenster?: string | null; rclone?: boolean;
  im_ziel_entfernt?: { am: string; anzahl: number } | null };
export type Aktion = { name: string; bestaetigung: "keine" | "einfach" | "2fa"; beschreibung: string; sichern?: boolean;
  warnen?: boolean; hinweis?: string };
export type Auftrag = { id: number; kennung: string; ziel: "server" | "epm"; aktion: string; name: string;
  status: "wartet" | "laeuft" | "erledigt" | "fehler" | "abgebrochen"; status_name: string; offen: boolean;
  parameter: { minuten?: number; stempel?: string; url?: string; tage?: number; datei?: string; upload?: string }; angefordert_von_name: string | null; angefordert_am: string;
  begonnen_am: string | null; beendet_am: string | null; ergebnis: string; ausgabe: string; rueckgabe: number | null;
  probelauf: boolean };
export type Bereit = { stempel: string; groesse: number | null; bis: string | null };
export type Upload = { upload: string; name: string; groesse: number; erhalten: number; vollstaendig: boolean; von: string; begonnen_am: string | null };
export type Daten = {
  agent: { verzeichnis: boolean; erreichbar: boolean };
  status: { vorhanden: boolean; aktuell: boolean; zeit: string | null; alter_s: number | null };
  probelauf: boolean;
  kurz: Kurz;
  letzte: Sicherung | null;
  sicherungen: Sicherung[];
  verschluesselung: { eingerichtet: boolean; aktuell: number | null; verfahren: string; versionen: Version[] };
  ziel: Ziel;
  uebertragung: Uebertragung;
  speicher: { sicherungen: number | null; gesamt: number | null; frei: number | null; belegt: number | null };
  aufbewahrung_tage: number | null;
  aufbewahrung_auswahl?: number[];
  /** Ordner zum Herunter- und Hochladen auf dem Server vorhanden */
  austausch?: boolean;
  bereitgestellt?: Bereit[];
  uploads?: Upload[];
  upload?: { teil: number; max: number };
  naechste_sicherung: string | null;
  /** Zeitplan der nächtlichen Sicherung (Nachtrag 10.10.2026) mit Hinweis zum Übertragungsfenster */
  zeitplan?: { uhrzeit: string; tage: "taeglich" | "werktags"; eingestellt: boolean; hinweis: string };
  nachts_fehlgeschlagen: boolean;
  gpg: boolean | null;
  auftraege: Auftrag[];
  aktionen: Record<string, Aktion>;
  minuten: number[];
  angemeldet: string[];
  passwort: { min: number; max: number };
};

/** „Fri 2026-10-02 02:00:00 CEST“ (systemd) → „02.10.2026 02:00“ */
export function systemdZeit(text: string | null) {
  const m = text?.match(/(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]} ${m[4]}:${m[5]}` : null;
}
