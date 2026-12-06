/**
 * Entwurf 11 · Administration › Backup (F61–F64, Recht „Sicherungen verwalten“, Standard: nur Admin).
 *
 * Sicherungen (täglich 02:00, „Jetzt sichern“), Verschlüsselung mit einem Passwort, das hier festgelegt wird
 * (Festlegung 02.10.2026: symmetrisch, GnuPG/AES-256; das Passwort liegt nur auf dem Server und gehört ausgedruckt in
 * den Tresor), Übertragung in einen WebDAV-Ordner (Nextcloud) im Zeitfenster, Wiederherstellen mit Admin-Passwort und
 * 2FA. Alles läuft als Auftrag über den Systemagenten auf dem Server; Passwörter stehen nie in der Datenbank.
 *
 * Fehlerliste 02.10.2026, Punkt 5: Sicherung herunterladen (der Server legt sie für 2 Stunden als eine Datei bereit),
 * Aufbewahrung 7/14/30 Tage wählbar, heruntergeladene Sicherung wieder hochladen (in Stücken, mit Fortschritt) – z. B.
 * Altdaten auf der Migrationsmaschine importieren, dort sichern, hier hochladen und wiederherstellen.
 * Bestätigungen: Passwort, dazu der Code nur, wenn die Person eine Zwei-Faktor-Anmeldung eingerichtet hat (6.5).
 */
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { LaufendeAuftraege } from "@/components/AuftragFortschritt";
import { useHintergrundarbeit } from "@/lib/laden";
import { dateigroesse, relativ, uhrzeit, zeitpunkt } from "@/lib/format";
import { systemdZeit, zielAufbewahrung } from "@/lib/backup";
import type { Auftrag, Daten, Sicherung, Upload } from "@/lib/backup";
import { Seite } from "@/components/layout/Shell";
import { Chip, Eingabe, Fehleranzeige, Feld, Karte, KartenKopf, Knopf, Laden, Leer, Meldung, Seitenkopf, cx } from "@/components/ui/basis";
import { Dialog } from "@/components/ui/dialog";
import { useHinweis } from "@/components/ui/hinweise";
import { Icon } from "@/components/ui/icon";
import { Begriff } from "@/components/ui/Begriff";
import { Reiter, ReiterInhalt, useReiter } from "@/components/ui/reiter";
import { Sparkline } from "@/components/ui/sparkline";
import { AuftragsTabelle } from "@/components/system/AuftragsTabelle";
import { Rueckfrage, useAuftrag } from "@/components/system/Rueckfrage";
import { AufbewahrungDialog, HerunterladenDialog, HochladenDialog, LoeschenDialog, PasswortDialog, PruefenDialog, WiederherstellenDialog,
  ZeitplanDialog, ZielDialog, ZielEntfernenDialog } from "./backup/Dialoge";

// ---------------------------------------------------------------- Hilfen
function Wert({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(7.5rem,36%)_1fr] gap-3 py-1 text-sm border-b border-rand last:border-b-0">
      <dt className="gedaempft">{label}</dt>
      <dd className="m-0 min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Hochgeladene Dateien, die noch nicht eingelesen sind (z. B. Fenster geschlossen, bevor der Server fertig war) */
function OffeneUploads({ daten, laufend }: { daten: Daten; laufend: Set<string> }) {
  const qc = useQueryClient();
  const melden = useHinweis();
  const fertig = () => void qc.invalidateQueries({ queryKey: ["backup"] });
  const [wahl, setWahl] = useState<Upload | null>(null);
  const [passwort, setPasswort] = useState("");
  const einlesen = useMutation({
    mutationFn: (u: Upload) => api<Auftrag>(`backup/hochladen/${u.upload}/einlesen/`, { body: passwort ? { passwort } : {} }),
    onSuccess: (a) => { fertig(); setWahl(null); setPasswort(""); melden(`${a.name}: Auftrag an den Server übergeben.`); },
  });
  const verwerfen = useMutation({
    mutationFn: (u: Upload) => api(`backup/hochladen/${u.upload}/`, { method: "DELETE" }),
    onSuccess: () => { fertig(); melden("Hochgeladene Datei verworfen."); },
    onError: (e) => melden(e.message, "fehler"),
  });
  const liste = daten.uploads ?? [];
  if (!liste.length) return null;
  const liest = laufend.has("sicherung_einlesen");
  return (
    <Karte className="px-5 py-4 flex flex-col gap-2" data-testid="uploads">
      <KartenKopf titel="Hochgeladen, noch nicht eingelesen" unter="Der Server räumt liegen gebliebene Dateien nach einem Tag selbst auf." />
      {liste.map((u) => (
        <div key={u.upload} className="flex items-center justify-between gap-3 py-1.5 border-b border-rand last:border-b-0 text-sm flex-wrap">
          <span className="min-w-0 break-all">{u.name} <span className="gedaempft num">· {dateigroesse(u.erhalten)}{u.vollstaendig ? "" : ` von ${dateigroesse(u.groesse)}`}
            {u.von ? ` · ${u.von}` : ""}{u.begonnen_am ? ` · ${relativ(u.begonnen_am, true)}` : ""}</span>
            {u.vollstaendig ? null : <Chip art="warn" className="ml-2">unvollständig</Chip>}</span>
          <span className="flex gap-1.5">
            {u.vollstaendig ? <Knopf klein laedt={liest || (einlesen.isPending && einlesen.variables?.upload === u.upload)} disabled={liest}
              onClick={() => { einlesen.reset(); setPasswort(""); setWahl(u); }}>Einlesen</Knopf> : null}
            <Knopf klein variante="geist" disabled={liest} onClick={() => verwerfen.mutate(u)}>Verwerfen</Knopf>
          </span>
        </div>
      ))}
      <Dialog offen={!!wahl} onOffen={(o) => { if (!o) setWahl(null); }} titel="Hochgeladene Sicherung einlesen" breite={520}
        beschreibung={wahl ? `${wahl.name} · ${dateigroesse(wahl.erhalten)}` : undefined}
        fuss={<><Knopf onClick={() => setWahl(null)}>Abbrechen</Knopf>
          <Knopf variante="pri" laedt={einlesen.isPending} onClick={() => wahl && einlesen.mutate(wahl)}>Einlesen</Knopf></>}>
        <div className="flex flex-col gap-3">
          <Feld label="Passwort dieser Sicherung" hinweis="Nur nötig, wenn sie mit einem Passwort verschlüsselt ist, das dieser Server nicht kennt.">
            {(p) => <Eingabe {...p} type="password" autoComplete="off" spellCheck={false} className="num" value={passwort} onChange={(e) => setPasswort(e.target.value)} />}
          </Feld>
          <Fehleranzeige fehler={einlesen.error} />
        </div>
      </Dialog>
    </Karte>
  );
}

// ---------------------------------------------------------------- Teile der Seite
function Kennzahl({ titel, wert, children, testid }: { titel: string; wert: ReactNode; children?: ReactNode; testid?: string }) {
  return (
    <Karte className="px-[1.125rem] py-4 flex flex-col gap-1.5 min-w-0" data-testid={testid}>
      <span className="lbl">{titel}</span>
      <span className="num text-xl font-medium">{wert}</span>
      {children}
    </Karte>
  );
}

function SicherungenTabelle({ daten, onWiederherstellen, onHerunterladen, auswahl, onAuswahl, onLoeschen, loeschtGerade }: { daten: Daten;
  onWiederherstellen: (s: Sicherung) => void; onHerunterladen: (s: Sicherung) => void;
  /** Mehrfachauswahl zum Löschen (Wunsch 10.10.2026); die jüngste Sicherung ist nicht wählbar */
  auswahl: Set<string>; onAuswahl: (a: Set<string>) => void; onLoeschen: () => void; loeschtGerade: boolean }) {
  const bereit = new Set((daten.bereitgestellt ?? []).map((b) => b.stempel));
  const ziel = daten.ziel.eingerichtet;
  const ue = daten.uebertragung;
  if (!daten.sicherungen.length) {
    return <Karte className="px-5 py-4"><Leer>{daten.status.vorhanden ? "Noch keine Sicherung auf dem Server." : "Der Server hat noch keinen Stand der Sicherungen gemeldet."}</Leer></Karte>;
  }
  const juengste = daten.sicherungen[0].stempel;
  const waehlbar = daten.sicherungen.filter((s) => s.stempel !== juengste);
  const alle = waehlbar.length > 0 && waehlbar.every((s) => auswahl.has(s.stempel));
  const groesse = daten.sicherungen.filter((s) => auswahl.has(s.stempel)).reduce((n, s) => n + s.groesse, 0);
  const umschalten = (st: string, an: boolean) => { const n = new Set(auswahl); if (an) n.add(st); else n.delete(st); onAuswahl(n); };
  return (
    <Karte className="overflow-x-auto" data-testid="sicherungen">
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-rand flex-wrap" data-testid="auswahl-leiste">
        <span className="text-sm gedaempft">{auswahl.size ? <><strong className="text-tinte">{auswahl.size} ausgewählt</strong> · {dateigroesse(groesse)}</>
          : `${daten.sicherungen.length} Sicherungen · zum Löschen links ankreuzen (die jüngste bleibt immer)`}</span>
        <span className="flex gap-2">
          {auswahl.size ? <Knopf klein variante="geist" onClick={() => onAuswahl(new Set())}>Auswahl aufheben</Knopf> : null}
          <Knopf klein variante="dng" disabled={!auswahl.size || loeschtGerade || !daten.agent.verzeichnis} laedt={loeschtGerade}
            onClick={onLoeschen} data-testid="auswahl-loeschen">
            {auswahl.size ? `${auswahl.size} ${auswahl.size === 1 ? "Sicherung" : "Sicherungen"} löschen` : "Sicherungen löschen"}</Knopf>
        </span>
      </div>
      <table className="tabelle">
        <thead><tr><th className="th w-8"><input type="checkbox" aria-label="Alle Sicherungen auswählen (außer der jüngsten)" data-testid="alle-waehlen"
          checked={alle} disabled={!waehlbar.length} onChange={(e) => onAuswahl(e.target.checked ? new Set(waehlbar.map((s) => s.stempel)) : new Set())} /></th>
          <th className="th">Zeitpunkt</th><th className="th">Art</th><th className="th text-right">Größe</th><th className="th">Schutz</th>
          <th className="th">{daten.ziel.hersteller === "nextcloud" ? "Nextcloud" : "Übertragung"}</th><th className="th" /></tr></thead>
        <tbody>
          {daten.sicherungen.map((s) => (
            <tr key={s.stempel} data-testid={`sicherung-${s.stempel}`} className={auswahl.has(s.stempel) ? "bg-fehler-bg/40" : undefined}>
              <td className="td">{s.stempel === juengste
                ? <input type="checkbox" disabled aria-label="Die jüngste Sicherung bleibt immer" title="Die jüngste Sicherung bleibt immer" />
                : <input type="checkbox" checked={auswahl.has(s.stempel)} aria-label={`Sicherung vom ${zeitpunkt(s.zeitpunkt)} auswählen`}
                  data-testid={`waehlen-${s.stempel}`} onChange={(e) => umschalten(s.stempel, e.target.checked)} />}</td>
              <td className="td num">{zeitpunkt(s.zeitpunkt)}</td>
              <td className="td text-text2">{s.art_name}{s.ausgeloest_von ? ` · ${s.ausgeloest_von}` : ""}
                {s.basis ? <Chip className="ml-1.5" title={`Datenbank vollständig, Dokumente nur die Änderungen seit der Vollsicherung ${s.basis} – zum Wiederherstellen werden beide verwendet`}>Teil</Chip>
                  : <Chip className="ml-1.5" title="Datenbank und alle Dokumente">Voll</Chip>}</td>
              <td className="td num text-right">{dateigroesse(s.groesse)}</td>
              <td className="td">{s.verschluesselt
                ? <Chip art="akzent" title={`Passwort Nr. ${s.passwort_nr ?? "?"}`}><Icon name="schloss" groesse={12} />verschlüsselt</Chip>
                : <Chip art="warn"><Icon name="warnung" groesse={12} />unverschlüsselt</Chip>}</td>
              <td className="td">{!ziel ? <span className="gedaempft">—</span>
                : s.uebertragen ? <Chip art="ok"><Icon name="haken" groesse={12} />übertragen {relativ(s.uebertragen_am, true).replace("heute, ", "")}</Chip>
                  : !s.verschluesselt || s.verfahren !== "gpg" ? <span className="text-xs gedaempft">wird nicht übertragen</span>
                    : ue.laeuft ? <Chip art="warn"><Icon name="sanduhr" groesse={12} />wird übertragen</Chip>
                      : <Chip art="warn"><Icon name="uhr" groesse={12} />wartet auf Zeitfenster</Chip>}</td>
              <td className="td text-right whitespace-nowrap">
                <Knopf klein icon="herunterladen" className="mr-1.5" onClick={() => onHerunterladen(s)}
                  aria-label={`Sicherung vom ${zeitpunkt(s.zeitpunkt)} herunterladen`}>{bereit.has(s.stempel) ? "Liegt bereit" : "Herunterladen"}</Knopf>
                <Knopf klein disabled={!s.wiederherstellbar} title={s.wiederherstellbar ? undefined : `nicht möglich: ${s.nicht_wiederherstellbar_weil}`}
                  onClick={() => onWiederherstellen(s)} aria-label={`Sicherung vom ${zeitpunkt(s.zeitpunkt)} wiederherstellen`}>Wiederherstellen</Knopf>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Karte>
  );
}

function Verschluesselung({ daten, onPasswort, onPruefen }: { daten: Daten; onPasswort: () => void; onPruefen: () => void }) {
  const v = daten.verschluesselung;
  const aktuell = v.versionen.find((x) => x.nr === v.aktuell);
  return (
    <Karte className="px-5 py-4 flex flex-col gap-3" data-testid="verschluesselung">
      <KartenKopf titel="Verschlüsselung" unter={v.verfahren || "GnuPG (OpenPGP), AES-256, symmetrisch mit Passwort"}
        rechts={v.eingerichtet ? <Chip art="ok"><Icon name="schloss" groesse={12} />eingerichtet</Chip> : <Chip art="warn">nicht eingerichtet</Chip>} />
      {v.eingerichtet && aktuell ? (
        <p className="m-0 text-sm">Sicherungs-Passwort <strong>Nr. {aktuell.nr}</strong>, festgelegt {relativ(aktuell.gesetzt_am, true)}
          {aktuell.gesetzt_von ? ` von ${aktuell.gesetzt_von}` : ""}. Es liegt nur auf dem Server; der Ausdruck gehört in den Tresor.</p>
      ) : (
        <Meldung art="warn">Noch kein Sicherungs-Passwort. Die Sicherungen sind deshalb nicht verschlüsselt und werden nicht übertragen.</Meldung>
      )}
      {daten.gpg === false ? <Meldung art="fehler">GnuPG fehlt auf dem Server (<code>sudo apt install gnupg</code>) – ohne GnuPG wird nicht verschlüsselt.</Meldung> : null}
      {v.versionen.length ? (
        <table className="tabelle">
          <thead><tr><th className="th">Nr.</th><th className="th">festgelegt</th><th className="th">von</th><th className="th text-right">Sicherungen</th><th className="th" /></tr></thead>
          <tbody>{[...v.versionen].reverse().map((x) => (
            <tr key={x.nr}><td className="td num">{x.nr}</td><td className="td text-[0.8125rem]">{zeitpunkt(x.gesetzt_am)}</td>
              <td className="td text-[0.8125rem]">{x.gesetzt_von || "—"}</td><td className="td num text-right">{x.sicherungen}</td>
              <td className="td">{x.nr === v.aktuell ? <Chip art="akzent">aktuell</Chip> : x.entfernt_am ? <Chip>entfernt</Chip>
                : <Chip>für ältere Sicherungen</Chip>}</td></tr>))}</tbody>
        </table>
      ) : null}
      <div className="flex gap-2 flex-wrap">
        <Knopf variante={v.eingerichtet ? "sec" : "pri"} icon="schloss" onClick={onPasswort}>{v.eingerichtet ? "Neues Passwort festlegen" : "Passwort festlegen"}</Knopf>
        {v.eingerichtet ? <Knopf onClick={onPruefen}>Passwort prüfen</Knopf> : null}
      </div>
    </Karte>
  );
}

function UebertragungKarte({ daten, offen, onZiel, onEntfernen, onUebertragen }: { daten: Daten; offen: Set<string>;
  onZiel: () => void; onEntfernen: () => void; onUebertragen: () => void }) {
  const z = daten.ziel;
  const u = daten.uebertragung;
  const testen = useAuftrag("backup/ziel/testen/");
  return (
    <Karte className="px-5 py-4 flex flex-col gap-3" data-testid="uebertragung">
      <KartenKopf titel="Übertragung" unter={<>Kopie der verschlüsselten Sicherungen in das <Begriff name="uebertragungsziel">Übertragungsziel</Begriff> (WebDAV, rclone); ältere entfernt der Server dort nach der Aufbewahrung</>}
        rechts={z.eingerichtet ? (u.letzter_fehler ? <Chip art="fehler">Fehler</Chip> : u.laeuft ? <Chip art="warn">läuft</Chip> : <Chip art="ok">eingerichtet</Chip>)
          : <Chip art="warn">kein Ziel</Chip>} />
      {z.eingerichtet ? (
        <dl className="m-0">
          <Wert label="Adresse"><span className="num text-[0.8125rem] break-all">{z.url}</span></Wert>
          <Wert label="Benutzer · Ordner">{z.benutzer} · {z.ordner ? `/${z.ordner}` : "/"}</Wert>
          <Wert label="Zeitfenster">{z.von === z.bis ? "ganztägig" : `${z.von}–${z.bis} Uhr`}{u.im_zeitfenster ? <span className="gedaempft"> · gerade offen</span>
            : u.naechstes_fenster ? <span className="gedaempft"> · nächstes {relativ(u.naechstes_fenster, true)}</span> : null}</Wert>
          <Wert label="Aufbewahrung im Ziel"><span data-testid="ziel-aufbewahrung">{zielAufbewahrung(z.aufbewahrung_tage)}</span>
            {u.im_ziel_entfernt ? <span className="gedaempft"> · zuletzt {u.im_ziel_entfernt.anzahl} ältere entfernt, {relativ(u.im_ziel_entfernt.am, true)}</span> : null}</Wert>
          <Wert label="Zuletzt übertragen">{u.letzter_erfolg ? relativ(u.letzter_erfolg, true) : "noch nie"}
            {u.offen ? <span className="gedaempft"> · {u.offen} Sicherung{u.offen === 1 ? "" : "en"} ausstehend</span> : null}</Wert>
          {u.letzter_fehler ? <Wert label="Letzter Fehler"><span className="text-fehler">{u.letzter_fehler}</span>
            {u.letzter_versuch ? <span className="gedaempft"> ({relativ(u.letzter_versuch, true)})</span> : null}</Wert> : null}
          {z.gesetzt_von ? <Wert label="Festgelegt">{relativ(z.gesetzt_am, true)} von {z.gesetzt_von}</Wert> : null}
        </dl>
      ) : (
        <Meldung art="warn">Noch kein Übertragungsziel – Sicherungen liegen nur auf dem Server.</Meldung>
      )}
      {u.rclone === false ? <Meldung art="fehler">rclone fehlt auf dem Server (<code>sudo apt install rclone</code>).</Meldung> : null}
      <Fehleranzeige fehler={testen.error} />
      <div className="flex gap-2 flex-wrap">
        <Knopf variante={z.eingerichtet ? "sec" : "pri"} icon="stift" onClick={onZiel}>{z.eingerichtet ? "Ziel ändern" : "Ziel festlegen"}</Knopf>
        {z.eingerichtet ? (
          <>
            <Knopf laedt={testen.isPending || offen.has("sicherung_ziel_testen")} disabled={offen.has("sicherung_ziel_testen")}
              onClick={() => testen.mutate({})}>Verbindung testen</Knopf>
            <Knopf icon="hochladen" disabled={!daten.verschluesselung.eingerichtet || offen.has("sicherung_uebertragen")}
              laedt={offen.has("sicherung_uebertragen")} onClick={onUebertragen}>Jetzt übertragen</Knopf>
            <Knopf variante="geist" onClick={onEntfernen}>Ziel entfernen</Knopf>
          </>
        ) : null}
      </div>
    </Karte>
  );
}

// ---------------------------------------------------------------- Größe der Sicherungen (klein, groß im Dialog)
function GroessenDiagramm({ daten }: { daten: Daten }) {
  const liste = [...daten.sicherungen].reverse();
  const max = Math.max(1, ...liste.map((s) => s.groesse));
  const H = 220;
  return (
    <div className="flex flex-col gap-2" data-testid="groessen-diagramm">
      <div className="flex items-end gap-1 overflow-x-auto pb-1" style={{ height: `${H / 16}rem` }} role="img"
        aria-label={`Größe der ${liste.length} Sicherungen, größte ${dateigroesse(max)}`}>
        {liste.map((s) => (
          <div key={s.stempel} className="flex flex-col items-center justify-end h-full min-w-[1.5rem] grow" title={`${zeitpunkt(s.zeitpunkt)} · ${dateigroesse(s.groesse)}`}>
            <span className="text-[0.625rem] gedaempft num whitespace-nowrap">{dateigroesse(s.groesse)}</span>
            <div className={cx("w-full rounded-t", s.verschluesselt ? "bg-akzent" : "bg-warn")} style={{ height: `${Math.max(2, (s.groesse / max) * (H - 40))}px` }} />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-xs gedaempft"><span>{liste.length ? zeitpunkt(liste[0].zeitpunkt) : ""}</span>
        <span>{liste.length ? zeitpunkt(liste[liste.length - 1].zeitpunkt) : ""}</span></div>
      <span className="text-xs gedaempft">Blau: verschlüsselt · Gelb: unverschlüsselt. Wächst die Größe sprunghaft, lohnt ein Blick auf neue Dokumente.</span>
    </div>
  );
}

// ---------------------------------------------------------------- Seite
type Offen = null | "jetzt" | "passwort" | "pruefen" | "ziel" | "ziel_entfernen" | "uebertragen" | "aufbewahrung" | "hochladen" | "loeschen" | "groessen"
  | "zeitplan";
type BackupReiter = "sicherungen" | "verschluesselung" | "uebertragung" | "taetigkeiten";
const BACKUP_REITER: BackupReiter[] = ["sicherungen", "verschluesselung", "uebertragung", "taetigkeiten"];

export function Backup() {
  const qc = useQueryClient();
  const daten = useQuery({
    queryKey: ["backup"],
    queryFn: () => api<Daten>("backup/", { hintergrund: true }),
    refetchInterval: (q) => ((q.state.data?.auftraege ?? []).some((a) => a.offen) ? 3000 : 30_000),
    retry: false,
  });
  // Solange ein Auftrag läuft (Sicherung, Übertragung, Wiederherstellung), bleibt der Ladebalken oben in Bewegung (F124)
  useHintergrundarbeit("backup-auftraege", (daten.data?.auftraege ?? []).some((a) => a.offen));
  const [offen, setOffen] = useState<Offen>(null);
  const [wahl, setWahl] = useState<Sicherung | null>(null);
  const [laden, setLaden] = useState<string | null>(null);
  const [auswahl, setAuswahlRoh] = useState<Set<string>>(new Set());
  const [reiter, setReiter] = useReiter(BACKUP_REITER);
  const d = daten.data;
  // nur Sicherungen, die es (noch) gibt, bleiben ausgewählt
  const vorhanden = useMemo(() => new Set((d?.sicherungen ?? []).slice(1).map((s) => s.stempel)), [d]);
  const gewaehlt = useMemo(() => new Set([...auswahl].filter((s) => vorhanden.has(s))), [auswahl, vorhanden]);
  const setAuswahl = (a: Set<string>) => setAuswahlRoh(a);
  const laufend = useMemo(() => new Set((d?.auftraege ?? []).filter((a) => a.offen).map((a) => a.aktion)), [d]);
  // Ist ein Auftrag fertig geworden, auch den Hinweis an alle Benutzer neu laden (Wiederherstellen setzt ihn)
  const vorher = useRef("");
  const jetzt = [...laufend].sort().join(",");
  useEffect(() => {
    if (vorher.current !== jetzt) void qc.invalidateQueries({ queryKey: ["systemhinweis"] });
    vorher.current = jetzt;
  }, [jetzt, qc]);

  if (!d) {
    return (
      <Seite pfad={[{ text: "Administration", zu: "/admin" }, { text: "Backup" }]}>
        <Seitenkopf titel="Backup und Wiederherstellung" />
        {daten.error ? <Fehleranzeige fehler={daten.error} /> : <Laden />}
      </Seite>
    );
  }
  const sp = d.speicher;
  const belegtProzent = sp.belegt != null && sp.gesamt ? Math.round((100 * sp.belegt) / sp.gesamt) : null;
  const letzte = d.letzte;
  const z = d.ziel;
  const u = d.uebertragung;
  const naechste = systemdZeit(d.naechste_sicherung);
  const wiederherstellen = d.auftraege.find((a) => a.aktion === "wiederherstellen" && a.offen);

  return (
    <Seite pfad={[{ text: "Administration", zu: "/admin" }, { text: "Backup" }]}>
      <Seitenkopf titel="Backup und Wiederherstellung"
        unter={`Datenbank, Dokumente und Löschliste ${d.zeitplan?.tage === "werktags" ? "werktags" : "täglich"} um ${d.zeitplan?.uhrzeit ?? "02:00"}${d.aufbewahrung_tage ? `, ${d.aufbewahrung_tage} Tage auf dem Server` : ""}${
          d.verschluesselung.eingerichtet ? ", verschlüsselt" : ""}${z.eingerichtet ? ", Kopie im Übertragungsziel" : ""}.`}
        rechts={<>
          <Knopf icon="hochladen" disabled={!d.agent.verzeichnis} onClick={() => setOffen("hochladen")}>Sicherung hochladen</Knopf>
          <Knopf variante="pri" icon="backup" laedt={laufend.has("sicherung")} disabled={laufend.has("sicherung") || !d.agent.verzeichnis}
            onClick={() => setOffen("jetzt")}>Jetzt sichern</Knopf></>} />
      {/* laufende Tätigkeiten mit geschätztem Fortschritt (Wunsch 08.10.2026) */}
      <LaufendeAuftraege liste={d.auftraege} />

      {wiederherstellen ? (
        <Meldung art="warn"><span data-testid="wiederherstellen-laeuft"><strong>Wiederherstellen läuft</strong> ({wiederherstellen.parameter.stempel}):
          EPM ist gleich einige Minuten nicht erreichbar. Danach müssen sich alle neu anmelden.</span></Meldung>
      ) : null}
      {daten.error && wiederherstellen ? <Meldung art="info">EPM startet gerade mit der wiederhergestellten Sicherung …</Meldung> : <Fehleranzeige fehler={daten.error} />}
      {!d.agent.verzeichnis ? (
        <Meldung art="fehler">Das Auftragsverzeichnis fehlt. Sicherungen lassen sich erst steuern, wenn auf dem Server einmal
          <code> sudo epm-update</code> (bzw. <code>rollout/04-projekt.sh</code>) gelaufen ist.</Meldung>
      ) : !d.status.vorhanden || !d.status.aktuell ? (
        <Meldung art="warn"><span data-testid="agent-fehlt">Der Systemagent auf dem Server meldet keinen aktuellen Stand der Sicherungen
          {d.status.zeit ? ` (zuletzt ${relativ(d.status.zeit, true)})` : ""}. Aufträge warten, bis er wieder läuft
          (<code>systemctl status epm-systemstatus.timer epm-systemagent.path</code>).</span></Meldung>
      ) : null}
      {d.kurz.zustand !== "ok" && d.status.vorhanden ? (
        <Meldung art={d.kurz.zustand === "fehler" ? "fehler" : "warn"}>
          <span data-testid="backup-hinweise">{d.kurz.hinweise.map((h, i) => <Fragment key={h}>{i ? <br /> : null}{h}</Fragment>)}</span>
        </Meldung>
      ) : null}

      <Reiter label="Bereiche der Backup-Seite" wert={reiter} onWahl={setReiter} testid="backup-reiter" eintraege={[
        { wert: "sicherungen", text: "Sicherungen", zahl: d.sicherungen.length || undefined },
        { wert: "verschluesselung", text: "Verschlüsselung", zahl: d.verschluesselung.eingerichtet ? undefined : 1, warn: true },
        { wert: "uebertragung", text: "Übertragung", zahl: !z.eingerichtet || u.letzter_fehler ? 1 : undefined, warn: true },
        { wert: "taetigkeiten", text: "Tätigkeiten", zahl: d.auftraege.filter((a) => a.offen).length || undefined },
      ]} />

      {reiter === "sicherungen" ? (
        <ReiterInhalt testid="reiter-sicherungen">
          <div className="stapel grid grid-cols-1 md:grid-cols-3 gap-4" data-testid="kennzahlen">
            <Kennzahl titel="Letzte Sicherung" testid="letzte-sicherung" wert={letzte ? relativ(letzte.zeitpunkt, true) : "—"}>
              {letzte ? (
                <span className="flex gap-1.5 flex-wrap items-center">
                  <Chip art={d.kurz.zustand === "fehler" ? "fehler" : "ok"}>{d.kurz.zustand === "fehler" ? <Icon name="warnung" groesse={12} /> : <Icon name="haken" groesse={12} />}
                    {d.nachts_fehlgeschlagen ? "nächtliche fehlgeschlagen" : d.kurz.zustand === "fehler" ? "zu alt" : "erfolgreich"}</Chip>
                  <span className="text-[0.8125rem] gedaempft">{letzte.art_name} · {dateigroesse(letzte.groesse)}</span>
                </span>
              ) : <span className="text-[0.8125rem] gedaempft">noch keine Sicherung</span>}
              {naechste ? <span className="text-[0.8125rem] gedaempft">nächste: {naechste}</span> : null}
              <span className="text-[0.8125rem] flex items-center gap-2 flex-wrap" data-testid="zeitplan">
                <span>Zeitplan: <strong className="num">{d.zeitplan?.tage === "werktags" ? "werktags" : "täglich"} {d.zeitplan?.uhrzeit ?? "02:00"}</strong></span>
                <Knopf klein disabled={!d.agent.verzeichnis || laufend.has("sicherung_zeitplan")} laedt={laufend.has("sicherung_zeitplan")}
                  onClick={() => setOffen("zeitplan")}>Ändern</Knopf>
              </span>
              {d.zeitplan?.hinweis ? <span className="text-[0.8125rem] text-warn">{d.zeitplan.hinweis}</span> : null}
            </Kennzahl>
            <Kennzahl titel={z.hersteller === "nextcloud" ? "Übertragung Nextcloud" : "Übertragung"} testid="letzte-uebertragung"
              wert={z.eingerichtet ? (u.letzter_erfolg ? relativ(u.letzter_erfolg, true) : "noch nie") : "—"}>
              <span className="text-[0.8125rem] gedaempft">{!z.eingerichtet ? "kein Ziel festgelegt"
                : u.laeuft ? "läuft gerade" : z.von === z.bis ? "Zeitfenster ganztägig" : `Zeitfenster ${z.von}–${z.bis}${u.im_zeitfenster ? " (offen)" : ""}`}</span>
              {u.letzter_fehler ? <span className="text-[0.8125rem] text-fehler">{u.letzter_fehler}</span> : null}
            </Kennzahl>
            <Kennzahl titel="Speicher" testid="speicher" wert={sp.belegt != null && sp.gesamt
              ? <>{dateigroesse(sp.belegt)} <span className="text-sm font-normal gedaempft">belegt von</span> {dateigroesse(sp.gesamt)}</> : "—"}>
              {belegtProzent != null ? (
                <div className="h-1.5 rounded-full bg-fein overflow-hidden" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={belegtProzent}
                  aria-label={`Speicher belegt: ${belegtProzent} %`}>
                  <div className={cx("h-full rounded-full", belegtProzent < 80 ? "bg-akzent" : belegtProzent < 90 ? "bg-warn" : "bg-fehler")}
                    style={{ width: `${Math.max(2, belegtProzent)}%` }} />
                </div>
              ) : null}
              <span className="text-[0.8125rem] gedaempft">Sicherungen: {dateigroesse(sp.sicherungen ?? 0)} · {d.sicherungen.length} vorhanden</span>
              {d.sicherungen.length > 1 ? (
                <button type="button" className="bg-transparent border-0 p-0 cursor-pointer text-left flex flex-col gap-1" data-testid="groessen-klein"
                  onClick={() => setOffen("groessen")} aria-label="Größe der Sicherungen – größer anzeigen">
                  <Sparkline balken werte={[...d.sicherungen].reverse().map((s) => s.groesse)} hoehe={28} label="Größe der Sicherungen" />
                  <span className="text-xs text-akzent-text">Größe je Sicherung · größer anzeigen</span>
                </button>
              ) : null}
              <span className="text-[0.8125rem] flex items-center gap-2 flex-wrap" data-testid="aufbewahrung">
                <span>Aufbewahrung: <strong className="num">{d.aufbewahrung_tage ?? "—"} Tage</strong></span>
                <Knopf klein disabled={!d.agent.verzeichnis || laufend.has("sicherung_aufbewahrung")} laedt={laufend.has("sicherung_aufbewahrung")}
                  onClick={() => setOffen("aufbewahrung")}>Ändern</Knopf>
              </span>
            </Kennzahl>
          </div>

          <SicherungenTabelle daten={d} onWiederherstellen={setWahl} onHerunterladen={(s) => setLaden(s.stempel)}
            auswahl={gewaehlt} onAuswahl={setAuswahl} onLoeschen={() => setOffen("loeschen")} loeschtGerade={laufend.has("sicherung_loeschen")} />
          <OffeneUploads daten={d} laufend={laufend} />

          <div className="flex gap-2.5 px-4 py-3 rounded-lg bg-fehler-bg text-fehler text-sm leading-normal items-start" data-testid="warnung-wiederherstellen">
            <Icon name="warnung" groesse={18} />
            <span><strong>Wiederherstellen ersetzt den aktuellen Datenbestand.</strong> Vorher wird automatisch eine Sicherung des jetzigen Stands
              angelegt. Zum Bestätigen müssen das eigene Passwort und der 2FA-Code eingegeben werden.</span>
          </div>
        </ReiterInhalt>
      ) : null}
      {reiter === "verschluesselung" ? (
        <ReiterInhalt testid="reiter-verschluesselung">
          <Verschluesselung daten={d} onPasswort={() => setOffen("passwort")} onPruefen={() => setOffen("pruefen")} />
        </ReiterInhalt>
      ) : null}
      {reiter === "uebertragung" ? (
        <ReiterInhalt testid="reiter-uebertragung">
          <UebertragungKarte daten={d} offen={laufend} onZiel={() => setOffen("ziel")} onEntfernen={() => setOffen("ziel_entfernen")}
            onUebertragen={() => setOffen("uebertragen")} />
        </ReiterInhalt>
      ) : null}
      {reiter === "taetigkeiten" ? (
        <ReiterInhalt testid="reiter-taetigkeiten">
          <AuftragsTabelle liste={d.auftraege} bereich="backup" titel="Tätigkeiten" unter="Die letzten 20 – vollständig im Audit-Log (Gruppe „Backup“)."
            zusatz={(a) => a.parameter.stempel ? <span className="text-xs gedaempft"> · {a.parameter.stempel}</span> : null} />
        </ReiterInhalt>
      ) : null}
      {d.probelauf ? <span className="text-xs gedaempft">Testumgebung: Der Systemagent läuft im Probelauf; Sicherung, Übertragung und Wiederherstellen sind echt.</span> : null}
      <span className="text-xs gedaempft">Stand vom Server {d.status.zeit ? `um ${uhrzeit(d.status.zeit)} Uhr` : "—"} · wird alle 30 Sekunden neu geladen.</span>

      <Rueckfrage offen={offen === "jetzt"} titel="Sicherung jetzt erstellen" knopf="Jetzt sichern" pfad="backup/jetzt/" onZu={() => setOffen(null)}
        text={<p className="m-0">Datenbank, Dokumente und Löschliste werden jetzt gesichert – wie die nächtliche Sicherung
          {d.verschluesselung.eingerichtet ? ", verschlüsselt mit dem Sicherungs-Passwort" : ", aber unverschlüsselt (kein Sicherungs-Passwort festgelegt)"}.
          EPM bleibt dabei erreichbar.</p>} />
      <Rueckfrage offen={offen === "uebertragen"} titel="Sicherungen jetzt übertragen" knopf="Jetzt übertragen" pfad="backup/uebertragen/"
        onZu={() => setOffen(null)}
        text={<p className="m-0">Alle noch nicht übertragenen verschlüsselten Sicherungen ({u.offen ?? 0}) werden jetzt zum Ziel kopiert – auch außerhalb
          des Zeitfensters. Das kann je nach Größe dauern und belastet die Leitung.</p>} />
      <PasswortDialog offen={offen === "passwort"} daten={d} onZu={() => setOffen(null)} />
      <PruefenDialog offen={offen === "pruefen"} onZu={() => setOffen(null)} />
      <ZielDialog offen={offen === "ziel"} ziel={z} onZu={() => setOffen(null)} />
      <ZielEntfernenDialog offen={offen === "ziel_entfernen"} onZu={() => setOffen(null)} />
      <WiederherstellenDialog s={wahl} daten={d} onZu={() => setWahl(null)} />
      <HerunterladenDialog s={d.sicherungen.find((x) => x.stempel === laden) ?? null} daten={d} onZu={() => setLaden(null)} />
      <AufbewahrungDialog offen={offen === "aufbewahrung"} daten={d} onZu={() => setOffen(null)} />
      <HochladenDialog offen={offen === "hochladen"} daten={d} onZu={() => setOffen(null)} />
      <ZeitplanDialog offen={offen === "zeitplan"} daten={d} onZu={() => setOffen(null)} />
      <LoeschenDialog offen={offen === "loeschen"} daten={d} auswahl={gewaehlt} onZu={() => setOffen(null)} onFertig={() => setAuswahl(new Set())} />
      <Dialog offen={offen === "groessen"} onOffen={(o) => { if (!o) setOffen(null); }} titel="Größe der Sicherungen" breite={960}
        beschreibung={`${d.sicherungen.length} Sicherungen auf dem Server, zusammen ${dateigroesse(sp.sicherungen ?? 0)}`}>
        <GroessenDiagramm daten={d} />
      </Dialog>
    </Seite>
  );
}
