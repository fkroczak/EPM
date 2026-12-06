/**
 * Administration › System › Testphase (Festlegung 03.10.2026, U27/U32): Musterdaten, Menüpunkt „Import“ und
 * „Datenbank leeren“ mit Bestätigungscode, Passwort und zweitem Faktor.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiFehler, api } from "@/lib/api";
import type { Feldfehler } from "@/lib/api";
import { useAuth, useIch } from "@/lib/auth";
import { zahl } from "@/lib/format";
import { ROLLEN } from "@/lib/typen";
import type { Auftrag, Einstellungen, LeerenVorbereitung, Uebersicht } from "@/lib/system";
import { Auswahl, Chip, Eingabe, Feld, Karte, KartenKopf, Knopf, Laden, Meldung } from "@/components/ui/basis";
import { ZweiFaktorFehlt } from "@/components/ZweiFaktorFehlt";
import { useZweiterFaktor } from "@/components/ZweiterFaktor";
import { Dialog } from "@/components/ui/dialog";
import { useHinweis } from "@/components/ui/hinweise";
import { Icon } from "@/components/ui/icon";

export function GoLiveKarte({ daten, laeuft, onLeeren }: { daten: Uebersicht; laeuft: boolean; onLeeren: () => void }) {
  const qc = useQueryClient();
  const { neuLaden } = useAuth();
  const melden = useHinweis();
  const e = daten.einstellungen;
  const setzen = useMutation({
    mutationFn: (wert: Partial<Einstellungen>) => api<Einstellungen>("system/einstellungen/", { body: wert }),
    onSuccess: (neu, wert) => {
      qc.setQueryData(["system", "uebersicht"], (alt: Uebersicht | undefined) => (alt ? { ...alt, einstellungen: neu } : alt));
      void neuLaden();   // Menü (Import) sofort anpassen
      melden("import_ausgeblendet" in wert ? (neu.import_ausgeblendet ? "Menüpunkt „Import“ ausgeblendet." : "Menüpunkt „Import“ wieder eingeblendet.")
        : neu.musterdaten_automatisch ? "Musterdaten werden beim Start wieder angelegt." : "Musterdaten werden nicht mehr automatisch angelegt.");
    },
  });
  if (!e) return null;
  return (
    <Karte className="px-5 py-4 flex flex-col gap-3" data-testid="golive-karte">
      <KartenKopf titel="Testphase und Go-live" unter="Vor der Übernahme der Altdaten: Testdaten entfernen, danach den Import ausblenden." />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5" checked={e.musterdaten_automatisch} disabled={setzen.isPending}
          onChange={(ev) => setzen.mutate({ musterdaten_automatisch: ev.target.checked })} />
        <span><span className="font-medium">Musterdaten automatisch anlegen</span>
          <span className="block text-xs gedaempft">Testpatienten und Testkonten beim Start von EPM anlegen bzw. ergänzen. Aus: nur Auswahllisten und
            Präparate. „Datenbank leeren“ schaltet das aus.</span></span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5" checked={e.import_ausgeblendet} disabled={setzen.isPending}
          onChange={(ev) => setzen.mutate({ import_ausgeblendet: ev.target.checked })} />
        <span><span className="font-medium">Menüpunkt „Import“ ausblenden</span>
          <span className="block text-xs gedaempft">Nach der Übernahme der Altdaten. Die Seite bleibt erreichbar:{" "}
            <Link to="/admin/import">Import öffnen</Link>.</span></span>
      </label>
      {setzen.error ? <Meldung art="fehler">{setzen.error.message}</Meldung> : null}
      {daten.leeren_erlaubt && daten.leeren_gesperrt ? (
        <div className="flex flex-col gap-0.5 pt-3 border-t border-rand" data-testid="leeren-gesperrt">
          <span className="text-sm font-medium flex items-center gap-1.5"><Icon name="schloss" groesse={13} />Datenbank leeren – gesperrt</span>
          <span className="text-xs gedaempft">EPM läuft produktiv mit echten Akten (gesperrt mit dem Abschließen des Imports). Aufheben nur auf
            dem Server: <code>manage.py epm_leeren_sperre --aufheben</code>.</span>{/* i18n-ignore */}
        </div>
      ) : daten.leeren_erlaubt ? (
        <div className="flex items-start justify-between gap-3 pt-3 border-t border-rand" data-testid="leeren-zeile">
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="text-sm font-medium">Datenbank leeren</span>
            <span className="text-xs gedaempft">Entfernt alle Akten (auch echte), Dokumente, Versorger, Ärzte, nicht ausgewählte Benutzer und
              das Audit-Log. Präparate, Auswahllisten, Vorlagen und Einstellungen bleiben. Vorher wird automatisch gesichert.</span>
            <span className="flex gap-1.5 flex-wrap">
              <Chip art="warn"><Icon name="schloss" groesse={11} />Passwort + 2FA + Bestätigungscode</Chip>
              <Chip><Icon name="backup" groesse={11} />vorher Sicherung</Chip>
              <Chip>nur Rolle Admin</Chip>
            </span>
          </div>
          <Knopf klein variante="dng" disabled={laeuft || !daten.agent.verzeichnis} laedt={laeuft} onClick={onLeeren}>
            {laeuft ? "läuft" : "Datenbank leeren …"}</Knopf>
        </div>
      ) : null}
    </Karte>
  );
}

export function LeerenDialog({ offen, daten, onZu }: { offen: boolean; daten: Uebersicht; onZu: () => void }) {
  const qc = useQueryClient();
  const melden = useHinweis();
  const ich = useIch();
  const [behalten, setBehalten] = useState<Set<number>>(new Set());
  const [bestaetigung, setBestaetigung] = useState("");
  const [kennwort, setKennwort] = useState("");
  const zf = useZweiterFaktor();
  const [minuten, setMinuten] = useState("5");
  const [frage, setFrage] = useState(false);
  const vorbereiten = useMutation({
    mutationFn: () => api<LeerenVorbereitung>("system/leeren/vorbereiten/", { method: "POST" }),
    // Vorschlag: echte, aktive Konten bleiben; Testkonten und nur historische Einträge gehen
    onSuccess: (v) => setBehalten(new Set(v.benutzer.filter((b) => b.eigene || (!b.ist_test && !b.nur_historisch)).map((b) => b.id))),
  });
  const { mutate: holen, reset: zuruecksetzen } = vorbereiten;
  useEffect(() => {
    setBestaetigung(""); setKennwort(""); zf.zuruecksetzen(); setMinuten("5"); setFrage(false);
    if (offen) holen(); else zuruecksetzen();
  }, [offen, holen, zuruecksetzen]);
  const los = useMutation({
    mutationFn: () => api<Auftrag>("system/leeren/", { body: {
      bestaetigung, wirklich: true, behalten: [...behalten], minuten: Number(minuten), kennwort, ...zf.body } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["system"] });
      void qc.invalidateQueries({ queryKey: ["systemhinweis"] });
      melden("Datenbank leeren: Auftrag an den Server übergeben. Vorher wird gesichert.");
      onZu();
    },
    onError: () => setFrage(false),
  });
  if (!offen) return null;
  const v = vorbereiten.data;
  const f: Feldfehler = los.error instanceof ApiFehler ? los.error.felder : {};
  const codeOk = !!v && bestaetigung.replace(/\s/g, "").toUpperCase() === v.code;
  const bereit = codeOk && !!ich.zweiter_faktor && !!kennwort && zf.bereit;
  const u = v?.umfang;
  const weg = v ? v.benutzer.filter((b) => !behalten.has(b.id)).length : 0;
  return (
    <Dialog offen onOffen={(o) => { if (!o) onZu(); }} titel={frage ? "Wollen Sie wirklich die Datenbank löschen?" : "Datenbank leeren"} breite={640}
      beschreibung={frage ? "Alle Akten, Dokumente, Versorger, Ärzte, die nicht ausgewählten Benutzer und das Audit-Log werden entfernt. "
        + "Zurück geht es nur über die Sicherung, die vorher erstellt wird."
        : "Ende der Testphase: EPM wird für die Übernahme der Altdaten geleert."}
      fuss={frage ? <>
        <Knopf onClick={() => setFrage(false)}>Nein, zurück</Knopf>
        <Knopf variante="dng" laedt={los.isPending} onClick={() => los.mutate()}>Ja, Datenbank leeren</Knopf>
      </> : <>
        <Knopf onClick={onZu}>Abbrechen</Knopf>
        <Knopf variante="dng" disabled={!bereit} onClick={() => setFrage(true)}>Weiter …</Knopf>
      </>}>
      {frage ? (
        <div className="flex flex-col gap-2" data-testid="leeren-frage">
          <Meldung art="fehler">Entfernt werden {u ? `${zahl(u.patienten)} echte Akten, ${zahl(u.testpatienten)} Testpatienten, ${zahl(u.dokumente)} Dokumente, `
            + `${zahl(u.scans ?? 0)} Scans, was die Texterkennung gelernt hat, `
            + `${zahl(u.versorger)} Versorger, ${zahl(u.aerzte)} Ärzte und ${weg} Benutzer` : ""}. Das Audit-Log beginnt neu.</Meldung>
          <span className="text-sm">Es bleiben {behalten.size} Benutzer, Präparate, Auswahllisten, Vorlagen, Einstellungen und die Sicherungen.</span>
        </div>
      ) : (
      <form className="flex flex-col gap-3.5" onSubmit={(ev) => { ev.preventDefault(); if (bereit) setFrage(true); }}>
        {vorbereiten.error ? <Meldung art="fehler">{vorbereiten.error.message}</Meldung> : !v ? <Laden /> : (
          <>
            <Meldung art="warn"><span data-testid="leeren-umfang">Entfernt werden: {zahl(v.umfang.patienten)} echte Akten, {zahl(v.umfang.testpatienten)} Testpatienten
              ({zahl(v.umfang.kontakte)} Kontakte), {zahl(v.umfang.dokumente)} Dokumente, {zahl(v.umfang.scans ?? 0)} Scans (auch nicht zugeordnete), was die Texterkennung gelernt hat, {zahl(v.umfang.versorger)} Versorger, {zahl(v.umfang.aerzte)} Ärzte,
              {" "}{zahl(v.umfang.loeschprotokoll)} Einträge im Löschprotokoll, {zahl(v.umfang.importlaeufe)} Importläufe und das Audit-Log.
              Präparate, Auswahllisten, Vorlagen und Einstellungen bleiben.</span></Meldung>
            <Meldung art="info">Vorher erstellt der Server automatisch eine Sicherung. Schlägt sie fehl, wird nichts verändert. Musterdaten werden danach
              nicht mehr automatisch angelegt; alle anderen Anmeldungen werden beendet.</Meldung>
            <fieldset className="m-0 p-0 border-0 flex flex-col gap-1">
              <legend className="text-sm font-semibold mb-1">Diese Konten bleiben</legend>
              <div className="max-h-56 overflow-y-auto border border-rand rounded-md px-3 py-1.5 flex flex-col" data-testid="leeren-konten">
                {v.benutzer.map((b) => (
                  <label key={b.id} className="flex items-center gap-2 text-sm py-1">
                    <input type="checkbox" checked={b.eigene || behalten.has(b.id)} disabled={b.eigene}
                      aria-label={`${b.anzeigename} behalten`}
                      onChange={(ev) => setBehalten((alt) => { const n = new Set(alt); if (ev.target.checked) n.add(b.id); else n.delete(b.id); return n; })} />
                    <span className="min-w-0 truncate">{b.anzeigename} <span className="gedaempft">({b.benutzername})</span></span>
                    <span className="ml-auto flex gap-1">
                      <Chip>{ROLLEN[b.rolle as keyof typeof ROLLEN] ?? b.rolle}</Chip>
                      {b.ist_test ? <Chip art="warn">Test</Chip> : null}
                      {b.nur_historisch ? <Chip>ohne Login</Chip> : null}
                      {b.eigene ? <Chip art="ok">eigenes Konto</Chip> : null}
                    </span>
                  </label>
                ))}
              </div>
              <span className="text-xs gedaempft">{behalten.size} bleiben, {weg} werden entfernt. Das eigene Konto bleibt immer.</span>
            </fieldset>
            <Feld label="Beginn" hinweis="Angemeldete Benutzer sehen den Hinweis oben auf jeder Seite.">
              {(p) => (
                <Auswahl {...p} value={minuten} onChange={(ev) => setMinuten(ev.target.value)}>
                  {daten.minuten.map((m) => <option key={m} value={m}>{m === 0 ? "sofort" : `in ${m} Minuten`}</option>)}
                </Auswahl>
              )}
            </Feld>
            <div className="flex flex-col gap-1">
              <span className="text-sm">Bestätigungscode zum Abtippen (10 Minuten gültig):</span>
              <span className="num text-2xl font-semibold tracking-[.3em] select-none" data-testid="leeren-code" aria-label={`Bestätigungscode ${v.code.split("").join(" ")}`}>{v.code}</span>
            </div>
            <Feld label="Bestätigungscode eingeben" fehler={f.bestaetigung} pflicht>
              {(p) => <Eingabe {...p} autoComplete="off" value={bestaetigung} onChange={(ev) => setBestaetigung(ev.target.value)} />}
            </Feld>
            <ZweiFaktorFehlt />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
              <Feld label="Ihr Passwort" fehler={f.kennwort} pflicht>
                {(p) => <Eingabe {...p} type="password" autoComplete="current-password" value={kennwort} onChange={(ev) => setKennwort(ev.target.value)} />}
              </Feld>
              {zf.feld(f.code)}
            </div>
          </>
        )}
        {los.error && !Object.keys(f).length ? <Meldung art="fehler">{los.error.message}</Meldung> : null}
        {f.minuten || f.behalten || f.wirklich ? <Meldung art="fehler">{f.minuten || f.behalten || f.wirklich}</Meldung> : null}
        <button type="submit" hidden />
      </form>
      )}
    </Dialog>
  );
}
