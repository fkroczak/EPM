/**
 * Bestätigen und ausführen: Tätigkeit an den Server (Systemagent) oder im EPM, mit Warnung an die Angemeldeten und
 * – je nach Tätigkeit – Passwort und zweitem Faktor. Gemeinsam für Administration › System und die Kacheln der
 * Startseite (liegt deshalb nicht in der Seite System, die sonst mitgeladen würde).
 */
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiFehler, api } from "@/lib/api";
import type { Feldfehler } from "@/lib/api";
import { useIch } from "@/lib/auth";
import type { Aktion, Aufgabe, Auftrag, Uebersicht } from "@/lib/system";
import { Auswahl, Eingabe, Feld, Knopf, Meldung, Textfeld } from "@/components/ui/basis";
import { ZweiFaktorFehlt } from "@/components/ZweiFaktorFehlt";
import { useZweiterFaktor } from "@/components/ZweiterFaktor";
import { Dialog } from "@/components/ui/dialog";
import { useHinweis } from "@/components/ui/hinweise";

export type Wahl = { art: "server"; aktion: Aktion } | { art: "epm"; aufgabe: Aufgabe };

export function AusfuehrenDialog({ wahl, daten, onZu }: { wahl: Wahl | null; daten: Uebersicht; onZu: () => void }) {
  const qc = useQueryClient();
  const melden = useHinweis();
  const ich = useIch();
  const [kennwort, setKennwort] = useState("");
  const zf = useZweiterFaktor();
  const [minuten, setMinuten] = useState("0");
  const [text, setText] = useState("");
  const [pruefsummen, setPruefsummen] = useState(false);
  useEffect(() => { setKennwort(""); zf.zuruecksetzen(); setMinuten(wahl && wahl.art === "server" && wahl.aktion.warnen ? "5" : "0"); setText(""); setPruefsummen(false); }, [wahl]);
  const los = useMutation({
    mutationFn: () => {
      if (!wahl) throw new Error("keine Auswahl");
      if (wahl.art === "epm") return api<Auftrag>("system/epm/", { body: { aufgabe: wahl.aufgabe.code, pruefsummen } });
      const a = wahl.aktion;
      return api<Auftrag>("system/auftraege/", { body: {
        aktion: a.code, ...(a.warnen ? { minuten: Number(minuten), hinweis: text.trim() || undefined } : {}),
        ...(a.bestaetigung === "2fa" ? { kennwort, ...zf.body } : {}),
      } });
    },
    onSuccess: (a) => {
      void qc.invalidateQueries({ queryKey: ["system"] });
      void qc.invalidateQueries({ queryKey: ["systemhinweis"] });
      melden(a.ziel === "epm" ? `${a.name}: ${a.ergebnis}` : `${a.name}: Auftrag an den Server übergeben.`, a.status === "fehler" ? "fehler" : undefined);
      onZu();
    },
  });
  if (!wahl) return null;
  const f: Feldfehler = los.error instanceof ApiFehler ? los.error.felder : {};
  const name = wahl.art === "server" ? wahl.aktion.name : wahl.aufgabe.name;
  const a = wahl.art === "server" ? wahl.aktion : null;
  const andere = daten.angemeldet.filter((s) => !s.eigene);
  // je Person nur einmal nennen (eine Person kann an mehreren Geräten angemeldet sein)
  const namen = [...new Set(andere.map((s) => s.name))];
  const zfa = a?.bestaetigung === "2fa";
  return (
    <Dialog offen onOffen={(o) => { if (!o) onZu(); }} titel={name} breite={zfa ? 560 : 480}
      beschreibung={wahl.art === "server" ? wahl.aktion.beschreibung : wahl.aufgabe.beschreibung}
      fuss={<>
        <Knopf onClick={onZu}>Abbrechen</Knopf>
        <Knopf variante={zfa ? "dng" : "pri"} laedt={los.isPending} disabled={zfa && (!ich.zweiter_faktor || !kennwort || !zf.bereit)} onClick={() => los.mutate()}>
          {zfa ? "Bestätigen und ausführen" : "Ausführen"}</Knopf>
      </>}>
      <form className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); los.mutate(); }}>
        {a?.sichern ? <Meldung art="info">Vorher erstellt der Server automatisch eine Sicherung. Schlägt sie fehl, wird nichts verändert.</Meldung> : null}
        {a && !daten.agent.erreichbar ? (
          <Meldung art="warn">Der Systemagent auf dem Server meldet sich gerade nicht. Der Auftrag wartet, bis er wieder läuft.</Meldung>
        ) : null}
        {a?.warnen ? (
          <>
            <Feld label="Beginn" hinweis={namen.length ? `Angemeldet: ${namen.join(", ")} – sie sehen den Hinweis oben auf jeder Seite.`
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
          </>
        ) : null}
        {wahl.art === "epm" && wahl.aufgabe.code === "dokumente_pruefen" ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={pruefsummen} onChange={(e) => setPruefsummen(e.target.checked)} />
            mit Prüfsummen (liest jede Datei vollständig, dauert bei vielen Dokumenten länger)
          </label>
        ) : null}
        {wahl.art === "epm" && wahl.aufgabe.code === "alle_abmelden" ? (
          <Meldung art="warn">{andere.length} andere Anmeldungen werden beendet. Was diese Benutzer nicht gespeichert haben, geht verloren.</Meldung>
        ) : null}
        {zfa ? (
          <>
            <ZweiFaktorFehlt />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
              <Feld label="Ihr Passwort" fehler={f.kennwort} pflicht>
                {(p) => <Eingabe {...p} type="password" autoComplete="current-password" value={kennwort} onChange={(e) => setKennwort(e.target.value)} />}
              </Feld>
              {zf.feld(f.code)}
            </div>
          </>
        ) : null}
        {los.error && !Object.keys(f).length ? <Meldung art="fehler">{los.error.message}</Meldung> : null}
        {f.minuten ? <Meldung art="fehler">{f.minuten}</Meldung> : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
