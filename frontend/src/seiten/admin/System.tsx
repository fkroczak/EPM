/**
 * Administration › System (nur Admin, Recht „Systemverwaltung“, Wunsch 02.10.2026; Festlegungen S12–S14 vom 01.10.2026):
 * Auslastung des Servers, Ubuntu-Updates, Container, Sicherung; Tätigkeiten für die VM (über den Systemagenten auf dem
 * Server) und für das EPM (direkt im Backend); Hinweis an alle Benutzer; angemeldete Benutzer; Verlauf der Aufträge.
 * Update und Neustart: Bestätigung mit Admin-Passwort und 2FA, vorher automatische Sicherung, Benutzer werden gewarnt.
 */
import { TechnikKarte } from "@/components/TechnikKarte";
import { containerBewertung } from "@/lib/container";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiFehler, api } from "@/lib/api";
import type { Feldfehler } from "@/lib/api";
import { useAuth, useIch } from "@/lib/auth";
import { LaufendeAuftraege } from "@/components/AuftragFortschritt";
import { useHintergrundarbeit } from "@/lib/laden";
import { dateigroesse, datum, relativ, zahl, zeitpunkt } from "@/lib/format";
import { ROLLEN } from "@/lib/typen";
import { anteil, dauer } from "@/lib/system";
import type { Auftrag, Hinweis, Konto, Sitzung, Uebersicht } from "@/lib/system";
import type { Daten as BackupDaten } from "@/lib/backup";
import { Seite } from "@/components/layout/Shell";
import { useStufe } from "@/lib/stufen";
import type { Stufe } from "@/lib/stufen";
import { Auswahl, Chip, Eingabe, Fehleranzeige, Feld, Karte, KartenKopf, Knopf, Laden, Leer, Meldung, Seitenkopf,
  cx } from "@/components/ui/basis";
import { Bereich, Bereiche } from "@/components/ui/bereiche";
import { useHinweis } from "@/components/ui/hinweise";
import { Icon } from "@/components/ui/icon";
import { Begriff } from "@/components/ui/Begriff";
import { Reiter, ReiterInhalt, useReiter } from "@/components/ui/reiter";
import type { ReiterEintrag } from "@/components/ui/reiter";
import { AusfuehrenDialog } from "@/components/system/AusfuehrenDialog";
import type { Wahl } from "@/components/system/AusfuehrenDialog";
import { AuftragsTabelle } from "@/components/system/AuftragsTabelle";
import { Rueckfrage } from "@/components/system/Rueckfrage";
import { AuslastungKarte } from "./auslastung";
import { Ampeln } from "./SystemAmpeln";
import { GoLiveKarte, LeerenDialog } from "./SystemTestphase";
import { AufraeumenKarte, AutoWartungKarte, DiensteKarte, HeilungKarte, NotfallBereich, ProtokolleBereich, UhrKarte, ZertifikatBereich } from "./SystemWartung";
import { SoftwareBereich } from "./SystemSoftware";
import { ZugangBereich } from "./SystemZugang";

export type SystemReiter = "uebersicht" | "wartung" | "software" | "zertifikat" | "zugang" | "notfall" | "protokolle" | "anmeldungen" | "verlauf"
  | "testphase";
const SYSTEM_REITER: SystemReiter[] = ["uebersicht", "wartung", "software", "zertifikat", "zugang", "notfall", "protokolle", "anmeldungen", "verlauf",
  "testphase"];
/** Spalten des Rasters der Systemseite je Fensterstufe (S16, Entwurf 2: ab 1440 px 2, ab 1920 px 3, ab 2560 px 4) */
const SYSTEM_SPALTEN: Record<Stufe, number> = { eng: 1, schmal: 1, hd: 2, fhd: 3, qhd: 4 };

// ---------------------------------------------------------------- Hilfen
function Zeile({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(8.125rem,42%)_1fr] gap-3 py-1 text-sm border-b border-rand last:border-b-0">
      <dt className="gedaempft">{label}</dt>
      <dd className="m-0 min-w-0 break-words">{children}</dd>
    </div>
  );
}

// ---------------------------------------------------------------- Teile der Seite
function Taetigkeiten({ daten, offen, onWahl }: { daten: Uebersicht; offen: Set<string>; onWahl: (w: Wahl) => void }) {
  const knopf = (wahl: Wahl, name: string, gesperrt: boolean, laeuft: boolean) => (
    <Knopf klein variante={wahl.art === "server" && wahl.aktion.bestaetigung === "2fa" ? "dng" : "sec"} disabled={gesperrt || laeuft}
      laedt={laeuft} onClick={() => onWahl(wahl)} aria-label={name}>{laeuft ? "läuft" : "Ausführen"}</Knopf>
  );
  return (
    <Karte className="px-5 py-4 flex flex-col gap-4" data-testid="taetigkeiten">
      <KartenKopf titel="Tätigkeiten" unter="Jede Tätigkeit steht mit Person und Zeitpunkt im Audit-Log." />
      <div className="stapel grid grid-cols-[repeat(auto-fit,minmax(min(100%,21.25rem),1fr))] gap-6">
        <div className="flex flex-col gap-1">
          <h3 className="m-0 text-sm font-semibold flex items-center gap-2"><Icon name="server" />Server (Ubuntu-VM)</h3>
          <span className="text-xs gedaempft mb-1">ausgeführt vom Systemagenten auf dem Server – nur diese festen Tätigkeiten</span>
          {daten.aktionen.map((a) => (
            <div key={a.code} className="flex items-start justify-between gap-3 py-2 border-b border-rand last:border-b-0" data-testid={`aktion-${a.code}`}>
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-sm font-medium">{a.name}</span>
                <span className="text-xs gedaempft">{a.beschreibung}</span>
                <span className="flex gap-1.5 flex-wrap">
                  {a.bestaetigung === "2fa" ? <Chip art="warn"><Icon name="schloss" groesse={11} />Passwort + 2FA</Chip> : null}
                  {a.sichern ? <Chip><Icon name="backup" groesse={11} />vorher Sicherung</Chip> : null}
                  {a.warnen ? <Chip><Icon name="info" groesse={11} />warnt Benutzer</Chip> : null}
                  {!a.erlaubt ? <Chip>Recht „Sicherungen verwalten“ fehlt</Chip> : null}
                </span>
              </div>
              {knopf({ art: "server", aktion: a }, a.name, !a.erlaubt || !daten.agent.verzeichnis, offen.has(`server:${a.code}`))}
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-1">
          <h3 className="m-0 text-sm font-semibold flex items-center gap-2"><Icon name="aktivitaet" />EPM</h3>
          <span className="text-xs gedaempft mb-1">läuft direkt im EPM, Ergebnis sofort</span>
          {daten.aufgaben.map((a) => (
            <div key={a.code} className="flex items-start justify-between gap-3 py-2 border-b border-rand last:border-b-0" data-testid={`aufgabe-${a.code}`}>
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-sm font-medium">{a.name}</span>
                <span className="text-xs gedaempft">{a.beschreibung}</span>
              </div>
              {knopf({ art: "epm", aufgabe: a }, a.name, false, false)}
            </div>
          ))}
        </div>
      </div>
    </Karte>
  );
}

function HinweisKarte({ hinweis }: { hinweis: Hinweis | null }) {
  const qc = useQueryClient();
  const melden = useHinweis();
  const [text, setText] = useState("");
  const [art, setArt] = useState<"info" | "warnung">("info");
  const [minuten, setMinuten] = useState("");
  const fertig = () => { void qc.invalidateQueries({ queryKey: ["system"] }); void qc.invalidateQueries({ queryKey: ["systemhinweis"] }); };
  const setzen = useMutation({
    mutationFn: () => api("system/hinweis/", { body: { text, art, minuten: minuten ? Number(minuten) : null } }),
    onSuccess: () => { fertig(); setText(""); melden("Hinweis an alle Benutzer gesetzt."); },
  });
  const beenden = useMutation({
    mutationFn: () => api("system/hinweis/", { method: "DELETE" }),
    onSuccess: () => { fertig(); melden("Hinweis beendet."); },
  });
  const f: Feldfehler = setzen.error instanceof ApiFehler ? setzen.error.felder : {};
  return (
    <Karte className="px-5 py-4 flex flex-col gap-3" data-testid="hinweis-karte">
      <KartenKopf titel="Hinweis an alle Benutzer" unter="Erscheint oben auf jeder Seite, z. B. vor Wartungsarbeiten. Update und Neustart setzen ihn selbst." />
      {hinweis ? (
        <div className={cx("meldung flex items-start justify-between gap-3", hinweis.art === "warnung" ? "warn" : "info")} data-testid="aktiver-hinweis">
          <span>{hinweis.text}<br /><span className="text-xs opacity-80">seit {zeitpunkt(hinweis.angelegt_am)} · {hinweis.gueltig_bis
            ? `bis ${zeitpunkt(hinweis.gueltig_bis)}` : "bis er beendet wird"}</span></span>
          <Knopf klein laedt={beenden.isPending} onClick={() => beenden.mutate()}>Beenden</Knopf>
        </div>
      ) : <span className="text-sm gedaempft">Gerade ist kein Hinweis aktiv.</span>}
      <form className="flex flex-wrap gap-2.5 items-end [&>.feld]:grow [&>.feld:first-child]:basis-[16.25rem]" onSubmit={(e) => { e.preventDefault(); setzen.mutate(); }}>
        <Feld label="Neuer Hinweis" fehler={f.text}>
          {(p) => <Eingabe {...p} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="z. B. Heute ab 18 Uhr Wartung" />}
        </Feld>
        <Feld label="Art">
          {(p) => <Auswahl {...p} value={art} onChange={(e) => setArt(e.target.value as "info" | "warnung")}>
            <option value="info">Information</option><option value="warnung">Warnung</option></Auswahl>}
        </Feld>
        <Feld label="Anzeigen">
          {(p) => <Auswahl {...p} value={minuten} onChange={(e) => setMinuten(e.target.value)}>
            <option value="">bis ich ihn beende</option><option value="60">1 Stunde</option><option value="240">4 Stunden</option>
            <option value="1440">1 Tag</option><option value="10080">1 Woche</option></Auswahl>}
        </Feld>
        <Knopf type="submit" variante="pri" laedt={setzen.isPending} disabled={!text.trim()}>Hinweis setzen</Knopf>
      </form>
      <Fehleranzeige fehler={setzen.error && !Object.keys(f).length ? setzen.error : beenden.error} />
    </Karte>
  );
}

function Angemeldet({ liste }: { liste: Sitzung[] }) {
  const qc = useQueryClient();
  const melden = useHinweis();
  const beenden = useMutation({
    mutationFn: (s: Sitzung) => api(`system/sitzungen/${s.id}/`, { method: "DELETE" }),
    onSuccess: (_d, s) => { void qc.invalidateQueries({ queryKey: ["system"] }); melden(`${s.name} abgemeldet.`); },
    onError: (e) => melden(e.message, "fehler"),
  });
  return (
    <Karte className="px-5 py-4 flex flex-col gap-2 overflow-x-auto" data-testid="angemeldet">
      <KartenKopf titel={`Angemeldet (${liste.length})`} unter="Alle gültigen Anmeldungen; nach 30 Minuten ohne Aktivität laufen sie ab." />
      {liste.length === 0 ? <Leer>Niemand angemeldet.</Leer> : (
        <table className="tabelle">
          <thead><tr><th className="th">Person</th><th className="th">Browser · Adresse</th><th className="th">angemeldet</th><th className="th">zuletzt aktiv</th><th className="th" /></tr></thead>
          <tbody>
            {liste.map((s) => (
              <tr key={s.id}>
                <td className="td"><span className="font-medium">{s.name}</span> <span className="text-xs gedaempft">{ROLLEN[s.rolle] ?? s.rolle}</span>
                  {s.eigene ? <Chip art="akzent" className="ml-1.5">diese Sitzung</Chip> : null}</td>
                <td className="td text-[0.8125rem]">{s.browser || "—"} · <span className="num">{s.ip ?? "—"}</span></td>
                <td className="td text-[0.8125rem]">{relativ(s.angemeldet_am, true)}</td>
                <td className="td text-[0.8125rem]">{relativ(s.zuletzt_am, true)}</td>
                <td className="td text-right">{s.eigene ? null : (
                  <Knopf klein laedt={beenden.isPending && beenden.variables?.id === s.id} onClick={() => beenden.mutate(s)}
                    aria-label={`${s.name} abmelden`}>Abmelden</Knopf>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Karte>
  );
}

/** Direkter Weg zu den betroffenen Konten (Fehlerliste 02.10.2026, 4.2): das eigene Konto führt zu „Mein Konto“
 *  (dort wird die Zwei-Faktor-Anmeldung eingerichtet), alle anderen in die Benutzerverwaltung zu dieser Person. */
function KontenLinks({ konten, ich, zweifaktor }: { konten?: Konto[]; ich: number; zweifaktor?: boolean }) {
  if (!konten?.length) return null;
  return (
    <span className="text-[0.8125rem]">{" "}
      {konten.map((k, i) => (
        <Fragment key={k.id}>{i ? ", " : ""}
          {k.id === ich && zweifaktor ? <Link to="/konto#zwei-faktor" title="Zwei-Faktor-Anmeldung für mein Konto einrichten">{k.anzeigename} (jetzt einrichten)</Link>
            : <Link to={`/admin/benutzer?id=${k.id}`} title={`${k.anzeigename} in der Benutzerverwaltung öffnen`}>{k.anzeigename}</Link>}
        </Fragment>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------- Seite
/** Texterkennung für „Scans“ (F167): Verfahren im Image, Lebenszeichen des OCR-Dienstes, Warteschlange, Speicher */
function TexterkennungKarte({ t }: { t: NonNullable<Uebersicht["epm"]["texterkennung"]> }) {
  const v = t.verfahren;
  const s = t.scans;
  const sp = t.dienst?.speicher ?? null;
  const nahGrenze = !!(sp?.grenze && (sp.hoechst ?? sp.belegt) >= 0.9 * sp.grenze);
  return (
    <Karte className="px-5 py-4 flex flex-col gap-2" data-testid="texterkennung-karte">
      <KartenKopf titel="Texterkennung (Scans)" unter="lokal im Container „ocr“, ohne Netz nach außen" />
      <dl className="m-0">
        <Zeile label="OCR-Dienst">{t.dienst ? (t.dienst.laeuft
          ? <><Chip art="ok">läuft</Chip> <span className="gedaempft">seit {zeitpunkt(t.dienst.gestartet)} · {zahl(t.dienst.bearbeitet)} Scans erkannt · {t.dienst.threads} Threads</span></>
          : <><Chip art="fehler">kein Lebenszeichen</Chip> <span className="gedaempft">zuletzt {relativ(t.dienst.lebenszeichen, true)}</span></>)
          : <Chip art="warn">noch nie gestartet</Chip>}</Zeile>
        <Zeile label="Tesseract">{v?.tesseract ? <><Chip art={v.tesseract.bereit ? "ok" : "fehler"}>{v.tesseract.bereit ? "bereit" : "fehlt"}</Chip> <span className="gedaempft">{v.tesseract.text}</span></> : "—"}</Zeile>
        <Zeile label="OCRmyPDF">{v?.ocrmypdf ? <><Chip art={v.ocrmypdf.bereit ? "ok" : "warn"}>{v.ocrmypdf.bereit ? "bereit" : "fehlt"}</Chip>{" "}
          <span className="gedaempft">{v.ocrmypdf.text} – „Text erkennen“ an Dokumenten der Akte</span></> : "—"}</Zeile>
        <Zeile label="PP-OCRv5">{v?.paddle ? <><Chip art={v.paddle.bereit ? "ok" : "warn"}>{v.paddle.bereit ? "bereit" : "fehlt"}</Chip>{" "}
          <span className="gedaempft">{v.paddle.bereit ? `${v.paddle.text}${v.paddle.glaetten ? " · Glätten (UVDoc)" : ""}` : "Erkennung nur mit Tesseract – Modelle beim Bau des Images laden (Zugang zu huggingface.co)"}</span></> : "—"}</Zeile>
        <Zeile label="Warteschlange">{s.laufend
          ? [s.in_arbeit ? `${zahl(s.in_arbeit)} in Arbeit` : "", s.wartend ? `${zahl(s.wartend)} wartend` : ""].filter(Boolean).join(" · ")
          : "leer"}{s.fehler ? <> · <Chip art="fehler">{s.fehler} mit Fehler</Chip></> : null}</Zeile>
        {sp ? <Zeile label="Arbeitsspeicher des Dienstes">
          <span className={nahGrenze ? "text-warn font-medium" : undefined}>{dateigroesse(sp.belegt)}
            {sp.hoechst ? ` · Höchststand ${dateigroesse(sp.hoechst)}` : ""}{sp.grenze ? ` von ${dateigroesse(sp.grenze)}` : ""}</span>
          {nahGrenze ? <span className="gedaempft"> – nahe der Grenze: in /srv/epm/.env „EPM_OCR_SPEICHER“ erhöhen (z. B. 6g), dann EPM neu starten</span> : null}
        </Zeile> : null}
        {s.abbrueche ? <Zeile label="Abbrüche"><Chip art="warn">{s.abbrueche} {s.abbrueche === 1 ? "Seite" : "Seiten"}</Chip>{" "}
          <span className="gedaempft">Der Dienst wurde während der Erkennung beendet (meist an der Speichergrenze); diese Seiten werden sparsamer erkannt.</span></Zeile> : null}
        <Zeile label="Scans">{zahl(s.anzahl_alle)} von höchstens {zahl(s.anzahl_grenze)} · {zahl(s.offen)} warten auf Zuordnung
          {s.laeuft_bald_ab ? ` · ${s.laeuft_bald_ab} laufen in 24 Std. ab` : ""}</Zeile>
        <Zeile label="Ablage für Scans"><span className={s.prozent >= 80 ? "text-warn font-medium" : undefined}>{dateigroesse(s.belegt)} von {dateigroesse(s.grenze)} ({zahl(s.prozent, 1)} %)</span></Zeile>
      </dl>
      {v?.fehler ? <Meldung art="fehler">{v.fehler}</Meldung> : null}
    </Karte>
  );
}

export function System() {
  const ich = useIch();
  const { darf } = useAuth();
  // Sicherung in Ampel und Aktionen nur mit Recht „Sicherungen verwalten“ (früher Seite „Systemverwaltung“)
  const backupRecht = darf("backup_verwalten");
  const backup = useQuery({ queryKey: ["backup"], queryFn: () => api<BackupDaten>("backup/", { hintergrund: true }), refetchInterval: 60_000,
    enabled: backupRecht, retry: false });
  const [sichern, setSichern] = useState(false);
  const daten = useQuery({ queryKey: ["system", "uebersicht"], queryFn: () => api<Uebersicht>("system/uebersicht/", { hintergrund: true }), refetchInterval: 60_000 });
  const auftraege = useQuery({
    queryKey: ["system", "auftraege"],
    queryFn: () => api<Auftrag[]>("system/auftraege/", { hintergrund: true }),
    refetchInterval: (q) => ((q.state.data ?? []).some((a) => a.offen) ? 3000 : 30_000),
  });
  // Solange ein Auftrag läuft, bleibt der Ladebalken oben in Bewegung (F124)
  useHintergrundarbeit("system-auftraege", (auftraege.data ?? []).some((a) => a.offen));
  const fenster = useStufe();
  const [wahl, setWahl] = useState<Wahl | null>(null);
  const [leeren, setLeeren] = useState(false);
  const [pakete, setPakete] = useState(false);
  const [reiter, setReiter] = useReiter(SYSTEM_REITER);
  const qc = useQueryClient();
  // Ist ein Auftrag fertig geworden, die Übersicht neu laden (Updates, Sicherung, Status)
  const offenVorher = useRef<string>("");
  const offenJetzt = (auftraege.data ?? []).filter((a) => a.offen).map((a) => a.id).join(",");
  useEffect(() => {
    if (offenVorher.current && offenVorher.current !== offenJetzt) {
      void qc.invalidateQueries({ queryKey: ["system", "uebersicht"] });
      void qc.invalidateQueries({ queryKey: ["system", "verlauf"] });
      void qc.invalidateQueries({ queryKey: ["systemhinweis"] });
    }
    offenVorher.current = offenJetzt;
  }, [offenJetzt, qc]);
  const offen = useMemo(() => new Set((auftraege.data ?? []).filter((a) => a.offen).map((a) => `${a.ziel}:${a.aktion}`)), [auftraege.data]);

  const d = daten.data;
  if (!d) {
    return (
      <Seite pfad={[{ text: "Administration" }, { text: "System" }]}>
        <Seitenkopf titel="System" />
        {daten.error ? <Fehleranzeige fehler={daten.error} /> : <Laden />}
      </Seite>
    );
  }
  const h = d.host && d.host.aktuell ? d.host : null;
  const cpu = h?.cpu?.prozent ?? null;
  const last = h?.cpu?.last ?? d.container.last;
  const kerne = h?.cpu?.kerne ?? d.container.kerne;
  const sp = h?.speicher ?? d.container.speicher;
  const ram = anteil(sp && sp.gesamt != null && sp.verfuegbar != null ? sp.gesamt - sp.verfuegbar : null, sp?.gesamt);
  const platten = h?.platten?.length ? h.platten : d.container.platten;
  const daten_platte = platten.find((p) => p.bezeichnung === "EPM-Daten") ?? platten[0];
  const platte = daten_platte ? anteil(daten_platte.gesamt - daten_platte.frei, daten_platte.gesamt) : null;
  const laufzeit = h?.laufzeit_s ?? d.container.laufzeit_s;
  const updates = h?.updates;
  const sicherung = h?.sicherung;
  const sicherungLaeuft = !!backup.data?.auftraege.some((a) => a.offen && a.aktion === "sicherung");
  /** echte Aktionen der Übersicht; alles andere steht in den Reitern */
  const aktionKnopf = (code: string, text: string) => {
    const a = d.aktionen.find((x) => x.code === code);
    if (!a) return null;
    const laeuft = offen.has(`server:${code}`);
    return <Knopf klein variante={a.bestaetigung === "2fa" ? "dng" : "sec"} disabled={!a.erlaubt || !d.agent.verzeichnis || laeuft}
      laedt={laeuft} onClick={() => setWahl({ art: "server", aktion: a })}>{text}</Knopf>;
  };

  const offeneFehler = (auftraege.data ?? []).filter((a) => a.status === "fehler" && Date.now() - Date.parse(a.angefordert_am) < 86400_000).length;
  const zt = h?.zertifikat?.tage;
  const nl = h?.notfall?.letztes;
  const notfallAlt = !!h && (!nl || Date.now() - Date.parse(nl.zeit) > 30 * 86400_000);
  // Selbstheilung aus oder zurückgeschaltet: als Hinweis am Reiter Wartung
  const heilungWarnung = (!!h?.heilung && (!h.heilung.an || !!h.heilung.rueckfall || !!h.heilung.netz?.warnungen?.length || !!h.heilung.netz?.ip_fehlt) ? 1 : 0)
    + (["fehler", "zurueckgesetzt"].includes(h?.wartung?.laeufe?.[0]?.ergebnis ?? "") ? 1 : 0);
  const eintraege: ReiterEintrag<SystemReiter>[] = [
    { wert: "uebersicht", text: "Übersicht" },
    { wert: "wartung", text: "Wartung", zahl: (h?.updates?.sicherheit || 0) + heilungWarnung || undefined, warn: true },
    { wert: "software", text: "Software" },
    { wert: "zertifikat", text: "Zertifikat", zahl: zt != null && zt < 30 ? 1 : undefined, warn: true },
    // SSH dauerhaft offen (Ersteinrichtung): als Hinweis am Reiter
    { wert: "zugang", text: "Zugang", zahl: h?.zugang?.ssh?.zustand === "dauerhaft" ? 1 : undefined, warn: true },
    { wert: "notfall", text: "Notfall", zahl: notfallAlt ? 1 : undefined, warn: true },
    { wert: "protokolle", text: "Protokolle" },
    { wert: "anmeldungen", text: "Anmeldungen und Hinweis", zahl: d.angemeldet.length || undefined },
    { wert: "verlauf", text: "Verlauf", zahl: offeneFehler || undefined, warn: true },
    ...(d.einstellungen ? [{ wert: "testphase" as const, text: "Testphase" }] : []),
  ];
  const updateAktion = d.aktionen.find((a) => a.code === "epm_update");

  return (
    <Seite pfad={[{ text: "Administration" }, { text: "System" }]}>
      <Seitenkopf titel="System" unter={<>Server und EPM: Zustand, Wartung, Software, Zertifikat und Protokolle – ohne SSH, ausgeführt vom{" "}
        <Begriff name="systemagent">Systemagenten</Begriff> auf dem Server. Standardmäßig nur für die Administration (Vertretung unter Benutzer › Rechte).</>}
        rechts={<Knopf icon="neustart" laedt={daten.isFetching} onClick={() => { void daten.refetch(); void auftraege.refetch(); void qc.invalidateQueries({ queryKey: ["system", "verlauf"] }); }}>
          Neu laden</Knopf>} />
      {/* laufende Tätigkeiten mit geschätztem Fortschritt (Wunsch 08.10.2026) */}
      <LaufendeAuftraege liste={auftraege.data ?? []} />

      {!d.agent.verzeichnis ? (
        <Meldung art="fehler">Das Auftragsverzeichnis fehlt. Tätigkeiten für den Server sind erst möglich, wenn auf dem Server einmal
          <code> sudo epm-update</code> (bzw. <code>rollout/04-projekt.sh</code>) gelaufen ist – das richtet den Systemagenten ein.</Meldung>
      ) : !d.agent.erreichbar ? (
        <Meldung art="warn"><span data-testid="agent-fehlt">Der Systemagent auf dem Server meldet sich nicht{d.host ? ` (letzte Messung ${relativ(d.host.zeit, true)})` : ""}.
          Angezeigt wird, was EPM selbst messen kann; Aufträge an den Server warten, bis er wieder läuft
          (<code>systemctl status epm-systemstatus.timer epm-systemagent.path</code>).</span></Meldung>
      ) : null}
      {h?.trocken ? <Meldung art="info">Probelauf: Der Systemagent simuliert Updates, Neustart und Sicherung nur (Testumgebung).</Meldung> : null}
      {h?.neustart_noetig ? (
        <Meldung art="warn">Nach installierten Updates ist ein Neustart des Servers nötig{h.neustart_pakete?.length ? ` (${h.neustart_pakete.join(", ")})` : ""}.</Meldung>
      ) : null}
      {d.epm.migrationen_offen || d.epm.schutz.fehlend.length ? (
        <Meldung art="fehler">{d.epm.migrationen_offen ? `${d.epm.migrationen_offen} Datenbank-Migrationen fehlen. ` : ""}
          {d.epm.schutz.fehlend.length ? `${d.epm.schutz.fehlend.length} Tabellen ohne Schutz vor Änderungen – „Unveränderlichkeit prüfen“ ausführen.` : ""}</Meldung>
      ) : null}

      <Reiter label="Bereiche der Systemseite" eintraege={eintraege} wert={reiter} onWahl={setReiter} testid="system-reiter" />

      {reiter === "uebersicht" ? (
        <ReiterInhalt testid="reiter-uebersicht">
          {backupRecht ? <Fehleranzeige fehler={backup.error} /> : null}
          {/* Ampeln statt Kennzahlen (früher Seite „Systemverwaltung“, zusammengelegt 04.12.2026) */}
          <Ampeln sys={d} backup={backup.data} auftraege={auftraege.data ?? []} />
          <Karte className="px-5 py-4 flex flex-col gap-3" data-testid="aufgaben">
            <KartenKopf titel="Aktionen" unter="Gefährliches verlangt Passwort und zweiten Faktor; alles steht im Audit-Log. Alles Weitere steht in den Reitern." />
            <span className="text-xs gedaempft">Ubuntu: {updates?.verfuegbar ? `${zahl(updates.anzahl ?? 0)} Updates ausstehend` : "—"} · EPM: Version {d.epm.version}</span>
            <div className="flex gap-2 flex-wrap">
              {backupRecht && backup.data ? (
                <Knopf klein icon="backup" laedt={sicherungLaeuft} disabled={sicherungLaeuft || !backup.data.agent.verzeichnis}
                  onClick={() => setSichern(true)}>Jetzt sichern</Knopf>
              ) : null}
              {aktionKnopf("updates_installieren", "Ubuntu-Updates")}
              {aktionKnopf("epm_update", "EPM aktualisieren")}
              {aktionKnopf("server_neustart", "Server neu starten")}
            </div>
          </Karte>

          {/* Karten im Raster (S16, Entwurf 2: ab 1440 px 2, ab 1920 px 3, ab 2560 px 4 Spalten); Breite und Höhe jeder
              Karte über das Größen-Menü einstellbar, je Person gespeichert (Fehlerliste 02.10.2026, 4.1) */}
          <Bereiche seite="system" spalten={SYSTEM_SPALTEN[fenster]} testid="system-karten">
            <Bereich id="verlauf" titel="Auslastung" standard={{ breite: 5 }}><AuslastungKarte jetzt={{ cpu, ram, platte }} /></Bereich>
            <Bereich id="server" titel="Server">
            <Karte className="px-5 py-4 flex flex-col gap-2 overflow-x-auto" data-testid="server-karte">
              <KartenKopf titel="Server" unter={h ? `gemessen ${relativ(h.zeit, true)}` : "ohne Systemagent nur Werte aus dem Container"} />
              <dl className="m-0">
                <Zeile label="Rechner">{h?.rechner ?? "—"}</Zeile>
                <Zeile label="Betriebssystem">{h?.system ?? "—"}{h?.kernel ? <span className="gedaempft"> · Kernel {h.kernel}</span> : null}</Zeile>
                <Zeile label="CPU">Last {last ? last.map((x) => zahl(x)).join(" · ") : "—"} bei {kerne ?? "?"} Kernen</Zeile>
                <Zeile label="Laufzeit seit Neustart">{dauer(laufzeit)}</Zeile>
                <Zeile label="Letzte Sicherung">{sicherung?.letzte_am ? <>{relativ(sicherung.letzte_am, true)} · {dateigroesse(sicherung.letzte_groesse ?? 0)}
                  {" "}· {zahl(sicherung.anzahl)} Sicherungen{Date.now() - new Date(sicherung.letzte_am).getTime() > 36 * 3600 * 1000
                    ? <span className="text-warn"> · älter als 36 h</span> : null}</> : h ? "keine Sicherung gefunden" : "kommt vom Systemagenten"}</Zeile>
                <Zeile label="Swap">{sp?.swap_gesamt ? `${dateigroesse((sp.swap_gesamt ?? 0) - (sp.swap_frei ?? 0))} von ${dateigroesse(sp.swap_gesamt)} belegt` : "keiner"}</Zeile>
                {platten.map((p) => (
                  <Zeile key={p.pfad} label={`Platte ${p.bezeichnung}`}><span className="num">{dateigroesse(p.frei)}</span> frei von {dateigroesse(p.gesamt)}
                    <span className="gedaempft"> · {p.pfad}</span></Zeile>
                ))}
                {h?.groessen ? <Zeile label="Belegt durch EPM">Dokumente {dateigroesse(h.groessen.dokumente)} · Sicherungen {dateigroesse(h.groessen.sicherungen)}
                  {" "}· Image-Dateien {dateigroesse(h.groessen.images)}</Zeile> : null}
                {h?.dienste ? <Zeile label="Dienste">{Object.entries(h.dienste).map(([n, z]) => (
                  <span key={n} className="inline-flex items-center gap-1 mr-3"><Chip art={z === "active" ? "ok" : "warn"}>{z === "active" ? "aktiv" : z}</Chip>{n}</span>))}</Zeile> : null}
              </dl>
              {h?.container ? (
                <>
                  <h3 className="m-0 mt-2 text-sm font-semibold">Container</h3>
                  {h.container.verfuegbar ? (
                    <table className="tabelle" data-testid="container">
                      <thead><tr><th className="th">Dienst</th><th className="th">Zustand</th><th className="th">Image</th></tr></thead>
                      <tbody>{h.container.liste.map((c) => (
                        <tr key={c.name}><td className="td font-medium">{c.dienst}</td>
                          <td className="td"><Chip art={containerBewertung(c).gut ? "ok" : "fehler"}>{containerBewertung(c).text}</Chip>
                            <span className="text-xs gedaempft ml-1.5">{c.status}</span></td>
                          <td className="td num text-[0.75rem]">{c.image}</td></tr>))}</tbody>
                    </table>
                  ) : <span className="text-sm gedaempft">nicht abrufbar{h.container.hinweis ? `: ${h.container.hinweis}` : ""}</span>}
                </>
              ) : null}
              {updates?.verfuegbar && (updates.pakete?.length ?? 0) > 0 ? (
                <>
                  <button type="button" className="mt-2 self-start text-sm bg-transparent border-0 p-0 cursor-pointer font-semibold flex items-center gap-1.5"
                    aria-expanded={pakete} onClick={() => setPakete(!pakete)}>
                    <Icon name={pakete ? "runter" : "pfeilRechts"} groesse={14} />Ausstehende Pakete ({zahl(updates.anzahl)})
                  </button>
                  {pakete ? (
                    <table className="tabelle" data-testid="paketliste">
                      <thead><tr><th className="th">Paket</th><th className="th">installiert</th><th className="th">neu</th><th className="th" /></tr></thead>
                      <tbody>{updates.pakete!.map((p) => (
                        <tr key={p.name}><td className="td num text-[0.8125rem]">{p.name}</td><td className="td num text-[0.75rem] gedaempft">{p.von || "neu"}</td>
                          <td className="td num text-[0.75rem]">{p.nach}</td><td className="td">{p.sicherheit ? <Chip art="fehler">Sicherheit</Chip> : null}</td></tr>))}</tbody>
                    </table>
                  ) : null}
                  {updates.zurueckgehalten?.length ? <span className="text-xs gedaempft">Zurückgehalten: {updates.zurueckgehalten.join(", ")}</span> : null}
                </>
              ) : null}
            </Karte>
            </Bereich>
            <Bereich id="epm" titel="EPM">
            <Karte className="px-5 py-4 flex flex-col gap-2 overflow-x-auto" data-testid="epm-karte">
              <KartenKopf titel="EPM" unter={`Version ${d.epm.version}`} />
              <dl className="m-0">
                <Zeile label="Software">Django {d.epm.django} · Python {d.epm.python} · PostgreSQL {d.epm.datenbank.version}</Zeile>
                <Zeile label="Datenbank"><span className="num">{dateigroesse(d.epm.datenbank.groesse)}</span> · {d.epm.datenbank.verbindungen} Verbindungen</Zeile>
                <Zeile label="Letzte Datenbankpflege">{d.epm.datenbank.letzte_wartung ? relativ(d.epm.datenbank.letzte_wartung, true) : "—"}
                  <span className="gedaempft"> · {zahl(d.epm.datenbank.tote_zeilen)} nicht mehr benötigte Zeilen</span></Zeile>
                <Zeile label="Migrationen">{d.epm.migrationen_offen ? <Chip art="fehler">{d.epm.migrationen_offen} fehlen</Chip> : <Chip art="ok">vollständig</Chip>}</Zeile>
                <Zeile label="Unveränderlichkeit">{d.epm.schutz.fehlend.length ? <Chip art="fehler">{d.epm.schutz.fehlend.length} Tabellen ungeschützt</Chip>
                  : <Chip art="ok">{d.epm.schutz.vorhanden} von {d.epm.schutz.erwartet} Tabellen geschützt</Chip>}</Zeile>
                <Zeile label="Patienten">{zahl(d.epm.patienten.in_betreuung)} in Betreuung · {zahl(d.epm.patienten.abgeschlossen)} abgeschlossen · {zahl(d.epm.patienten.testpatienten)} Testpatienten</Zeile>
                <Zeile label="Dokumente">{zahl(d.epm.dokumente.anzahl)} Dateien · {dateigroesse(d.epm.dokumente.groesse)}
                  {d.epm.dokumente.ungeprueft ? <span className="gedaempft"> · {zahl(d.epm.dokumente.ungeprueft)} Altdokumente ungeprüft</span> : null}
                  {d.epm.dokumente.platz ? <span className="gedaempft"> · {dateigroesse(d.epm.dokumente.platz.frei)} frei</span> : null}</Zeile>
                <Zeile label="Konten"><span data-testid="konten-zeile">{d.epm.konten.aktiv} aktiv · {d.epm.konten.admins} Admins
                  {d.epm.konten.gesperrt ? <> · <Chip art="fehler">{d.epm.konten.gesperrt} gesperrt</Chip>
                    <KontenLinks konten={d.epm.konten.gesperrt_konten} ich={ich.id} /></> : null}
                  {d.epm.konten.ohne_2fa ? <> · <Chip art={d.epm.konten.zweiter_faktor === "freiwillig" ? undefined : "warn"}>{d.epm.konten.ohne_2fa} ohne 2FA</Chip>
                    <KontenLinks konten={d.epm.konten.ohne_2fa_konten} ich={ich.id} zweifaktor /></> : null}
                  {d.epm.konten.einmal_kennwort_offen ? <> · {d.epm.konten.einmal_kennwort_offen} mit offenem Einmal-Passwort
                    <KontenLinks konten={d.epm.konten.einmal_kennwort_konten} ich={ich.id} /></> : null}</span></Zeile>
                <Zeile label="Zwei-Faktor-Anmeldung">{d.epm.konten.zweiter_faktor === "alle" ? "Pflicht für alle" : d.epm.konten.zweiter_faktor === "admins"
                  ? "Pflicht für Admins, sonst freiwillig" : "freiwillig"} · <Link to="/admin/benutzer#anmeldung" className="underline">ändern</Link></Zeile>
                <Zeile label="Zeitzone">{d.epm.zeitzone} · Serverzeit {h ? zeitpunkt(h.zeit) : "—"} · heute {datum(new Date())}</Zeile>
              </dl>
              <h3 className="m-0 mt-2 text-sm font-semibold">Größte Tabellen</h3>
              <table className="tabelle">
                <tbody>{d.epm.datenbank.tabellen.map((t) => (
                  <tr key={t.name}><td className="td num text-[0.75rem]">{t.name}</td><td className="td num text-right text-[0.8125rem]">{dateigroesse(t.groesse)}</td>
                    <td className="td num text-right text-[0.75rem] gedaempft">{zahl(t.zeilen)} Zeilen</td></tr>))}</tbody>
              </table>
            </Karte>
            </Bereich>
            {d.epm.texterkennung ? (
              <Bereich id="texterkennung" titel="Texterkennung (Scans)"><TexterkennungKarte t={d.epm.texterkennung} /></Bereich>
            ) : null}
          </Bereiche>
        </ReiterInhalt>
      ) : null}
      {reiter === "wartung" ? (
        <ReiterInhalt testid="reiter-wartung">
          <AutoWartungKarte daten={d} offen={offen} />
          <Taetigkeiten daten={d} offen={offen} onWahl={setWahl} />
          <DiensteKarte daten={d} offen={offen} />
          <HeilungKarte daten={d} offen={offen} />
          <div className="stapel grid grid-cols-1 hd:grid-cols-2 gap-4 items-start">
            <AufraeumenKarte daten={d} offen={offen} />
            <UhrKarte daten={d} offen={offen} />
            {/* Django-Admin und API-Ansicht nur auf Zeit (11.10.2026) */}
            <TechnikKarte />
          </div>
        </ReiterInhalt>
      ) : null}
      {reiter === "software" ? (
        <ReiterInhalt testid="reiter-software">
          <SoftwareBereich daten={d} offen={offen} onAktualisieren={() => updateAktion && setWahl({ art: "server", aktion: updateAktion })} />
        </ReiterInhalt>
      ) : null}
      {reiter === "zertifikat" ? <ReiterInhalt testid="reiter-zertifikat"><ZertifikatBereich daten={d} offen={offen} /></ReiterInhalt> : null}
      {reiter === "zugang" ? <ReiterInhalt testid="reiter-zugang"><ZugangBereich daten={d} offen={offen} /></ReiterInhalt> : null}
      {reiter === "notfall" ? <ReiterInhalt testid="reiter-notfall"><NotfallBereich daten={d} offen={offen} /></ReiterInhalt> : null}
      {reiter === "protokolle" ? <ReiterInhalt testid="reiter-protokolle"><ProtokolleBereich daten={d} auftraege={auftraege.data ?? []} /></ReiterInhalt> : null}
      {reiter === "anmeldungen" ? (
        <ReiterInhalt testid="reiter-anmeldungen">
          <HinweisKarte hinweis={d.hinweis} />
          <Angemeldet liste={d.angemeldet} />
        </ReiterInhalt>
      ) : null}
      {reiter === "verlauf" ? (
        <ReiterInhalt testid="reiter-verlauf">
          <AuftragsTabelle liste={auftraege.data ?? []} bereich="system" probelauf className="overflow-x-auto" titel="Verlauf der Tätigkeiten"
            unter="Die letzten 30 – vollständig im Audit-Log (Gruppe „System“)."
            zusatz={(a) => <> <span className="text-xs gedaempft">{a.ziel === "server" ? "Server" : "EPM"}</span></>} />
        </ReiterInhalt>
      ) : null}
      {reiter === "testphase" && d.einstellungen ? (
        <ReiterInhalt testid="reiter-testphase">
          <GoLiveKarte daten={d} laeuft={offen.has("server:datenbank_leeren")} onLeeren={() => setLeeren(true)} />
        </ReiterInhalt>
      ) : null}
      <span className="text-xs gedaempft">Angemeldet als {ich.anzeigename}. Werte vom Server werden jede Minute aktualisiert.</span>
      <AusfuehrenDialog wahl={wahl} daten={d} onZu={() => setWahl(null)} />
      <LeerenDialog offen={leeren} daten={d} onZu={() => setLeeren(false)} />
      {backup.data ? (
        <Rueckfrage offen={sichern} titel="Sicherung jetzt erstellen" knopf="Jetzt sichern" pfad="backup/jetzt/" onZu={() => setSichern(false)}
          text={<p className="m-0">Datenbank, Dokumente und Löschliste werden jetzt gesichert – wie die nächtliche Sicherung. EPM bleibt dabei erreichbar.</p>} />
      ) : null}
    </Seite>
  );
}
