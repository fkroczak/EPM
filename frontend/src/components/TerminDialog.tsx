/** Termin anlegen oder ändern: Rückruf, Wiedervorlage, Praxistermin (mit Terminort), Sonstiges.
 *  Nach dem Speichern eines neuen oder verschobenen Praxistermins: „Terminbestätigung an … schicken?“ (F185). */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiFehler, api } from "@/lib/api";
import type { Feldfehler } from "@/lib/api";
import { useAuswahl } from "@/lib/daten";
import { heuteIso, zeitpunkt } from "@/lib/format";
import { TERMINARTEN } from "@/lib/typen";
import type { PatientZeile, Termin } from "@/lib/typen";
import { Auswahl, Eingabe, Feld, Knopf, Meldung, Textfeld } from "@/components/ui/basis";
import { Dialog } from "@/components/ui/dialog";
import { useHinweis } from "@/components/ui/hinweise";
import { PatientWahl } from "./PatientWahl";
import { BestaetigungAngebot, BestaetigungChip, BestaetigungDialog, SchonBestaetigt, bestaetigungFehlt } from "./TerminBestaetigung";

export function TerminDialog({ offen, onOffen, patientId, patientName, termin, datum, mitAkte }: {
  offen: boolean; onOffen: (o: boolean) => void; patientId?: number; patientName?: string;
  /** Knopf „Akte öffnen“ beim Ändern (Kalender, Startseite) */
  mitAkte?: boolean;
  /** vorhandener, offener Termin zum Ändern */
  termin?: Termin | null;
  /** Vorgabe für das Datum eines neuen Termins (z. B. Klick auf einen Tag im Kalender), „JJJJ-MM-TT“ */
  datum?: string;
}) {
  const [patient, setPatient] = useState<PatientZeile | null>(null);
  const [art, setArt] = useState("rueckruf");
  const [ort, setOrt] = useState("");
  const [faellig, setFaellig] = useState(heuteIso());
  const [uhr, setUhr] = useState("");
  const [titel, setTitel] = useState("");
  const [notiz, setNotiz] = useState("");
  // „Abgesagt“ (Wunsch 12.12.2026): null = zu, sonst der Grund der Absage, der gerade eingegeben wird
  const [absage, setAbsage] = useState<string | null>(null);
  const orte = useAuswahl("terminort");
  // Praxistermin ohne Ort: Praxis Dr. Holtmeier vorschlagen, damit der Termin auf dem Infoblatt an die Praxis steht (F177)
  const holtmeier = orte.data?.find((o) => /holtmeier/i.test(o.wert));
  // „kein“: bewusst ohne Ort gewählt – dann nichts vorschlagen
  const ortWert = ort === "kein" ? "" : ort || (art === "praxistermin" && holtmeier ? String(holtmeier.id) : "");
  const qc = useQueryClient();
  const melden = useHinweis();
  // F185: nach dem Speichern die Frage „Terminbestätigung schicken?“, danach „Schreiben und E-Mail“
  const [angebot, setAngebot] = useState<Termin | null>(null);
  const [bestaetigen, setBestaetigen] = useState<Termin | null>(null);
  useEffect(() => {
    if (!offen) return;
    setAbsage(null);
    if (termin) {
      setArt(termin.art); setOrt(termin.ort ? String(termin.ort) : ""); setFaellig(termin.faellig_am);
      setUhr(termin.uhrzeit ? termin.uhrzeit.slice(0, 5) : ""); setTitel(termin.titel); setNotiz(termin.notiz);
    } else {
      // „Neuer Termin“ beginnt leer – auch nach einem abgebrochenen Ändern oder einem früheren Anlegen
      setPatient(null); setArt("rueckruf"); setOrt(""); setFaellig(datum || heuteIso()); setUhr(""); setTitel(""); setNotiz("");
    }
  }, [offen, termin, datum]);
  const speichern = useMutation({
    mutationFn: () => {
      const daten = {
        art,
        ort: art === "praxistermin" && ortWert ? Number(ortWert) : null,
        faellig_am: faellig,
        uhrzeit: uhr || null,
        titel: titel.trim() || TERMINARTEN[art],
        notiz,
      };
      return termin
        ? api<Termin>(`termine/${termin.id}/`, { method: "PATCH", body: daten })
        : api<Termin>("termine/", { body: { ...daten, patient: patientId ?? patient?.id } });
    },
    onSuccess: (neu) => {
      // neu angelegt, zum Praxistermin gemacht oder verschoben (Datum, Uhrzeit, Ort): Bestätigung anbieten
      const verschoben = !termin || termin.art !== neu.art || termin.faellig_am !== neu.faellig_am
        || (termin.uhrzeit ?? "").slice(0, 5) !== (neu.uhrzeit ?? "").slice(0, 5) || termin.ort !== neu.ort;
      if (verschoben && bestaetigungFehlt(neu)) setAngebot(neu);
      void qc.invalidateQueries({ queryKey: ["startseite"] });
      void qc.invalidateQueries({ queryKey: ["termine"] });
      void qc.invalidateQueries({ queryKey: ["kalender"] });
      void qc.invalidateQueries({ queryKey: ["patient"] });
      melden(termin ? "Termin geändert." : "Termin angelegt.");
      onOffen(false);
      setPatient(null);
      setTitel("");
      setNotiz("");
      setUhr("");
    },
  });
  // Kalender: Klick auf einen offenen Termin öffnet gleich diesen Dialog – dort auch „Erledigt“ und „Akte öffnen“
  // (Vorschlag „Bearbeiten sichtbar“, 08.10.2026)
  const abhaken = useMutation({
    mutationFn: () => api<Termin>(`termine/${termin!.id}/erledigt/`, { method: "POST" }),
    onSuccess: (t) => {
      for (const k of [["startseite"], ["termine"], ["kalender"], ["patient", t.patient]]) void qc.invalidateQueries({ queryKey: k });
      melden(`Erledigt: ${t.patient_name}`);
      onOffen(false);
    },
  });
  // Absage durch den Patienten: Termin verschwindet aus Kalender und Startseite wie bei „×“ › „nicht mehr nötig“ (F142),
  // der Grund steht im Verlauf der Akte. Löschen gibt es bewusst nicht – rückgängig über „Ausgeblendete“.
  const absagen = useMutation({
    mutationFn: () => {
      const grund = (absage ?? "").trim();
      return api<Termin>(`termine/${termin!.id}/ausblenden/`, {
        body: { dauerhaft: true, grund: (grund ? `Abgesagt: ${grund}` : "Abgesagt").slice(0, 300) },
      });
    },
    onSuccess: (t) => {
      for (const k of [["startseite"], ["termine"], ["kalender"], ["patient", t.patient]]) void qc.invalidateQueries({ queryKey: k });
      melden(`Abgesagt: ${t.patient_name}`);
      onOffen(false);
    },
  });
  const { reset } = speichern;
  useEffect(() => { if (offen) reset(); }, [offen, reset]);
  const f: Feldfehler = speichern.error instanceof ApiFehler ? speichern.error.felder : {};
  const bestaetigung = termin && termin.art === "praxistermin" && (termin.bestaetigung_am || bestaetigungFehlt(termin));
  return (
    <>
    <Dialog offen={offen} onOffen={onOffen} titel={termin ? "Termin bearbeiten" : "Neuer Termin"}
      beschreibung={patientName ? `für ${patientName}` : "Erscheint im Kalender und auf der Startseite unter „Termine und Wiedervorlagen“."}
      fuss={<>
        {termin && mitAkte ? <Link className="btn sec mr-auto" to={`/patienten/${termin.patient}`}>Akte öffnen</Link> : null}
        <Knopf onClick={() => onOffen(false)}>Abbrechen</Knopf>
        {termin && !termin.erledigt_am && !termin.ausgeblendet && absage === null
          ? <Knopf onClick={() => setAbsage("")}>Abgesagt</Knopf> : null}
        {termin && !termin.erledigt_am ? <Knopf icon="haken" laedt={abhaken.isPending} onClick={() => abhaken.mutate()}>Erledigt</Knopf> : null}
        <Knopf variante="pri" laedt={speichern.isPending} disabled={!termin && !patientId && !patient}
          onClick={() => speichern.mutate()}>Speichern</Knopf>
      </>}>
      <form className="grid grid-cols-2 gap-4" onSubmit={(e) => { e.preventDefault(); speichern.mutate(); }}>
        {!patientId && !termin ? (
          <Feld label="Patient" className="col-span-2" fehler={f.patient} pflicht>
            {(p) => <PatientWahl id={p.id} wert={patient} onWahl={setPatient} fehler={!!f.patient} neuAnlegen />}
          </Feld>
        ) : null}
        <Feld label="Art" fehler={f.art}>
          {(p) => (
            <Auswahl {...p} value={art} onChange={(e) => setArt(e.target.value)}>
              {Object.entries(TERMINARTEN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Auswahl>
          )}
        </Feld>
        <Feld label="Ort" fehler={f.ort} hinweis={art !== "praxistermin" ? "nur bei Praxisterminen"
          : !ortWert ? "Ohne Ort steht der Termin nicht auf dem Infoblatt an die Praxis" : undefined}>
          {(p) => (
            <Auswahl {...p} value={ortWert} disabled={art !== "praxistermin"} onChange={(e) => setOrt(e.target.value || "kein")}>
              <option value="">—</option>
              {(orte.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.wert}</option>)}
            </Auswahl>
          )}
        </Feld>
        <Feld label="Datum" fehler={f.faellig_am} pflicht>
          {(p) => <Eingabe {...p} type="date" value={faellig} onChange={(e) => setFaellig(e.target.value)} />}
        </Feld>
        <Feld label="Uhrzeit" hinweis="leer = ganztägig" fehler={f.uhrzeit}>
          {(p) => <Eingabe {...p} type="time" value={uhr} onChange={(e) => setUhr(e.target.value)} />}
        </Feld>
        <Feld label="Titel" className="col-span-2" fehler={f.titel} hinweis="z. B. „Laborwerte besprechen“">
          {(p) => <Eingabe {...p} value={titel} maxLength={200} onChange={(e) => setTitel(e.target.value)} />}
        </Feld>
        <Feld label="Notiz" className="col-span-2" fehler={f.notiz}>
          {(p) => <Textfeld {...p} rows={2} value={notiz} onChange={(e) => setNotiz(e.target.value)} />}
        </Feld>
        {speichern.error && !Object.keys(f).length ? <Meldung art="fehler" className="col-span-2">{speichern.error.message}</Meldung> : null}
        {absage !== null ? (
          <div className="col-span-2 flex flex-col gap-2 border border-rand rounded-lg p-3" data-testid="termin-absage">
            <Feld label="Grund der Absage" hinweis="z. B. „Krankheit“ – steht im Verlauf der Akte">
              {(p) => <Eingabe {...p} autoFocus value={absage} maxLength={280} onChange={(e) => setAbsage(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); absagen.mutate(); } }} />}
            </Feld>
            <span className="flex gap-2 justify-end">
              <Knopf onClick={() => setAbsage(null)}>Zurück</Knopf>
              <Knopf variante="pri" laedt={absagen.isPending} onClick={() => absagen.mutate()}>Absage speichern</Knopf>
            </span>
          </div>
        ) : null}
        {absagen.error ? <Meldung art="fehler" className="col-span-2">{absagen.error.message}</Meldung> : null}
        {abhaken.error ? <Meldung art="fehler" className="col-span-2">{abhaken.error.message}</Meldung> : null}
        {bestaetigung ? (
          <div className="col-span-2 flex items-center gap-2 flex-wrap text-[0.8125rem]" data-testid="termin-bestaetigung">
            <span className="gedaempft">Terminbestätigung:</span>
            <BestaetigungChip termin={termin} />
            {termin.bestaetigung_am && termin.bestaetigung_von_name ? <span className="gedaempft">von {termin.bestaetigung_von_name}</span> : null}
            <Knopf klein icon="mail" onClick={() => { onOffen(false); setBestaetigen(termin); }}>
              {termin.bestaetigung_am ? "Erneut erstellen" : "Bestätigung erstellen"}</Knopf>
            {!termin.bestaetigung_am ? <SchonBestaetigt termin={termin} onFertig={() => onOffen(false)} /> : null}
          </div>
        ) : null}
        {termin ? <span className="col-span-2 text-[0.8125rem] gedaempft" data-testid="termin-angelegt">
          Angelegt {zeitpunkt(termin.angelegt_am)}{termin.angelegt_von_name ? ` von ${termin.angelegt_von_name}` : ""}</span> : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
    <BestaetigungAngebot termin={angebot} onNein={() => setAngebot(null)}
      onJa={() => { setBestaetigen(angebot); setAngebot(null); }} />
    <BestaetigungDialog termin={bestaetigen} offen={!!bestaetigen} onOffen={(o) => { if (!o) setBestaetigen(null); }} />
    </>
  );
}
