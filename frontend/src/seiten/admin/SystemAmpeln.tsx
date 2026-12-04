/**
 * Ampeln im Reiter „Übersicht“ von Administration › System (früher eigene Seite „Systemverwaltung“, Wunsch 10.10.2026,
 * F179; zusammengelegt 04.12.2026): auf einen Blick, ob alles in Ordnung ist. Die Ampeln nutzen dieselben Endpunkte
 * wie System und Backup; jede führt zu dem Bereich, in dem man etwas tun kann. Status nie nur über Farbe: jede Ampel
 * hat Symbol und Text.
 */
import type { ReactNode } from "react";
import { Link } from "react-router";
import { containerBewertung } from "@/lib/container";
import { dateigroesse, relativ, zahl } from "@/lib/format";
import { Meldung, cx } from "@/components/ui/basis";
import { Icon } from "@/components/ui/icon";
import { anteil } from "@/lib/system";
import type { Auftrag, Uebersicht } from "@/lib/system";
import type { Daten as BackupDaten } from "@/lib/backup";

type Stand = "ok" | "warn" | "fehler" | "unbekannt";
type Ampel = { id: string; titel: string; stand: Stand; wert: ReactNode; text: ReactNode; zu: string };

const SYMBOL: Record<Stand, string> = { ok: "haken", warn: "warnung", fehler: "warnung", unbekannt: "info" };
const STAND_TEXT: Record<Stand, string> = { ok: "in Ordnung", warn: "Hinweis", fehler: "Fehler", unbekannt: "unbekannt" };

function AmpelKachel({ a }: { a: Ampel }) {
  return (
    <Link to={a.zu} className={cx("card no-underline text-tinte px-4 py-3 flex flex-col gap-1 min-w-0 border-l-4 hover:border-akzent",
      a.stand === "ok" ? "border-l-[var(--ok)]" : a.stand === "warn" ? "border-l-[var(--warn)]" : a.stand === "fehler" ? "border-l-[var(--fehler)]"
        : "border-l-[var(--rand)]")} data-testid={`ampel-${a.id}`} data-stand={a.stand}>
      <span className="flex items-center justify-between gap-2 text-[0.8125rem] gedaempft">{a.titel}
        <span className={cx("flex items-center gap-1 text-xs", a.stand === "ok" ? "text-ok" : a.stand === "warn" ? "text-warn" : a.stand === "fehler"
          ? "text-fehler" : "gedaempft")}><Icon name={SYMBOL[a.stand]} groesse={12} />{STAND_TEXT[a.stand]}</span></span>
      <span className="text-base font-semibold leading-tight truncate">{a.wert}</span>
      <span className="text-xs gedaempft leading-snug">{a.text}</span>
    </Link>
  );
}

function schlimmer(a: Stand, b: Stand): Stand {
  const r: Stand[] = ["unbekannt", "ok", "warn", "fehler"];
  return r.indexOf(a) >= r.indexOf(b) ? a : b;
}

/** Ampeln aus den Daten von System und Backup (was fehlt, steht als „unbekannt“) */
export function ampeln(sys: Uebersicht | undefined, backup: BackupDaten | undefined, auftraege: Auftrag[]): Ampel[] {
  const liste: Ampel[] = [];
  const h = sys?.host && sys.host.aktuell ? sys.host : null;
  if (sys) {
    liste.push({ id: "agent", titel: "Systemagent", zu: "/admin/system?reiter=wartung", stand: sys.agent.erreichbar ? "ok" : "fehler",
      wert: sys.agent.erreichbar ? "meldet sich" : "meldet sich nicht",
      text: sys.agent.erreichbar ? `zuletzt gemessen ${relativ(sys.host?.zeit, true)}${h?.trocken ? " · Probelauf" : ""}` : "Aufträge an den Server warten, bis er wieder läuft" });
    const c = h?.container;
    const schlecht = (c?.liste ?? []).filter((x) => !containerBewertung(x).gut);
    liste.push({ id: "dienste", titel: "Dienste", zu: "/admin/system?reiter=wartung",
      stand: !c?.verfuegbar ? "unbekannt" : schlecht.length ? "fehler" : "ok",
      wert: !c?.verfuegbar ? "—" : schlecht.length ? `${schlecht.length} gestört` : `${c.liste.filter((x) => x.zustand === "running").length} laufen`,
      text: schlecht.length ? schlecht.map((x) => `${x.dienst}: ${x.zustand}${x.gesundheit ? ` (${x.gesundheit})` : ""}`).join(", ") : "Container backend, web, ocr, db" });
    const platten = h?.platten?.length ? h.platten : sys.container.platten;
    const p = platten.find((x) => x.bezeichnung === "EPM-Daten") ?? platten[0];
    const belegt = p ? anteil(p.gesamt - p.frei, p.gesamt) : null;
    liste.push({ id: "platte", titel: "Speicherplatz", zu: "/admin/system?reiter=wartung",
      stand: belegt == null ? "unbekannt" : belegt >= 90 ? "fehler" : belegt >= 80 ? "warn" : "ok",
      wert: belegt == null ? "—" : `${belegt} % belegt`, text: p ? `${p.bezeichnung}: ${dateigroesse(p.frei)} frei` : "" });
    const u = h?.updates;
    liste.push({ id: "updates", titel: "Ubuntu-Updates", zu: "/admin/system?reiter=wartung",
      stand: !u?.verfuegbar ? "unbekannt" : u.sicherheit || h?.neustart_noetig ? "warn" : "ok",
      wert: u?.verfuegbar ? `${zahl(u.anzahl ?? 0)} ausstehend` : "—",
      text: [u?.sicherheit ? `${u.sicherheit} Sicherheitsupdates` : "", h?.neustart_noetig ? "Neustart des Servers nötig" : "",
        u?.listen_am ? `Paketlisten ${relativ(u.listen_am, true)}` : "",
        h?.wartung?.naechster ? `automatisch ${relativ(h.wartung.naechster, true)}` : ""].filter(Boolean).join(" · ") || "kommt vom Systemagenten" });
    const z = h?.zertifikat;
    liste.push({ id: "zertifikat", titel: "Zertifikat", zu: "/admin/system?reiter=zertifikat",
      stand: !z?.vorhanden || z.tage == null ? "unbekannt" : z.tage < 7 ? "fehler" : z.tage < 30 || z.selbst_signiert ? "warn" : "ok",
      wert: z?.tage != null ? (z.tage < 0 ? "abgelaufen" : `noch ${z.tage} Tage`) : "—",
      text: z?.vorhanden ? (z.selbst_signiert ? "selbst signiert – Browser warnen" : z.eigene_ca ? "eigene CA" : z.aussteller ?? "") : "kommt vom Systemagenten" });
    const t = sys.epm.texterkennung;
    liste.push({ id: "texterkennung", titel: "Texterkennung", zu: "/admin/system?reiter=wartung",
      stand: !t ? "unbekannt" : !t.dienst?.laeuft || t.verfahren?.fehler ? "fehler" : !t.verfahren?.paddle?.bereit || t.scans.fehler ? "warn" : "ok",
      wert: !t ? "—" : t.dienst?.laeuft ? "läuft" : "kein Lebenszeichen",
      text: !t ? "" : `${t.verfahren?.paddle?.bereit ? "Tesseract + PP-OCRv5" : "nur Tesseract"}${t.scans.fehler ? ` · ${t.scans.fehler} Scans mit Fehler` : ""}` });
    const nf = h?.notfall;
    const nfAlter = nf?.letztes ? (Date.now() - Date.parse(nf.letztes.zeit)) / 86400_000 : null;
    const nfVersion = !!nf?.letztes && !!h?.versionen?.aktiv && nf.letztes.epm_version !== h.versionen.aktiv;
    liste.push({ id: "notfall", titel: "Notfallpaket", zu: "/admin/system?reiter=notfall",
      stand: !h ? "unbekannt" : nfAlter == null || nfAlter > 30 || nfVersion ? "warn" : "ok",
      wert: nf?.letztes ? relativ(nf.letztes.zeit, true) : "noch nie erstellt",
      text: !h ? "kommt vom Systemagenten" : nfAlter == null ? "für den Wiederaufbau ohne Internet erstellen und getrennt lagern"
        : nfAlter > 30 ? "älter als 30 Tage – neu erstellen" : nfVersion ? "EPM wurde seitdem aktualisiert – neu erstellen"
        : `EPM ${nf!.letztes!.epm_version}` });
    const uhr = h?.uhr;
    liste.push({ id: "uhr", titel: "Uhrzeit", zu: "/admin/system?reiter=wartung",
      stand: !uhr?.verfuegbar ? "unbekannt" : uhr.synchronisiert ? "ok" : "warn",
      wert: !uhr?.verfuegbar ? "—" : uhr.synchronisiert ? "synchron" : "nicht synchron",
      text: uhr?.verfuegbar ? `Zeitserver (NTP) ${uhr.ntp ? "an" : "aus"} · ${uhr.zeitzone}` : "kommt vom Systemagenten" });
  }
  if (backup) {
    const k = backup.kurz;
    liste.push({ id: "sicherung", titel: "Letzte Sicherung", zu: "/admin/backup",
      stand: k.zustand === "ok" ? "ok" : k.zustand === "warnung" ? "warn" : k.zustand === "fehler" ? "fehler" : "unbekannt",
      wert: backup.letzte ? relativ(backup.letzte.zeitpunkt, true) : "keine",
      text: k.zustand === "ok" ? `${backup.letzte?.verschluesselt ? "verschlüsselt" : "unverschlüsselt"} · ${backup.sicherungen.length} vorhanden` : k.titel });
    const z = backup.ziel, ue = backup.uebertragung;
    liste.push({ id: "uebertragung", titel: "Übertragung", zu: "/admin/backup?reiter=uebertragung",
      stand: !z.eingerichtet ? "warn" : ue.letzter_fehler ? "warn" : "ok",
      wert: !z.eingerichtet ? "kein Ziel" : ue.letzter_erfolg ? relativ(ue.letzter_erfolg, true) : "noch nie",
      text: !z.eingerichtet ? "Sicherungen liegen nur auf dem Server" : ue.letzter_fehler || `${ue.offen ?? 0} ausstehend · Zeitfenster ${z.von}–${z.bis}` });
  }
  const offen = auftraege.filter((a) => a.offen);
  const fehler = auftraege.filter((a) => a.status === "fehler" && Date.now() - Date.parse(a.angefordert_am) < 86400_000);
  if (sys) {
    liste.push({ id: "auftraege", titel: "Aufträge", zu: "/admin/system?reiter=verlauf",
      stand: fehler.length ? "warn" : "ok", wert: offen.length ? `${offen.length} laufen` : "keine offenen",
      text: fehler.length ? `${fehler.length} fehlgeschlagen in 24 h: ${fehler.slice(0, 2).map((a) => a.name).join(", ")}` : "keine Fehler in den letzten 24 Stunden" });
  }
  return liste;
}

/** Gesamtzustand und Ampel-Kacheln */
export function Ampeln({ sys, backup, auftraege }: { sys: Uebersicht | undefined; backup: BackupDaten | undefined; auftraege: Auftrag[] }) {
  const liste = ampeln(sys, backup, auftraege);
  const gesamt = liste.reduce<Stand>((s, a) => (a.stand === "unbekannt" ? s : schlimmer(s, a.stand)), "ok");
  if (!liste.length) return null;
  return (
    <>
      <Meldung art={gesamt === "ok" ? "ok" : gesamt === "warn" ? "warn" : "fehler"}>
        <span data-testid="gesamtzustand">{gesamt === "ok" ? "Alles in Ordnung." : `${liste.filter((a) => a.stand === "fehler").length} Fehler, `
          + `${liste.filter((a) => a.stand === "warn").length} Hinweise – die markierten Kacheln führen direkt zur Abhilfe.`}</span>
      </Meldung>
      <section aria-label="Zustand" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 fhd:grid-cols-4 gap-3" data-testid="ampeln">
        {liste.map((a) => <AmpelKachel key={a.id} a={a} />)}
      </section>
    </>
  );
}
