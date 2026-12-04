/**
 * Administration › System › Software (aus SystemWartung.tsx, 04.12.2026, unverändert): Versionen mit Zurückschalten,
 * Update-Paket einspielen oder erstellen, OCR-Modelle hochladen – in Stücken, mit Fortsetzen nach Abbruch.
 */
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiFehler, api } from "@/lib/api";
import { dateigroesse, relativ, uhrzeit, zeitpunkt } from "@/lib/format";
import { Chip, Karte, KartenKopf, Knopf, Meldung } from "@/components/ui/basis";
import { useHinweis } from "@/components/ui/hinweise";
import { Icon } from "@/components/ui/icon";
import { Begriff } from "@/components/ui/Begriff";
import type { Uebersicht } from "@/lib/system";
import { AuftragDialog, Zeile } from "./SystemWartung";

const warten = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- Hochladen in Stücken (wie bei den Sicherungen)
export type Upload = NonNullable<Uebersicht["uploads"]>[number];

/** Datei in Stücken hochladen; setzt nach einer Unterbrechung an der Stelle fort, die der Server meldet. */
function useStueckweise(art: "paket" | "ocr") {
  const qc = useQueryClient();
  const abbruch = useRef(false);
  const [stand, setStand] = useState<{ upload?: string; erhalten: number; laeuft: boolean; fehler?: string }>({ erhalten: 0, laeuft: false });
  const start = async (datei: File, teil: number) => {
    abbruch.current = false;
    let upload = stand.upload;
    let versatz = stand.erhalten;
    setStand((s) => ({ ...s, laeuft: true, fehler: undefined }));
    try {
      if (!upload) {
        const r = await api<{ upload: string; erhalten: number }>("system/hochladen/", { body: { art, name: datei.name, groesse: datei.size } });
        upload = r.upload;
        versatz = r.erhalten;
      }
      let versuche = 0;
      while (versatz < datei.size) {
        if (abbruch.current) return null;
        try {
          const r = await api<{ erhalten: number }>(`system/hochladen/${upload}/?versatz=${versatz}`, { method: "PUT", roh: datei.slice(versatz, versatz + teil) });
          versatz = r.erhalten;
          versuche = 0;
        } catch (e) {
          const erhalten = e instanceof ApiFehler && e.status === 409 ? (e.daten as { erhalten?: number } | null)?.erhalten : undefined;
          if (typeof erhalten === "number") { versatz = erhalten; continue; }
          if (e instanceof ApiFehler || ++versuche > 5) throw e;
          await warten(1500 * versuche);
        }
        setStand({ upload, erhalten: versatz, laeuft: true });
      }
      setStand({ upload, erhalten: versatz, laeuft: false });
      void qc.invalidateQueries({ queryKey: ["system", "uebersicht"] });
      return upload;
    } catch (e) {
      setStand({ upload, erhalten: versatz, laeuft: false, fehler: e instanceof Error && e.message ? e.message : "Die Verbindung wurde unterbrochen." });
      return null;
    }
  };
  const zuruecksetzen = () => { abbruch.current = true; setStand({ erhalten: 0, laeuft: false }); };
  return { stand, start, zuruecksetzen };
}

/** Datei wählen, hochladen, danach einspielen (Auftrag) – für Update-Pakete und OCR-Modelle */
function HochladenKarte({ art, titel, unter, hinweis, knopf, daten, offen, testid, children }: {
  art: "paket" | "ocr"; titel: string; unter: ReactNode; hinweis: string; knopf: string; daten: Uebersicht; offen: Set<string>; testid: string;
  children?: ReactNode;
}) {
  const qc = useQueryClient();
  const melden = useHinweis();
  const eingabe = useRef<HTMLInputElement>(null);
  const [datei, setDatei] = useState<File | null>(null);
  const [einspielen, setEinspielen] = useState<Upload | null>(null);
  const { stand, start, zuruecksetzen } = useStueckweise(art);
  const max = daten.upload?.max?.[art] ?? 0;
  const teil = daten.upload?.teil ?? 4 * 1024 * 1024;
  const falsch = !!datei && !datei.name.toLowerCase().endsWith(".tar");
  const zuGross = !!datei && !!max && datei.size > max;
  const aktion = art === "paket" ? "epm_paket" : "ocr_modelle";
  const liste = (daten.uploads ?? []).filter((u) => u.art === art);
  const verwerfen = useMutation({
    mutationFn: (u: Upload) => api(`system/hochladen/${u.upload}/`, { method: "DELETE" }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["system", "uebersicht"] }); melden("Hochgeladene Datei verworfen."); },
    onError: (e) => melden(e.message, "fehler"),
  });
  const prozent = datei?.size ? Math.min(100, Math.round((100 * stand.erhalten) / datei.size)) : 0;
  const hochladen = async () => {
    if (!datei) return;
    const upload = await start(datei, teil);
    if (upload) {
      setEinspielen({ upload, art, name: datei.name, groesse: datei.size, erhalten: datei.size, vollstaendig: true, von: "", begonnen_am: null });
      setDatei(null);
      zuruecksetzen();
      if (eingabe.current) eingabe.current.value = "";
    }
  };
  return (
    <Karte className="px-5 py-4 flex flex-col gap-3" data-testid={testid}>
      <KartenKopf titel={titel} unter={unter} />
      {children}
      {daten.austausch === false ? <Meldung art="fehler">Die Ordner für das Hoch- und Herunterladen fehlen auf dem Server (einmal „EPM aktualisieren“).</Meldung> : null}
      <div className="flex items-center gap-2.5 flex-wrap">
        <Knopf icon="hochladen" disabled={stand.laeuft} onClick={() => eingabe.current?.click()}>Datei auswählen</Knopf>
        <span className="text-sm min-w-0 break-all">{datei ? <>{datei.name} <span className="gedaempft num">· {dateigroesse(datei.size)}</span></> : <span className="gedaempft">keine Datei gewählt</span>}</span>
        <input ref={eingabe} type="file" hidden aria-label={`Datei: ${titel}`} accept=".tar,application/x-tar"
          onChange={(e) => { setDatei(e.target.files?.[0] ?? null); zuruecksetzen(); }} />
        <Knopf variante="pri" icon="hochladen" laedt={stand.laeuft} disabled={!datei || falsch || zuGross || stand.laeuft || daten.austausch === false}
          onClick={() => void hochladen()}>{stand.upload ? "Fortsetzen" : "Hochladen"}</Knopf>
      </div>
      {falsch ? <span className="text-sm text-fehler" role="alert">Bitte eine .tar-Datei wählen.</span>
        : zuGross ? <span className="text-sm text-fehler" role="alert">Die Datei ist größer als erlaubt ({dateigroesse(max)}).</span>
        : <span className="text-xs gedaempft">{hinweis}</span>}
      {stand.laeuft || stand.upload ? (
        <div className="flex flex-col gap-1.5" data-testid={`${testid}-fortschritt`}>
          <div className="flex justify-between text-sm"><span>{datei?.name}</span><span className="num">{dateigroesse(stand.erhalten)} · {prozent} %</span></div>
          <div className="h-2 rounded-full bg-fein overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={prozent} aria-label="Fortschritt des Hochladens">
            <div className="h-full rounded-full bg-akzent transition-[width]" style={{ width: `${prozent}%` }} />
          </div>
        </div>
      ) : null}
      {stand.fehler ? <Meldung art="fehler">{stand.fehler}{stand.upload ? " Mit „Fortsetzen“ geht es an derselben Stelle weiter." : ""}</Meldung> : null}
      {liste.length ? (
        <div className="flex flex-col" data-testid={`${testid}-uploads`}>
          <span className="text-sm font-semibold">Hochgeladen, noch nicht eingespielt</span>
          {liste.map((u) => (
            <div key={u.upload} className="flex items-center justify-between gap-3 py-1.5 border-b border-rand last:border-b-0 text-sm flex-wrap">
              <span className="min-w-0 break-all">{u.name} <span className="gedaempft num">· {dateigroesse(u.erhalten)}{u.vollstaendig ? "" : ` von ${dateigroesse(u.groesse)}`}
                {u.begonnen_am ? ` · ${relativ(u.begonnen_am, true)}` : ""}</span>{u.vollstaendig ? null : <Chip art="warn" className="ml-2">unvollständig</Chip>}</span>
              <span className="flex gap-1.5">
                {u.vollstaendig ? <Knopf klein variante="pri" disabled={offen.has(`server:${aktion}`)} laedt={offen.has(`server:${aktion}`)}
                  onClick={() => setEinspielen(u)}>{knopf}</Knopf> : null}
                <Knopf klein variante="geist" disabled={offen.has(`server:${aktion}`)} onClick={() => verwerfen.mutate(u)}>Verwerfen</Knopf>
              </span>
            </div>
          ))}
        </div>
      ) : null}
      <AuftragDialog offen={!!einspielen} titel={einspielen ? `${knopf}: ${einspielen.name}` : knopf} aktion={daten.verwaltung?.[aktion]}
        pfad={`system/hochladen/${einspielen?.upload}/einspielen/`} daten={daten} knopf={`Bestätigen: ${knopf}`} onZu={() => setEinspielen(null)}>
        {einspielen ? <Meldung art="info">{einspielen.name} · {dateigroesse(einspielen.groesse)}. Der Server prüft den Inhalt (nur bekannte
          Dateien, Prüfsummen) und zeigt die SHA-256 der Datei in der Ausgabe – mit der Anzeige beim Erstellen vergleichen.</Meldung> : null}
      </AuftragDialog>
    </Karte>
  );
}

// ---------------------------------------------------------------- Software: Version, Zurückschalten, Pakete, OCR-Modelle
export function SoftwareBereich({ daten, offen, onAktualisieren }: { daten: Uebersicht; offen: Set<string>; onAktualisieren: () => void }) {
  const h = daten.host && daten.host.aktuell ? daten.host : null;
  const v = h?.versionen;
  const pakete = h?.pakete;
  const [zurueck, setZurueck] = useState<string | null>(null);
  const [erstellen, setErstellen] = useState(false);
  const [schluessel, setSchluessel] = useState<"zuruecksetzen" | "behalten" | null>(null);
  const ps = h?.paket_schluessel;
  const update = daten.aktionen.find((a) => a.code === "epm_update");
  const ocr = daten.epm.texterkennung?.verfahren?.paddle;
  // die neuesten drei, die laufende und die gute Version; ältere aufklappbar
  const liste = v?.liste ?? [];
  const vorne = liste.filter((x, i) => i < 3 || x.aktiv || x.tag === h?.heilung?.gut);
  const aeltere = liste.filter((x) => !vorne.includes(x));
  const zeile = (x: (typeof liste)[number]) => (
    <tr key={x.tag} data-testid={`version-${x.tag}`}>
      <td className="td num text-[0.8125rem]">{x.tag}</td>
      <td className="td text-[0.8125rem] gedaempft">{x.erstellt.slice(0, 16)}</td>
      <td className="td text-right">{x.tag === h?.heilung?.gut ? <Chip className="mr-1.5" title="gute Version: Rückfall der Selbstheilung">gut</Chip> : null}
        {x.aktiv ? <Chip art="ok">läuft</Chip> : !x.vollstaendig ? <Chip>unvollständig</Chip>
        : <Knopf klein disabled={offen.has("server:epm_zurueck")} onClick={() => setZurueck(x.tag)} aria-label={`Auf ${x.tag} zurückschalten`}>Zurückschalten</Knopf>}</td>
    </tr>);
  const kopf = <thead><tr><th className="th">Version</th><th className="th">gebaut</th><th className="th" /></tr></thead>;
  return (
    <div className="stapel grid grid-cols-1 hd:grid-cols-2 gap-4 items-start">
      <Karte className="px-5 py-4 flex flex-col gap-3" data-testid="versionen-karte">
        <KartenKopf titel="EPM-Version" unter={`läuft: ${v?.aktiv || daten.epm.version}`}
          rechts={update ? <Knopf variante="dng" icon="neustart" disabled={!update.erlaubt || !daten.agent.verzeichnis || offen.has("server:epm_update")}
            laedt={offen.has("server:epm_update")} onClick={onAktualisieren}>EPM aktualisieren</Knopf> : null} />
        {v?.quelle === "paket" ? <Meldung art="info">Dieser Server bekommt Updates nur als Paket von der Test-VM (kein Internet) – rechts „Update-Paket einspielen“.</Meldung> : null}
        {!h ? <span className="text-sm gedaempft">Die Liste der Versionen kommt vom Systemagenten.</span>
          : !v?.verfuegbar ? <Meldung art="warn">Versionen nicht abrufbar{v?.hinweis ? `: ${v.hinweis}` : ""}.</Meldung> : (
          <div className="flex flex-col gap-2" data-testid="versionen">
            <table className="tabelle">{kopf}<tbody>{vorne.map(zeile)}</tbody></table>
            {aeltere.length ? (
              <details>
                <summary className="cursor-pointer text-sm gedaempft">ältere Versionen ({aeltere.length})</summary>
                <table className="tabelle mt-1">{kopf}<tbody>{aeltere.map(zeile)}</tbody></table>
              </details>) : null}
          </div>
        )}
        <span className="text-xs gedaempft">Der Server behält die Images der letzten Versionen und immer die gute Version („gut“, Rückfall der Selbstheilung).
          Zurückschalten dreht Datenbank-Migrationen nicht zurück – deshalb sichert der Server vorher.</span>
      </Karte>

      <div className="flex flex-col gap-4">
        <HochladenKarte art="paket" titel="Update-Paket einspielen" testid="paket-karte" daten={daten} offen={offen} knopf="Einspielen"
          unter={<>Für Server ohne Internet: das <Begriff name="update_paket">Update-Paket</Begriff> der Test-VM hochladen statt per scp – dann prüfen und einspielen (epm-update --paket).</>}
          hinweis="epm-paket-<Version>.tar · der Server prüft Inhalt und Prüfsummen, sichert und stellt um; geht etwas schief, läuft die bisherige Version weiter." />
        <Karte className="px-5 py-4 flex flex-col gap-3" data-testid="paket-erstellen-karte">
          <KartenKopf titel="Update-Paket erstellen" unter="Nur auf der Test-VM: Paket der laufenden, getesteten Version für den Server ohne Internet."
            rechts={<Knopf disabled={!daten.agent.verzeichnis || offen.has("server:epm_paket_erstellen")} laedt={offen.has("server:epm_paket_erstellen")}
              onClick={() => setErstellen(true)}>Paket erstellen</Knopf>} />
          {pakete?.bereit.length ? pakete.bereit.map((p) => (
            <div key={p.datei} className="flex items-center justify-between gap-3 text-sm flex-wrap">
              <span>{p.datei} <span className="gedaempft num">· {dateigroesse(p.groesse)}{p.bis ? ` · bis ${uhrzeit(p.bis)} Uhr` : ""}</span></span>
              <a className="btn sec klein" href={`/api/system/pakete/${p.datei}/`} download><Icon name="herunterladen" />Herunterladen</a>
            </div>
          )) : <span className="text-xs gedaempft">{pakete?.erstellt.length ? `Zuletzt erstellt: ${pakete.erstellt.map((p) => p.tag).join(", ")}. ` : ""}
            Nach dem Erstellen liegt das Paket 2 Stunden zum Herunterladen bereit.</span>}
        </Karte>
        <Karte className="px-5 py-4 flex flex-col gap-3" data-testid="paket-schluessel-karte">
          <KartenKopf titel="Paket-Schlüssel" unter="Update-Pakete sind signiert. Der Server ohne Internet übernimmt den Schlüssel mit dem ersten Paket und nimmt danach nur noch Pakete mit demselben Schlüssel an."
            rechts={ps?.vertraut && !ps.zuruecksetzen && daten.leeren_erlaubt ? <Knopf variante="dng" klein disabled={offen.has("server:paket_schluessel_zuruecksetzen")}
              onClick={() => setSchluessel("zuruecksetzen")}>Zurücksetzen</Knopf> : null} />
          {ps?.zuruecksetzen ? (
            <Meldung art="warn">Zurücksetzen beantragt{ps.zuruecksetzen.von ? ` von ${ps.zuruecksetzen.von}` : ""} – wirksam ab {zeitpunkt(ps.zuruecksetzen.wirksam_ab)}.
              Danach legt das nächste Update-Paket den Schlüssel neu fest. Nicht beantragt? Sofort abbrechen.
              <div className="mt-2"><Knopf klein disabled={offen.has("server:paket_schluessel_behalten")} onClick={() => setSchluessel("behalten")}>Zurücksetzen abbrechen</Knopf></div>
            </Meldung>
          ) : null}
          <dl className="m-0">
            <Zeile label="Gespeicherter Schlüssel">{ps?.vertraut ? <span className="num text-xs break-all">{ps.vertraut}{ps.vertraut_seit ? <span className="gedaempft"> · seit {zeitpunkt(ps.vertraut_seit)}</span> : null}</span>
              : "noch keiner – das erste Update-Paket legt ihn fest"}</Zeile>
            <Zeile label="Eigener Signaturschlüssel">{ps?.bau ? <span className="num text-xs break-all">{ps.bau}</span> : "keiner (wird beim ersten „Paket erstellen“ angelegt – nur Test-VM)"}</Zeile>
          </dl>
          <span className="text-xs gedaempft">Fingerabdrücke vergleichen: der gespeicherte Schlüssel hier muss dem Signaturschlüssel der Test-VM entsprechen.</span>
        </Karte>
        <HochladenKarte art="ocr" titel="OCR-Modelle einspielen" testid="ocr-karte" daten={daten} offen={offen} knopf="Einspielen"
          unter="Modelle der zweiten Texterkennung (PP-OCRv5), offline vorbereitet mit werkzeuge/ocr-modelle.sh – statt scp und epm-ocr-modelle."
          hinweis="epm-ocr-modelle-<Revision>.tar · danach „EPM aktualisieren“, dann baut der Server die Modelle ins Image.">
          <dl className="m-0">
            <Zeile label="Vorrat auf dem Server">{h?.ocr_vorrat?.vorhanden ? `${h.ocr_vorrat.dateien} Dateien · ${dateigroesse(h.ocr_vorrat.groesse)}${h.ocr_vorrat.geaendert ? ` · ${relativ(h.ocr_vorrat.geaendert, true)}` : ""}` : "keiner"}</Zeile>
            <Zeile label="Im laufenden Image">{ocr ? <Chip art={ocr.bereit ? "ok" : "warn"}>{ocr.bereit ? "PP-OCRv5 bereit" : "nur Tesseract"}</Chip> : "—"}</Zeile>
          </dl>
        </HochladenKarte>
      </div>
      <AuftragDialog offen={!!zurueck} titel={`Auf Version ${zurueck} zurückschalten`} aktion={daten.verwaltung?.epm_zurueck}
        pfad="system/versionen/zurueck/" body={{ tag: zurueck }} daten={daten} knopf="Bestätigen und zurückschalten" onZu={() => setZurueck(null)}>
        <Meldung art="warn">EPM läuft danach mit {zurueck} (bisher {v?.aktiv}). Datenbank-Migrationen der neueren Version bleiben.
          Startet die ältere Version damit nicht: die Sicherung von vorher wiederherstellen oder wieder aktualisieren.</Meldung>
      </AuftragDialog>
      <AuftragDialog offen={schluessel === "zuruecksetzen"} titel="Paket-Schlüssel zurücksetzen" aktion={daten.verwaltung?.paket_schluessel_zuruecksetzen}
        pfad="system/pakete/schluessel/zuruecksetzen/" daten={daten} knopf="Zurücksetzen beantragen" onZu={() => setSchluessel(null)}>
        <Meldung art="warn">Nur nötig, wenn der Signaturschlüssel der Test-VM verloren ist (z. B. neu aufgesetzt). Der Server löscht den gespeicherten
          Schlüssel erst nach 24 Stunden; bis dahin sehen alle Benutzer einen Hinweis, und das Zurücksetzen lässt sich abbrechen.</Meldung>
      </AuftragDialog>
      <AuftragDialog offen={schluessel === "behalten"} titel="Zurücksetzen abbrechen" aktion={daten.verwaltung?.paket_schluessel_behalten}
        pfad="system/pakete/schluessel/behalten/" daten={daten} knopf="Abbrechen – Schlüssel behalten" onZu={() => setSchluessel(null)} />
      <AuftragDialog offen={erstellen} titel="Update-Paket erstellen" aktion={daten.verwaltung?.epm_paket_erstellen} pfad="system/pakete/erstellen/"
        daten={daten} knopf="Paket erstellen" onZu={() => setErstellen(false)} />
    </div>
  );
}
