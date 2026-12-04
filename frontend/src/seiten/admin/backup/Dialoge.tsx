/**
 * Dialoge der Seite Administration › Backup (verschoben aus Backup.tsx, 04.12.2026 – unverändert): Sicherungs-Passwort
 * festlegen und prüfen, Übertragungsziel, Wiederherstellen, Herunterladen, Aufbewahrung, Hochladen, Löschen und
 * Zeitplan; dazu die Bestätigung mit Passwort und zweitem Faktor.
 */
import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiFehler, api } from "@/lib/api";
import type { Feldfehler } from "@/lib/api";
import { useIch } from "@/lib/auth";
import { dateigroesse, uhrzeit, zeitpunkt } from "@/lib/format";
import { ZIEL_AUFBEWAHRUNG, zielAufbewahrung } from "@/lib/backup";
import type { Auftrag, Daten, Sicherung, Ziel } from "@/lib/backup";
import { Auswahl, Eingabe, Fehleranzeige, Feld, Knopf, Meldung, Textfeld } from "@/components/ui/basis";
import { Dialog } from "@/components/ui/dialog";
import { useHinweis } from "@/components/ui/hinweise";
import { Icon } from "@/components/ui/icon";
import { PdfDialog } from "@/components/PdfDialog";
import { useZweiterFaktor } from "@/components/ZweiterFaktor";
import type { ZweiterFaktorWert } from "@/components/ZweiterFaktor";
import { ZweiFaktorFehlt } from "@/components/ZweiFaktorFehlt";
import { useAuftrag } from "@/components/system/Rueckfrage";

/** Vorschlag für ein Sicherungs-Passwort: 20 Zeichen ohne verwechselbare (0/O, 1/l/I), in Fünfergruppen – gut
 *  abzuschreiben, etwa 115 Bit Zufall (crypto.getRandomValues, ohne Verzerrung durch Modulo). */
function passwortVorschlag() {
  const zeichen = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const grenze = 256 - (256 % zeichen.length);
  const aus: string[] = [];
  while (aus.length < 20) {
    const zufall = new Uint8Array(32);
    crypto.getRandomValues(zufall);
    for (const z of zufall) if (z < grenze && aus.length < 20) aus.push(zeichen[z % zeichen.length]);
  }
  return [0, 5, 10, 15].map((i) => aus.slice(i, i + 5).join("")).join("-");
}

/** Admin-Passwort und Code (Authenticator oder Notfall-Code) – für Aktionen mit Bestätigung „2fa“. Wer keine
 *  Zwei-Faktor-Anmeldung eingerichtet hat, kann nicht bestätigen und richtet sie zuerst ein (Festlegung 03.10.2026). */
export function Bestaetigung({ kennwort, zf, onKennwort, fehler }: { kennwort: string; zf: ZweiterFaktorWert;
  onKennwort: (s: string) => void; fehler: Feldfehler }) {
  return (
    <>
      <ZweiFaktorFehlt />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
        <Feld label="Ihr Passwort" fehler={fehler.kennwort} pflicht>
          {(p) => <Eingabe {...p} type="password" autoComplete="current-password" value={kennwort} onChange={(e) => onKennwort(e.target.value)} />}
        </Feld>
        {zf.feld(fehler.code)}
      </div>
    </>
  );
}

/** Ist die Bestätigung vollständig ausgefüllt? */
export function useBestaetigt(kennwort: string, zf: ZweiterFaktorWert) {
  const ich = useIch();
  return ich.zweiter_faktor && !!kennwort && zf.bereit;
}

// ---------------------------------------------------------------- Sicherungs-Passwort festlegen
export function PasswortDialog({ offen, daten, onZu }: { offen: boolean; daten: Daten; onZu: () => void }) {
  const [passwort, setPasswort] = useState("");
  const [passwort2, setPasswort2] = useState("");
  const [zeigen, setZeigen] = useState(false);
  const [kennwort, setKennwort] = useState("");
  const zf = useZweiterFaktor();
  const [kennung, setKennung] = useState<string | null>(null);
  const [blatt, setBlatt] = useState(false);
  useEffect(() => {
    if (!offen) { setPasswort(""); setPasswort2(""); setZeigen(false); setKennwort(""); zf.zuruecksetzen(); setKennung(null); setBlatt(false); }
  }, [offen]);
  const los = useAuftrag("backup/passwort/", (a) => setKennung(a.kennung));
  const auftrag = kennung ? daten.auftraege.find((a) => a.kennung === kennung) : undefined;
  const f: Feldfehler = los.error instanceof ApiFehler ? los.error.felder : {};
  const { min, max } = daten.passwort;
  const bestaetigt = useBestaetigt(kennwort, zf);
  const vorschlag = () => { const p = passwortVorschlag(); setPasswort(p); setPasswort2(p); setZeigen(true); };
  const fertig = auftrag?.status === "erledigt";
  return (
    <>
      <Dialog offen={offen && !blatt} onOffen={(o) => { if (!o) onZu(); }} breite={600}
        titel={daten.verschluesselung.eingerichtet ? "Neues Sicherungs-Passwort festlegen" : "Sicherungs-Passwort festlegen"}
        beschreibung="Damit werden ab der nächsten Sicherung Datenbank, Dokumente und Löschliste verschlüsselt (GnuPG, AES-256)."
        fuss={kennung ? (
          <>
            <Knopf onClick={onZu}>{auftrag && !auftrag.offen ? "Fertig" : "Ausblenden"}</Knopf>
            <Knopf variante="pri" icon="herunterladen" disabled={!fertig} onClick={() => setBlatt(true)}>Passwortblatt drucken</Knopf>
          </>
        ) : (
          <>
            <Knopf onClick={onZu}>Abbrechen</Knopf>
            <Knopf variante="dng" laedt={los.isPending} disabled={!passwort || !passwort2 || !bestaetigt}
              onClick={() => los.mutate({ passwort, passwort2, kennwort, ...zf.body })}>Bestätigen und festlegen</Knopf>
          </>
        )}>
        {kennung ? (
          <div className="flex flex-col gap-3" data-testid="passwort-ergebnis">
            {!auftrag || auftrag.offen ? (
              <Meldung art="info"><span className="flex items-center gap-2"><Icon name="sanduhr" groesse={14} />
                Der Server speichert das Passwort …</span></Meldung>
            ) : auftrag.status === "erledigt" ? (
              <Meldung art="ok">{auftrag.ergebnis}</Meldung>
            ) : <Meldung art="fehler">{auftrag.ergebnis || "Das Passwort wurde nicht gespeichert."}</Meldung>}
            {fertig ? (
              <p className="m-0 text-sm">Bitte jetzt das <strong>Passwortblatt drucken</strong> und im Tresor aufbewahren.
                Ohne dieses Passwort lassen sich die Sicherungen nicht mehr lesen; EPM zeigt es nach dem Schließen nicht mehr an.</p>
            ) : null}
          </div>
        ) : (
          <form className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); los.mutate({ passwort, passwort2, kennwort, ...zf.body }); }}>
            <Meldung art="info">Das Passwort liegt nur auf dem Server (nur für root lesbar), damit die nächtliche Sicherung ohne Eingabe
              läuft – und schützt die Kopien in der Nextcloud und auf der NAS. Ältere Sicherungen bleiben mit ihrem bisherigen Passwort lesbar.</Meldung>
            <div className="flex items-end gap-2">
              <Feld label="Neues Sicherungs-Passwort" className="grow" fehler={f.passwort} pflicht
                hinweis={`${min} bis ${max} Zeichen – am besten den Vorschlag nehmen`}>
                {(p) => <Eingabe {...p} type={zeigen ? "text" : "password"} autoComplete="new-password" spellCheck={false}
                  className="num" value={passwort} onChange={(e) => setPasswort(e.target.value)} />}
              </Feld>
              <Knopf onClick={vorschlag} className="mb-[1.375rem]">Vorschlag erzeugen</Knopf>
            </div>
            <Feld label="Sicherungs-Passwort wiederholen" fehler={f.passwort2} pflicht>
              {(p) => <Eingabe {...p} type={zeigen ? "text" : "password"} autoComplete="new-password" spellCheck={false}
                className="num" value={passwort2} onChange={(e) => setPasswort2(e.target.value)} />}
            </Feld>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={zeigen} onChange={(e) => setZeigen(e.target.checked)} />Passwort anzeigen
            </label>
            <Bestaetigung kennwort={kennwort} zf={zf} onKennwort={setKennwort} fehler={f} />
            {los.error && !Object.keys(f).length ? <Meldung art="fehler">{los.error.message}</Meldung> : null}
            <button type="submit" hidden />
          </form>
        )}
      </Dialog>
      <PdfDialog offen={offen && blatt} onOffen={(o) => setBlatt(o)} titel="Passwortblatt" pfad="backup/passwortblatt/"
        body={{ passwort }} dateiname="EPM-Sicherungspasswort.pdf" />
    </>
  );
}

// ---------------------------------------------------------------- Passwort prüfen (z. B. das Blatt im Tresor)
export function PruefenDialog({ offen, onZu }: { offen: boolean; onZu: () => void }) {
  const [passwort, setPasswort] = useState("");
  const [blatt, setBlatt] = useState(false);
  const pruefen = useMutation({
    mutationFn: () => api<{ stimmt: boolean; nr: number | null; aktuell: boolean }>("backup/passwort/pruefen/", { body: { passwort } }),
  });
  useEffect(() => { if (!offen) { setPasswort(""); setBlatt(false); pruefen.reset(); } }, [offen]); // eslint-disable-line react-hooks/exhaustive-deps
  const r = pruefen.data;
  return (
    <>
      <Dialog offen={offen && !blatt} onOffen={(o) => { if (!o) onZu(); }} titel="Sicherungs-Passwort prüfen"
        beschreibung="Passt ein Passwort (z. B. vom Blatt im Tresor) zu einem auf dem Server hinterlegten?"
        fuss={<>
          <Knopf onClick={onZu}>Fertig</Knopf>
          {r?.stimmt ? <Knopf icon="herunterladen" onClick={() => setBlatt(true)}>Passwortblatt drucken</Knopf> : null}
          <Knopf variante="pri" laedt={pruefen.isPending} disabled={!passwort} onClick={() => pruefen.mutate()}>Prüfen</Knopf>
        </>}>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); pruefen.mutate(); }}>
          <Feld label="Sicherungs-Passwort">
            {(p) => <Eingabe {...p} type="password" autoComplete="off" className="num" value={passwort}
              onChange={(e) => { setPasswort(e.target.value); pruefen.reset(); }} />}
          </Feld>
          {r ? (r.stimmt
            ? <Meldung art="ok">Stimmt: Passwort Nr. {r.nr}{r.aktuell ? " (aktuell)" : " – nicht mehr das aktuelle, aber noch für ältere Sicherungen"}.</Meldung>
            : <Meldung art="fehler">Passt zu keinem hinterlegten Sicherungs-Passwort.</Meldung>) : null}
          <Fehleranzeige fehler={pruefen.error} />
          <button type="submit" hidden />
        </form>
      </Dialog>
      <PdfDialog offen={offen && blatt} onOffen={(o) => setBlatt(o)} titel="Passwortblatt" pfad="backup/passwortblatt/"
        body={{ passwort }} dateiname="EPM-Sicherungspasswort.pdf" />
    </>
  );
}

// ---------------------------------------------------------------- Übertragungsziel
export function ZielDialog({ offen, ziel, onZu }: { offen: boolean; ziel: Ziel; onZu: () => void }) {
  const melden = useHinweis();
  const [w, setW] = useState({ url: "", benutzer: "", ziel_kennwort: "", ordner: "EPM-Sicherungen", von: "02:00", bis: "05:00",
    aufbewahrung_tage: "30" });
  const [kennwort, setKennwort] = useState("");
  const zf = useZweiterFaktor();
  useEffect(() => {
    if (offen) {
      setW({ url: ziel.url ?? "", benutzer: ziel.benutzer ?? "", ziel_kennwort: "", ordner: ziel.eingerichtet ? ziel.ordner ?? "" : "EPM-Sicherungen",
        von: ziel.von ?? "02:00", bis: ziel.bis ?? "05:00", aufbewahrung_tage: String(ziel.eingerichtet ? ziel.aufbewahrung_tage ?? 30 : 30) });
      setKennwort(""); zf.zuruecksetzen();
    }
  }, [offen, ziel]);
  const los = useAuftrag("backup/ziel/", (a) => { melden(`${a.name}: Auftrag an den Server übergeben.`); onZu(); });
  useEffect(() => { if (offen) los.reset(); }, [offen]); // eslint-disable-line react-hooks/exhaustive-deps
  const f: Feldfehler = los.error instanceof ApiFehler ? los.error.felder : {};
  const setze = (k: keyof typeof w) => (e: { target: { value: string } }) => setW({ ...w, [k]: e.target.value });
  const absenden = () => los.mutate({ ...w, aufbewahrung_tage: Number(w.aufbewahrung_tage), kennwort, ...zf.body });
  const bestaetigt = useBestaetigt(kennwort, zf);
  return (
    <Dialog offen={offen} onOffen={(o) => { if (!o) onZu(); }} breite={640}
      titel={ziel.eingerichtet ? "Übertragungsziel ändern" : "Übertragungsziel festlegen"}
      beschreibung="WebDAV-Ordner, in den der Server die verschlüsselten Sicherungen kopiert (z. B. Nextcloud; von dort auf die NAS gespiegelt)."
      fuss={<><Knopf onClick={onZu}>Abbrechen</Knopf>
        <Knopf variante="dng" laedt={los.isPending} disabled={!w.url || !w.benutzer || !bestaetigt} onClick={absenden}>Bestätigen und speichern</Knopf></>}>
      <form className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); absenden(); }}>
        <Feld label="WebDAV-Adresse" fehler={f.url} pflicht hinweis="Nextcloud: https://cloud.beispiel.de/remote.php/dav/files/BENUTZER">
          {(p) => <Eingabe {...p} type="url" inputMode="url" spellCheck={false} value={w.url} onChange={setze("url")} placeholder="https://" />}
        </Feld>
        <div className="grid grid-cols-2 gap-3">
          <Feld label="Benutzer" fehler={f.benutzer} pflicht>
            {(p) => <Eingabe {...p} autoComplete="off" spellCheck={false} value={w.benutzer} onChange={setze("benutzer")} />}
          </Feld>
          <Feld label="Passwort für das Ziel" fehler={f.ziel_kennwort} pflicht={!ziel.eingerichtet}
            hinweis={ziel.eingerichtet ? "leer lassen = bisheriges bleibt" : "am besten ein App-Passwort der Nextcloud"}>
            {(p) => <Eingabe {...p} type="password" autoComplete="new-password" value={w.ziel_kennwort} onChange={setze("ziel_kennwort")} />}
          </Feld>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_8.125rem_8.125rem] gap-3">
          <Feld label="Ordner im Ziel" fehler={f.ordner} hinweis="wird angelegt, falls er fehlt">
            {(p) => <Eingabe {...p} spellCheck={false} value={w.ordner} onChange={setze("ordner")} />}
          </Feld>
          <Feld label="Zeitfenster von" fehler={f.von}>
            {(p) => <Eingabe {...p} type="time" value={w.von} onChange={setze("von")} />}
          </Feld>
          <Feld label="bis" fehler={f.bis}>
            {(p) => <Eingabe {...p} type="time" value={w.bis} onChange={setze("bis")} />}
          </Feld>
        </div>
        <Feld label="Aufbewahrung im Ziel" fehler={f.aufbewahrung_tage}
          hinweis="Nach jeder Übertragung löscht der Server ältere EPM-Sicherungen im Ordner. Die jüngste bleibt immer. Andere Dateien rührt er nie an.">
          {(p) => <Auswahl {...p} value={w.aufbewahrung_tage} onChange={setze("aufbewahrung_tage")}>
            {ZIEL_AUFBEWAHRUNG.map((t) => <option key={t} value={t}>{t === 0 ? "nie löschen" : `${t} Tage${t === 30 ? " (Standard)" : ""}`}</option>)}
          </Auswahl>}
        </Feld>
        <Meldung art="info">Übertragen werden nur verschlüsselte Sicherungen, und nur im Zeitfenster (von = bis: ganztägig). Der Server erreicht das Internet nur über den Proxy der OPNsense – die Adresse muss dort freigegeben sein.</Meldung>
        <Bestaetigung kennwort={kennwort} zf={zf} onKennwort={setKennwort} fehler={f} />
        {los.error && !Object.keys(f).length ? <Meldung art="fehler">{los.error.message}</Meldung> : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

export function ZielEntfernenDialog({ offen, onZu }: { offen: boolean; onZu: () => void }) {
  const melden = useHinweis();
  const [kennwort, setKennwort] = useState("");
  const zf = useZweiterFaktor();
  const los = useAuftrag("backup/ziel/entfernen/", (a) => { melden(`${a.name}: Auftrag an den Server übergeben.`); onZu(); });
  const bestaetigt = useBestaetigt(kennwort, zf);
  useEffect(() => { if (offen) { setKennwort(""); zf.zuruecksetzen(); los.reset(); } }, [offen]); // eslint-disable-line react-hooks/exhaustive-deps
  const f: Feldfehler = los.error instanceof ApiFehler ? los.error.felder : {};
  return (
    <Dialog offen={offen} onOffen={(o) => { if (!o) onZu(); }} titel="Übertragungsziel entfernen" breite={560}
      beschreibung="Adresse und Zugangsdaten werden vom Server gelöscht. Sicherungen liegen danach nur noch auf dem Server."
      fuss={<><Knopf onClick={onZu}>Abbrechen</Knopf>
        <Knopf variante="dng" laedt={los.isPending} disabled={!bestaetigt} onClick={() => los.mutate({ kennwort, ...zf.body })}>Bestätigen und entfernen</Knopf></>}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); los.mutate({ kennwort, ...zf.body }); }}>
        <Meldung art="warn">Bereits übertragene Sicherungen bleiben im Ziel.</Meldung>
        <Bestaetigung kennwort={kennwort} zf={zf} onKennwort={setKennwort} fehler={f} />
        {los.error && !Object.keys(f).length ? <Meldung art="fehler">{los.error.message}</Meldung> : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Wiederherstellen (F63)
export function WiederherstellenDialog({ s, daten, onZu }: { s: Sicherung | null; daten: Daten; onZu: () => void }) {
  const melden = useHinweis();
  const [minuten, setMinuten] = useState("5");
  const [text, setText] = useState("");
  const [kennwort, setKennwort] = useState("");
  const zf = useZweiterFaktor();
  const los = useAuftrag(s ? `backup/${s.stempel}/wiederherstellen/` : "backup/", (a) => {
    melden(`${a.name}: Auftrag an den Server übergeben.`);
    onZu();
  });
  useEffect(() => { setMinuten(daten.angemeldet.length ? "5" : "0"); setText(""); setKennwort(""); zf.zuruecksetzen(); los.reset(); }, [s]); // eslint-disable-line react-hooks/exhaustive-deps
  const bestaetigt = useBestaetigt(kennwort, zf);
  if (!s) return null;
  const f: Feldfehler = los.error instanceof ApiFehler ? los.error.felder : {};
  const absenden = () => los.mutate({ minuten: Number(minuten), hinweis: text.trim() || undefined, kennwort, ...zf.body });
  return (
    <Dialog offen onOffen={(o) => { if (!o) onZu(); }} titel="Sicherung wiederherstellen" breite={620}
      beschreibung={<>Stand vom <strong>{zeitpunkt(s.zeitpunkt)}</strong> · {s.art_name}{s.ausgeloest_von ? ` · ${s.ausgeloest_von}` : ""} ·
        {" "}{dateigroesse(s.groesse)} · {s.verschluesselt ? `verschlüsselt (Passwort Nr. ${s.passwort_nr ?? "?"})` : "unverschlüsselt"}</>}
      fuss={<><Knopf onClick={onZu}>Abbrechen</Knopf>
        <Knopf variante="dng" laedt={los.isPending} disabled={!bestaetigt} onClick={absenden}>Bestätigen und wiederherstellen</Knopf></>}>
      <form className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); absenden(); }}>
        <Meldung art="fehler"><strong>Datenbank und Dokumente werden durch diesen Stand ersetzt.</strong> Alles, was danach eingetragen
          wurde, ist danach nicht mehr in EPM – es steckt in der Sicherung, die der Server vorher automatisch anlegt. EPM ist dabei einige
          Minuten nicht erreichbar; alle Benutzer müssen sich danach neu anmelden. Die Löschliste bleibt: endgültig gelöschte Akten und
          Dokumente werden beim Start erneut gelöscht.</Meldung>
        {!daten.agent.erreichbar ? <Meldung art="warn">Der Systemagent auf dem Server meldet sich gerade nicht.</Meldung> : null}
        <Feld label="Beginn" hinweis={daten.angemeldet.length ? `Angemeldet: ${daten.angemeldet.join(", ")} – sie sehen den Hinweis oben auf jeder Seite.`
          : "Gerade ist niemand sonst angemeldet."}>
          {(p) => (
            <Auswahl {...p} value={minuten} onChange={(e) => setMinuten(e.target.value)}>
              {daten.minuten.map((m) => <option key={m} value={m}>{m === 0 ? "sofort" : `in ${m} Minuten`}</option>)}
            </Auswahl>
          )}
        </Feld>
        <Feld label="Hinweis an die Benutzer" hinweis="leer = Standardtext; Uhrzeit des Beginns wird angehängt" fehler={f.hinweis}>
          {(p) => <Textfeld {...p} rows={2} maxLength={400} value={text} onChange={(e) => setText(e.target.value)} />}
        </Feld>
        <Bestaetigung kennwort={kennwort} zf={zf} onKennwort={setKennwort} fehler={f} />
        {f.minuten ? <Meldung art="fehler">{f.minuten}</Meldung> : null}
        {los.error && !Object.keys(f).length ? <Meldung art="fehler">{los.error.message}</Meldung> : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Herunterladen (5.1)
/** Die Sicherung als eine Datei: Der Server legt sie nach der Bestätigung für 2 Stunden bereit, dann lädt der Browser sie. */
export function HerunterladenDialog({ s, daten, onZu }: { s: Sicherung | null; daten: Daten; onZu: () => void }) {
  const [kennwort, setKennwort] = useState("");
  const zf = useZweiterFaktor();
  const [kennung, setKennung] = useState<string | null>(null);
  const los = useAuftrag(s ? `backup/${s.stempel}/bereitstellen/` : "backup/", (a) => setKennung(a.kennung));
  useEffect(() => { setKennwort(""); zf.zuruecksetzen(); setKennung(null); los.reset(); }, [s?.stempel]); // eslint-disable-line react-hooks/exhaustive-deps
  const bestaetigt = useBestaetigt(kennwort, zf);
  if (!s) return null;
  const bereit = (daten.bereitgestellt ?? []).find((b) => b.stempel === s.stempel);
  const auftrag = kennung ? daten.auftraege.find((a) => a.kennung === kennung) : undefined;
  const f: Feldfehler = los.error instanceof ApiFehler ? los.error.felder : {};
  const laeuft = !!kennung && !bereit && (!auftrag || auftrag.offen || auftrag.status === "erledigt");
  const fehlgeschlagen = !!auftrag && !auftrag.offen && auftrag.status !== "erledigt";
  return (
    <Dialog offen onOffen={(o) => { if (!o) onZu(); }} titel="Sicherung herunterladen" breite={600}
      beschreibung={<>Stand vom <strong>{zeitpunkt(s.zeitpunkt)}</strong> · {s.art_name} · {dateigroesse(s.groesse)} ·
        {" "}{s.verschluesselt ? `verschlüsselt (Passwort Nr. ${s.passwort_nr ?? "?"})` : "unverschlüsselt"}</>}
      fuss={bereit ? (
        <><Knopf onClick={onZu}>Fertig</Knopf>
          <a className="btn pri" href={`/api/backup/${s.stempel}/datei/`} download data-testid="sicherung-datei"><Icon name="herunterladen" />Datei herunterladen</a></>
      ) : (
        <><Knopf onClick={onZu}>{kennung ? "Ausblenden" : "Abbrechen"}</Knopf>
          {!kennung || fehlgeschlagen ? <Knopf variante="pri" laedt={los.isPending} disabled={!bestaetigt || daten.austausch === false}
            onClick={() => { setKennung(null); los.mutate({ kennwort, ...zf.body }); }}>Bestätigen und bereitstellen</Knopf> : null}</>
      )}>
      <div className="flex flex-col gap-3.5" data-testid="herunterladen">
        {daten.austausch === false ? <Meldung art="fehler">Die Ordner für das Herunter- und Hochladen fehlen auf dem Server. Bitte dort einmal
          <code> sudo epm-update</code> ausführen.</Meldung> : null}
        {!s.verschluesselt ? (
          <Meldung art="fehler"><strong>Diese Sicherung ist nicht verschlüsselt.</strong> Die Datei enthält alle Patientendaten lesbar –
            nur auf einen verschlüsselten Datenträger laden und danach sicher löschen. Besser: erst ein Sicherungs-Passwort festlegen und neu sichern.</Meldung>
        ) : (
          <Meldung art="info">Die Datei bleibt verschlüsselt. Zum Lesen und Wiederherstellen braucht es das Sicherungs-Passwort
            Nr. {s.passwort_nr ?? "?"} (Passwortblatt im Tresor).</Meldung>
        )}
        {bereit ? (
          <Meldung art="ok"><span data-testid="sicherung-bereit">Die Datei liegt bereit{bereit.groesse ? ` (${dateigroesse(bereit.groesse)})` : ""}
            {bereit.bis ? ` – bis ${uhrzeit(bereit.bis)} Uhr` : ""}. Danach entfernt der Server sie wieder; jeder Abruf steht im Audit-Log.</span></Meldung>
        ) : laeuft ? (
          <Meldung art="info"><span className="flex items-center gap-2"><Icon name="sanduhr" groesse={14} />Der Server legt die Datei bereit …
            Bei großen Sicherungen dauert das einige Minuten.</span></Meldung>
        ) : (
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (bestaetigt) los.mutate({ kennwort, ...zf.body }); }}>
            {fehlgeschlagen ? <Meldung art="fehler">{auftrag?.ergebnis || "Die Datei konnte nicht bereitgestellt werden."}</Meldung> : null}
            <span className="text-sm">Der Server packt Datenbank, Dokumente und Löschliste dieser Sicherung in <strong>eine Datei</strong> und hält
              sie 2 Stunden zum Herunterladen bereit. Genau diese Datei lässt sich später wieder hochladen.</span>
            <Bestaetigung kennwort={kennwort} zf={zf} onKennwort={setKennwort} fehler={f} />
            {los.error && !Object.keys(f).length ? <Meldung art="fehler">{los.error.message}</Meldung> : null}
            <button type="submit" hidden />
          </form>
        )}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Aufbewahrung (5.2)
export function AufbewahrungDialog({ offen, daten, onZu }: { offen: boolean; daten: Daten; onZu: () => void }) {
  const melden = useHinweis();
  const auswahl = daten.aufbewahrung_auswahl ?? [7, 14, 30];
  const [tage, setTage] = useState(String(daten.aufbewahrung_tage ?? 14));
  const [kennwort, setKennwort] = useState("");
  const zf = useZweiterFaktor();
  const los = useAuftrag("backup/aufbewahrung/", (a) => { melden(`${a.name}: Auftrag an den Server übergeben.`); onZu(); });
  useEffect(() => { if (offen) { setTage(String(daten.aufbewahrung_tage ?? 14)); setKennwort(""); zf.zuruecksetzen(); los.reset(); } }, [offen]); // eslint-disable-line react-hooks/exhaustive-deps
  const bestaetigt = useBestaetigt(kennwort, zf);
  const f: Feldfehler = los.error instanceof ApiFehler ? los.error.felder : {};
  const absenden = () => los.mutate({ tage: Number(tage), kennwort, ...zf.body });
  const kuerzer = daten.aufbewahrung_tage != null && Number(tage) < daten.aufbewahrung_tage;
  return (
    <Dialog offen={offen} onOffen={(o) => { if (!o) onZu(); }} titel="Aufbewahrung der Sicherungen" breite={560}
      beschreibung="Wie lange Sicherungen auf dem Server bleiben. Ältere entfernt die nächste Sicherung."
      fuss={<><Knopf onClick={onZu}>Abbrechen</Knopf>
        <Knopf variante="pri" laedt={los.isPending} disabled={!bestaetigt || Number(tage) === daten.aufbewahrung_tage} onClick={absenden}>Bestätigen und speichern</Knopf></>}>
      <form className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); if (bestaetigt) absenden(); }}>
        <Feld label="Aufbewahren für" fehler={f.tage}>
          {(p) => (
            <Auswahl {...p} value={tage} onChange={(e) => setTage(e.target.value)}>
              {auswahl.map((t) => <option key={t} value={t}>{t} Tage{t === daten.aufbewahrung_tage ? " (aktuell)" : ""}</option>)}
            </Auswahl>
          )}
        </Feld>
        {kuerzer ? <Meldung art="warn">Mit der nächsten Sicherung entfernt der Server alle Sicherungen, die älter als {tage} Tage sind.
          Im Übertragungsziel gilt die dort eingestellte Aufbewahrung ({zielAufbewahrung(daten.ziel.aufbewahrung_tage)}).</Meldung>
          : <Meldung art="info">Mehr Tage brauchen mehr Speicher auf dem Server (aktuell {dateigroesse(daten.speicher.sicherungen ?? 0)} für
            {" "}{daten.sicherungen.length} Sicherungen, {daten.speicher.frei != null ? `${dateigroesse(daten.speicher.frei)} frei` : "freier Platz unbekannt"}).</Meldung>}
        <Bestaetigung kennwort={kennwort} zf={zf} onKennwort={setKennwort} fehler={f} />
        {los.error && !Object.keys(f).length ? <Meldung art="fehler">{los.error.message}</Meldung> : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Hochladen (5.3)
const warten = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sicherung hochladen: die Datei, die „Herunterladen“ geliefert hat (auch von einem anderen EPM-Server, z. B. der
 * Migrationsmaschine). Übertragen wird in Stücken – eine unterbrochene Verbindung setzt an der Stelle fort, an der der
 * Server steht. Danach liest der Server die Datei ein (prüft Inhalt, Prüfsummen, Passwort); zurückgespielt wird erst mit
 * „Wiederherstellen“.
 */
export function HochladenDialog({ offen, daten, onZu }: { offen: boolean; daten: Daten; onZu: () => void }) {
  const qc = useQueryClient();
  const eingabe = useRef<HTMLInputElement>(null);
  const abbruch = useRef(false);
  const [datei, setDatei] = useState<File | null>(null);
  const [passwort, setPasswort] = useState("");
  const [stand, setStand] = useState<{ phase: "wahl" | "laden" | "einlesen"; erhalten: number; upload?: string; kennung?: string }>({ phase: "wahl", erhalten: 0 });
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    if (offen) { setDatei(null); setPasswort(""); setStand({ phase: "wahl", erhalten: 0 }); setFehler(null); abbruch.current = false; }
  }, [offen]);
  const teil = daten.upload?.teil ?? 4 * 1024 * 1024;
  const max = daten.upload?.max ?? 0;
  const auftrag = stand.kennung ? daten.auftraege.find((a) => a.kennung === stand.kennung) : undefined;
  const zuGross = !!datei && !!max && datei.size > max;
  const falsch = !!datei && !datei.name.toLowerCase().endsWith(".tar");

  const einlesen = async (upload: string) => {
    const a = await api<Auftrag>(`backup/hochladen/${upload}/einlesen/`, { body: passwort ? { passwort } : {} });
    setStand((s) => ({ ...s, phase: "einlesen", kennung: a.kennung }));
    void qc.invalidateQueries({ queryKey: ["backup"] });
  };
  const hochladen = async () => {
    if (!datei) return;
    setFehler(null);
    abbruch.current = false;
    let upload = stand.upload;
    let versatz = stand.erhalten;
    try {
      if (!upload) {
        const start = await api<{ upload: string; erhalten: number }>("backup/hochladen/", { body: { name: datei.name, groesse: datei.size } });
        upload = start.upload;
        versatz = start.erhalten;
      }
      setStand({ phase: "laden", erhalten: versatz, upload });
      let versuche = 0;
      while (versatz < datei.size) {
        if (abbruch.current) return;
        try {
          const r = await api<{ erhalten: number }>(`backup/hochladen/${upload}/?versatz=${versatz}`,
            { method: "PUT", roh: datei.slice(versatz, versatz + teil) });
          versatz = r.erhalten;
          versuche = 0;
        } catch (e) {
          // Der Server steht woanders (Stück kam an, Antwort ging verloren): dort fortsetzen
          const erhalten = e instanceof ApiFehler && e.status === 409 ? (e.daten as { erhalten?: number } | null)?.erhalten : undefined;
          if (typeof erhalten === "number") { versatz = erhalten; continue; }
          // Netz kurz weg: einige Male mit Pause wiederholen, dann aufgeben (Fortsetzen bleibt möglich)
          if ((e instanceof ApiFehler && e.status !== 0) || ++versuche > 5) throw e;
          await warten(1500 * versuche);
        }
        setStand({ phase: "laden", erhalten: versatz, upload });
      }
      await einlesen(upload);
    } catch (e) {
      setStand((s) => ({ ...s, erhalten: versatz, upload }));
      setFehler(e instanceof Error && e.message ? e.message : "Die Verbindung wurde unterbrochen.");
    }
  };
  const verwerfen = async () => {
    abbruch.current = true;
    if (stand.upload && stand.phase !== "einlesen") {
      try { await api(`backup/hochladen/${stand.upload}/`, { method: "DELETE" }); } catch { /* räumt der Server nach einem Tag selbst auf */ }
      void qc.invalidateQueries({ queryKey: ["backup"] });
    }
    onZu();
  };
  const verwerfenEingelesen = async () => {
    if (stand.upload) {
      try { await api(`backup/hochladen/${stand.upload}/`, { method: "DELETE" }); } catch { /* räumt der Server selbst auf */ }
      void qc.invalidateQueries({ queryKey: ["backup"] });
    }
    onZu();
  };
  const laeuft = stand.phase === "laden" && !fehler;
  const prozent = datei?.size ? Math.min(100, Math.round((100 * stand.erhalten) / datei.size)) : 0;
  const eingelesen = stand.phase === "einlesen" && auftrag && !auftrag.offen;
  // Rückgabe 3: Passwort fehlt oder passt nicht – die Datei bleibt auf dem Server, mit Passwort erneut einlesen
  const passwortFehlt = !!eingelesen && auftrag?.status !== "erledigt" && auftrag?.rueckgabe === 3;
  const nochmal = async () => {
    if (!stand.upload) return;
    setFehler(null);
    try { await einlesen(stand.upload); } catch (e) { setFehler(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <Dialog offen={offen} onOffen={(o) => { if (!o && !laeuft) onZu(); }} titel="Sicherung hochladen" breite={620}
      beschreibung="Eine zuvor heruntergeladene Sicherung (epm-sicherung_….tar) auf diesen Server bringen – auch von einem anderen EPM-Server."
      fuss={stand.phase === "einlesen" ? (passwortFehlt ? (
        <><Knopf onClick={() => void verwerfenEingelesen()}>Datei verwerfen</Knopf>
          <Knopf variante="pri" disabled={!passwort} onClick={() => void nochmal()}>Mit Passwort einlesen</Knopf></>
      ) : (
        <Knopf variante={eingelesen ? "pri" : "sec"} onClick={onZu}>{eingelesen ? "Fertig" : "Ausblenden"}</Knopf>
      )) : (
        <><Knopf onClick={() => void verwerfen()}>{stand.upload ? "Abbrechen und verwerfen" : "Abbrechen"}</Knopf>
          <Knopf variante="pri" icon="hochladen" laedt={laeuft} disabled={!datei || zuGross || falsch || laeuft || daten.austausch === false}
            onClick={() => void hochladen()}>{stand.upload ? "Fortsetzen" : "Hochladen"}</Knopf></>
      )}>
      <div className="flex flex-col gap-3.5" data-testid="hochladen">
        {daten.austausch === false ? <Meldung art="fehler">Die Ordner für das Herunter- und Hochladen fehlen auf dem Server. Bitte dort einmal
          <code> sudo epm-update</code> ausführen.</Meldung> : null}
        {stand.phase === "wahl" || (stand.phase === "laden" && fehler) ? (
          <>
            <div className="feld">
              <span>Datei der Sicherung *</span>
              <div className="flex items-center gap-2.5 flex-wrap">
                <Knopf icon="hochladen" disabled={!!stand.upload} onClick={() => eingabe.current?.click()}>Datei auswählen</Knopf>
                <span className="text-sm">{datei ? <>{datei.name} <span className="gedaempft num">· {dateigroesse(datei.size)}</span></> : <span className="gedaempft">keine Datei gewählt</span>}</span>
                <input ref={eingabe} type="file" hidden aria-label="Datei der Sicherung" accept=".tar,application/x-tar"
                  onChange={(e) => { setDatei(e.target.files?.[0] ?? null); setFehler(null); }} />
              </div>
              {falsch ? <span className="fehlertext" role="alert">Bitte die Datei wählen, die „Herunterladen“ geliefert hat (epm-sicherung_….tar).</span>
                : zuGross ? <span className="fehlertext" role="alert">Die Datei ist größer als erlaubt ({dateigroesse(max)}).</span>
                : <span className="hinweis">Die Datei wird unverändert übertragen; eine verschlüsselte Sicherung bleibt verschlüsselt.</span>}
            </div>
            <Feld label="Passwort dieser Sicherung" hinweis="Nur nötig, wenn die Sicherung von einem anderen EPM-Server stammt oder mit einem Passwort verschlüsselt ist, das dieser Server nicht kennt. Der Server merkt es sich nur für diese Sicherung.">
              {(p) => <Eingabe {...p} type="password" autoComplete="off" spellCheck={false} className="num" value={passwort} onChange={(e) => setPasswort(e.target.value)} />}
            </Feld>
          </>
        ) : null}
        {stand.phase === "laden" ? (
          <div className="flex flex-col gap-1.5" data-testid="hochladen-fortschritt">
            <div className="flex justify-between text-sm"><span>{datei?.name}</span>
              <span className="num">{dateigroesse(stand.erhalten)} von {dateigroesse(datei?.size ?? 0)} · {prozent} %</span></div>
            <div className="h-2 rounded-full bg-fein overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={prozent}
              aria-label="Fortschritt des Hochladens">
              <div className="h-full rounded-full bg-akzent transition-[width]" style={{ width: `${prozent}%` }} />
            </div>
            {laeuft ? <span className="text-xs gedaempft">Bitte dieses Fenster geöffnet lassen, bis die Datei übertragen ist.</span> : null}
          </div>
        ) : null}
        {stand.phase === "einlesen" ? (
          <div data-testid="hochladen-ergebnis">
            {!auftrag || auftrag.offen ? (
              <Meldung art="info"><span className="flex items-center gap-2"><Icon name="sanduhr" groesse={14} />Übertragen. Der Server prüft die
                Sicherung und nimmt sie in die Liste auf …</span></Meldung>
            ) : auftrag.status === "erledigt" ? (
              <Meldung art="ok">{auftrag.ergebnis || "Die Sicherung steht jetzt in der Liste."} Zurückgespielt wird sie erst mit „Wiederherstellen“.</Meldung>
            ) : <Meldung art="fehler">{auftrag.ergebnis || "Die Sicherung konnte nicht eingelesen werden."}</Meldung>}
            {passwortFehlt ? (
              <Feld label="Passwort dieser Sicherung" className="mt-3" hinweis="vom Passwortblatt des Servers, auf dem die Sicherung entstanden ist">
                {(p) => <Eingabe {...p} type="password" autoComplete="off" spellCheck={false} className="num" value={passwort} onChange={(e) => setPasswort(e.target.value)} />}
              </Feld>
            ) : null}
          </div>
        ) : null}
        {fehler ? <Meldung art="fehler"><span data-testid="hochladen-fehler">{fehler}{stand.upload ? " Mit „Fortsetzen“ geht es an derselben Stelle weiter." : ""}</span></Meldung> : null}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Mehrere Sicherungen löschen (Wunsch 10.10.2026)
export function LoeschenDialog({ offen, daten, auswahl, onZu, onFertig }: { offen: boolean; daten: Daten; auswahl: Set<string>; onZu: () => void;
  onFertig: () => void }) {
  const melden = useHinweis();
  const [kennwort, setKennwort] = useState("");
  const zf = useZweiterFaktor();
  const los = useAuftrag("backup/loeschen/", (a) => { melden(`${a.name}: Auftrag an den Server übergeben.`); onFertig(); onZu(); });
  useEffect(() => { if (offen) { setKennwort(""); zf.zuruecksetzen(); los.reset(); } }, [offen]); // eslint-disable-line react-hooks/exhaustive-deps
  const bestaetigt = useBestaetigt(kennwort, zf);
  if (!offen) return null;
  const liste = daten.sicherungen.filter((s) => auswahl.has(s.stempel));
  const groesse = liste.reduce((n, s) => n + s.groesse, 0);
  const unverschluesselt = liste.filter((s) => !s.verschluesselt).length;
  const nichtUebertragen = daten.ziel.eingerichtet ? liste.filter((s) => !s.uebertragen).length : liste.length;
  const f: Feldfehler = los.error instanceof ApiFehler ? los.error.felder : {};
  const absenden = () => los.mutate({ stempel: liste.map((s) => s.stempel), kennwort, ...zf.body });
  const n = liste.length;
  return (
    <Dialog offen onOffen={(o) => { if (!o) onZu(); }} breite={600} titel={`${n} ${n === 1 ? "Sicherung" : "Sicherungen"} endgültig löschen?`}
      beschreibung={`Zusammen ${dateigroesse(groesse)} auf dem Server. Gelöschte Sicherungen lassen sich nicht wiederherstellen.`}
      fuss={<><Knopf onClick={onZu}>Abbrechen</Knopf>
        <Knopf variante="dng" laedt={los.isPending} disabled={!bestaetigt || !n} onClick={absenden}>Bestätigen und {n} löschen</Knopf></>}>
      <form className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); if (bestaetigt) absenden(); }} data-testid="loeschen-dialog">
        <Meldung art="fehler"><strong>Das ist endgültig.</strong> Die Dateien werden vom Server gelöscht. Die jüngste Sicherung bleibt immer erhalten.
          {daten.ziel.eingerichtet ? " Kopien im Übertragungsziel bleiben, bis die dortige Aufbewahrung sie entfernt." : ""}</Meldung>
        {nichtUebertragen ? <Meldung art="warn">{nichtUebertragen} der ausgewählten {nichtUebertragen === 1 ? "Sicherung ist" : "Sicherungen sind"} nirgends
          sonst gespeichert{daten.ziel.eingerichtet ? " (nicht übertragen)" : " (kein Übertragungsziel)"} – sie sind danach ganz weg.</Meldung> : null}
        <ul className="m-0 pl-5 text-sm max-h-48 overflow-y-auto" data-testid="loeschen-liste">
          {liste.map((s) => <li key={s.stempel}>{zeitpunkt(s.zeitpunkt)} · {s.art_name} · {dateigroesse(s.groesse)}
            {s.verschluesselt ? "" : " · unverschlüsselt"}</li>)}
        </ul>
        {unverschluesselt ? <span className="text-xs gedaempft">Darunter {unverschluesselt} unverschlüsselte.</span> : null}
        <Bestaetigung kennwort={kennwort} zf={zf} onKennwort={setKennwort} fehler={f} />
        {f.stempel ? <Meldung art="fehler">{f.stempel}</Meldung> : null}
        {los.error && !Object.keys(f).length ? <Meldung art="fehler">{los.error.message}</Meldung> : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Zeitplan der nächtlichen Sicherung (Nachtrag 10.10.2026)
const minuten = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Wie im Backend (sicherung.zeitplan_hinweis): Passt die Uhrzeit zum Zeitfenster der Übertragung? */
export function zeitplanHinweis(uhrzeit: string, ziel: Ziel): string {
  if (!ziel.eingerichtet || !/^([01]\d|2[0-3]):[0-5]\d$/.test(uhrzeit) || !ziel.von || !ziel.bis) return "";
  const s = minuten(uhrzeit), a = minuten(ziel.von), b = minuten(ziel.bis);
  if (a === b) return "";
  const offen = a < b ? a <= s && s < b : s >= a || s < b;
  if (offen) return ((b - s + 1440) % 1440) >= 30 ? "" : `Das Übertragungsfenster (${ziel.von}–${ziel.bis}) endet kurz nach der Sicherung – sie wird dann meist erst im nächsten Zeitfenster übertragen.`;
  const verzug = (a - s + 1440) % 1440;
  return verzug <= 180 ? "" : `Das Übertragungsfenster (${ziel.von}–${ziel.bis}) öffnet erst ${Math.floor(verzug / 60)} Stunden nach der Sicherung – bis dahin liegt die neue Sicherung nur auf dem Server. Besser die Sicherung kurz vor oder im Zeitfenster.`;
}

export function ZeitplanDialog({ offen, daten, onZu }: { offen: boolean; daten: Daten; onZu: () => void }) {
  const melden = useHinweis();
  const [uhrzeit, setUhrzeit] = useState("02:00");
  const [tage, setTage] = useState<"taeglich" | "werktags">("taeglich");
  const [kennwort, setKennwort] = useState("");
  const zf = useZweiterFaktor();
  const los = useAuftrag("backup/zeitplan/", (a) => { melden(`${a.name}: Auftrag an den Server übergeben.`); onZu(); });
  useEffect(() => {
    if (offen) { setUhrzeit(daten.zeitplan?.uhrzeit ?? "02:00"); setTage(daten.zeitplan?.tage ?? "taeglich"); setKennwort(""); zf.zuruecksetzen(); los.reset(); }
  }, [offen]); // eslint-disable-line react-hooks/exhaustive-deps
  const bestaetigt = useBestaetigt(kennwort, zf);
  const f: Feldfehler = los.error instanceof ApiFehler ? los.error.felder : {};
  const hinweis = zeitplanHinweis(uhrzeit, daten.ziel);
  const absenden = () => los.mutate({ uhrzeit, tage, kennwort, ...zf.body });
  return (
    <Dialog offen={offen} onOffen={(o) => { if (!o) onZu(); }} titel="Zeitplan der Sicherung" breite={560}
      beschreibung="Wann der Server Datenbank, Dokumente und Löschliste automatisch sichert. Standard: täglich um 02:00."
      fuss={<><Knopf onClick={onZu}>Abbrechen</Knopf>
        <Knopf variante="pri" laedt={los.isPending} disabled={!bestaetigt || !uhrzeit} onClick={absenden}>Bestätigen und speichern</Knopf></>}>
      <form className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); if (bestaetigt) absenden(); }} data-testid="zeitplan-dialog">
        <div className="grid grid-cols-2 gap-3">
          <Feld label="Uhrzeit" fehler={f.uhrzeit}>
            {(p) => <Eingabe {...p} type="time" value={uhrzeit} onChange={(e) => setUhrzeit(e.target.value)} />}
          </Feld>
          <Feld label="Tage" fehler={f.tage}>
            {(p) => <Auswahl {...p} value={tage} onChange={(e) => setTage(e.target.value as "taeglich" | "werktags")}>
              <option value="taeglich">täglich</option><option value="werktags">werktags (Mo–Fr)</option></Auswahl>}
          </Feld>
        </div>
        {hinweis ? <Meldung art="warn"><span data-testid="zeitplan-hinweis">{hinweis}</span></Meldung>
          : daten.ziel.eingerichtet ? <Meldung art="info">Passt zum Zeitfenster der Übertragung ({daten.ziel.von}–{daten.ziel.bis}).</Meldung> : null}
        {tage === "werktags" ? <Meldung art="info">Am Wochenende wird dann nicht gesichert – nur sinnvoll, wenn dann niemand mit EPM arbeitet.</Meldung> : null}
        <Bestaetigung kennwort={kennwort} zf={zf} onKennwort={setKennwort} fehler={f} />
        {los.error && !Object.keys(f).length ? <Meldung art="fehler">{los.error.message}</Meldung> : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
