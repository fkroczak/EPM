/** Entwurf 9 · Dokumente: Hochladen (Typ am Inhalt geprüft), Vorschau, Metadaten, Altdokumente prüfen, ausblenden. */
import { KiUebersetzung } from "@/components/KiUebersetzung";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiFehler, abfrage, alle, api } from "@/lib/api";
import type { Feldfehler } from "@/lib/api";
import { useAuswahl } from "@/lib/daten";
import { dateigroesse, datum, eingabeDatum, zeitpunkt } from "@/lib/format";
import { DOKUMENT_REITER } from "@/lib/typen";
import type { Dokument, PatientZeile } from "@/lib/typen";
import { useAuth } from "@/lib/auth";
import { FirmaMarke } from "@/components/FirmenWahl";
import { PatientWahl } from "@/components/PatientWahl";
import { ZweiFaktorFehlt } from "@/components/ZweiFaktorFehlt";
import { useZweiterFaktor } from "@/components/ZweiterFaktor";
import { Anzeige, Auswahl, Chip, Eingabe, Fehleranzeige, Feld, Karte, Knopf, Laden, Leer, Meldung, Textfeld, cx } from "@/components/ui/basis";
import { useHinweis } from "@/components/ui/hinweise";
import { Icon } from "@/components/ui/icon";
import { Dialog } from "@/components/ui/dialog";
import { PdfLeser, PdfVorschau } from "@/components/PdfAnsicht";
import { Bestaetigen } from "@/components/Bestaetigen";
import { name, useAkte } from "./Akte";

const DATUMSQUELLE: Record<string, string> = {
  eingabe: "eingegeben", pdf: "aus PDF-Metadaten", exif: "aus EXIF", dateidatum: "Dateidatum (keine Metadaten)",
};

function quelle(d: Dokument) {
  if (d.herkunft === "altsystem") return `Altsystem · Datum ${DATUMSQUELLE[d.datum_quelle] ?? d.datum_quelle}`;
  if (d.herkunft === "system") return `Im System erzeugt am ${zeitpunkt(d.hochgeladen_am)}`;
  if (d.herkunft === "scan") return `Aus „Scans“ zugeordnet am ${zeitpunkt(d.hochgeladen_am)} (Text erkannt)`;
  return `Hochgeladen am ${zeitpunkt(d.hochgeladen_am)}`;
}

function dateiUrl(d: Dokument, anzeigen: boolean) {
  return `/api/dokumente/${d.id}/datei/${anzeigen ? "?anzeigen=1" : ""}`;
}

function istPdf(dok: Dokument) {
  return dok.mime === "application/pdf";
}

/** Vorschau; Antippen öffnet das Dokument in voller Größe wie „Öffnen“ (Wunsch 11.10.2026) */
function Vorschau({ dok, onOeffnen }: { dok: Dokument; onOeffnen: () => void }) {
  if (dok.mime.startsWith("image/")) {
    return (
      <button type="button" className="vorschau-oeffnen" onClick={onOeffnen} title="In voller Größe öffnen" data-testid="vorschau-oeffnen">
        <img src={dateiUrl(dok, true)} alt={dok.titel} className="w-full max-h-[20rem] object-contain rounded-lg border border-rand bg-fein" />
      </button>
    );
  }
  if (istPdf(dok)) {
    // eigene Anzeige statt PDF-Programm des Browsers (Adobe Reader blendet dort eine schwarze Leiste ein)
    return <PdfVorschau url={dateiUrl(dok, true)} titel={dok.titel} onOeffnen={onOeffnen} />;
  }
  if (dok.mime.startsWith("text/")) {
    return (
      <div className="relative">
        <iframe title={`Vorschau ${dok.titel}`} src={dateiUrl(dok, true)} className="w-full h-[20rem] rounded-lg border border-rand bg-white" />
        {/* ein Rahmen schluckt Klicks – darüber eine unsichtbare Fläche zum Öffnen */}
        <button type="button" className="absolute inset-0 bg-transparent border-0 cursor-zoom-in" onClick={onOeffnen}
          aria-label={`${dok.titel} in voller Größe öffnen`} data-testid="vorschau-oeffnen" />
      </div>
    );
  }
  return <div className="h-[7.5rem] flex items-center justify-center text-sm gedaempft border border-dashed border-rand rounded-lg">Keine Vorschau</div>;
}

/** Falscher Patient: Dokument dem richtigen Patienten zuordnen (Festlegung 02.10.2026). */
function UmhaengenDialog({ dok, offen, onOffen }: { dok: Dokument; offen: boolean; onOffen: (o: boolean) => void }) {
  const { patient } = useAkte();
  const qc = useQueryClient();
  const melden = useHinweis();
  const [ziel, setZiel] = useState<PatientZeile | null>(null);
  const [grund, setGrund] = useState("");
  const [geprueft, setGeprueft] = useState(false);
  useEffect(() => { if (offen) { setZiel(null); setGrund(""); setGeprueft(false); } }, [offen]);
  const umhaengen = useMutation({
    mutationFn: () => api<Dokument>(`dokumente/${dok.id}/umhaengen/`, { body: { patient: ziel?.id, grund: grund.trim() } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["patient"] });
      void qc.invalidateQueries({ queryKey: ["startseite"] });
      melden(`Dokument ${ziel ? name(ziel) : ""} zugeordnet.`);
      onOffen(false);
    },
  });
  const f: Feldfehler = umhaengen.error instanceof ApiFehler ? umhaengen.error.felder : {};
  return (
    <Dialog offen={offen} onOffen={onOffen} titel="Dokument dem richtigen Patienten zuordnen" breite={620}
      beschreibung={`„${dok.titel}“ ist bei ${name(patient)} abgelegt.`}
      fuss={<><Knopf onClick={() => onOffen(false)}>Abbrechen</Knopf>
        <Knopf variante="pri" laedt={umhaengen.isPending} disabled={!ziel || grund.trim().length < 5 || !geprueft} onClick={() => umhaengen.mutate()}>Speichern</Knopf></>}>
      <div className="flex flex-col gap-3" data-testid="umhaengen">
        <Feld label="Richtiger Patient" fehler={f.patient}>
          {(p) => <PatientWahl id={p.id} wert={ziel} onWahl={(z) => { setZiel(z); setGeprueft(false); }} fehler={!!f.patient}
            test={patient.ist_test ? "nur" : "ohne"} ohne={patient.id} />}
        </Feld>
        <Feld label="Grund" fehler={f.grund} hinweis="z. B. „beim falschen Patienten hochgeladen“">
          {(p) => <Textfeld {...p} rows={2} value={grund} onChange={(e) => setGrund(e.target.value)} />}
        </Feld>
        {ziel ? (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={geprueft} onChange={(e) => setGeprueft(e.target.checked)} className="mt-1" />
            <span>Ich habe geprüft, dass das Dokument zu <strong>{name(ziel)}</strong> (Nr. {ziel.nummer}, geboren {datum(ziel.geburtsdatum)}) gehört.</span>
          </label>
        ) : null}
        <span className="text-[0.8125rem] gedaempft leading-normal">
          Die Datei bleibt unverändert. Hier im Verlauf steht danach nur „einer anderen Akte zugeordnet“ – ohne Titel
          und ohne den anderen Patienten. Beim richtigen Patienten steht „von einer anderen Akte übernommen“ mit Grund. Das
          Protokoll der Administration hält den Vorgang vollständig fest.
        </span>
        {umhaengen.error && !Object.keys(f).length ? <Fehleranzeige fehler={umhaengen.error} /> : null}
      </div>
    </Dialog>
  );
}

/** Endgültig löschen: Mediziner und Admin (auch bei echten Akten), mit Passwort, Code aus der Authenticator-App und abgetipptem Bestätigungscode. */
function LoeschenDialog({ dok, offen, onOffen }: { dok: Dokument; offen: boolean; onOffen: (o: boolean) => void }) {
  const { patient } = useAkte();
  const qc = useQueryClient();
  const melden = useHinweis();
  const [grund, setGrund] = useState("");
  const [kennwort, setKennwort] = useState("");
  const zf = useZweiterFaktor({ notfallcodes: false });
  const zweiterFaktor = !!useAuth().ich?.zweiter_faktor;
  const [bestaetigung, setBestaetigung] = useState("");
  const vorbereiten = useMutation({
    mutationFn: () => api<{ code: string; gueltig_bis: string }>(`dokumente/${dok.id}/loeschen-vorbereiten/`, { method: "POST" }),
  });
  const { mutate: vorbereitenStarten, reset: vorbereitenZuruecksetzen } = vorbereiten;
  useEffect(() => {
    if (!offen) return;
    setGrund(""); setKennwort(""); zf.zuruecksetzen(); setBestaetigung("");
    vorbereitenZuruecksetzen();
    vorbereitenStarten();
  }, [offen, vorbereitenStarten, vorbereitenZuruecksetzen]);
  const loeschen = useMutation({
    mutationFn: () => api(`dokumente/${dok.id}/loeschen/`, { body: { grund: grund.trim(), kennwort, ...zf.body, bestaetigung } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["patient", patient.id] });
      void qc.invalidateQueries({ queryKey: ["startseite"] });
      melden("Dokument endgültig gelöscht.");
      onOffen(false);
    },
    onError: () => { setKennwort(""); zf.zuruecksetzen(); },
  });
  const f: Feldfehler = loeschen.error instanceof ApiFehler ? loeschen.error.felder : {};
  const abgelaufen = /abgelaufen|neuen anfordern/.test(f.bestaetigung ?? "");
  return (
    <Dialog offen={offen} onOffen={onOffen} titel="Dokument endgültig löschen" breite={600}
      beschreibung={`„${dok.titel}“ bei ${name(patient)}`}
      fuss={<><Knopf onClick={() => onOffen(false)}>Abbrechen</Knopf>
        <Knopf variante="dng" laedt={loeschen.isPending} onClick={() => loeschen.mutate()}
          disabled={!vorbereiten.data || grund.trim().length < 10 || !zweiterFaktor || !kennwort || !zf.bereit || bestaetigung.trim().length < 6}>Endgültig löschen</Knopf></>}>
      <div className="flex flex-col gap-3" data-testid="loeschen">
        <Meldung art="fehler">Datei, Inhalt, Titel, Dateiname, Notiz und Datum werden unwiederbringlich gelöscht – auch aus Historie und Audit-Log (Art. 17 DSGVO). Es bleibt nur ein Nachweis ohne Inhalt. Im Verlauf steht „endgültig gelöscht“ mit Grund. Im Audit-Log stehen Dokumentnummer, Typ, Prüfsumme, Person und Zeitpunkt. Ältere Sicherungen enthalten das Dokument noch bis zu ihrem Ablauf. Nach einer Wiederherstellung wird es automatisch erneut gelöscht. Gehört das Dokument einem anderen Patienten der Stiftung? Dann bitte stattdessen „Anderem Patienten zuordnen“ wählen.</Meldung>
        <Feld label="Grund" fehler={f.grund} hinweis="mindestens 10 Zeichen · ohne Namen oder Gesundheitsangaben der fremden Person – der Grund bleibt im Protokoll">
          {(p) => <Textfeld {...p} rows={2} value={grund} onChange={(e) => setGrund(e.target.value)} />}
        </Feld>
        <ZweiFaktorFehlt />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
          <Feld label="Passwort" fehler={f.kennwort}>{(p) => <Eingabe {...p} type="password" autoComplete="current-password" value={kennwort} onChange={(e) => setKennwort(e.target.value)} />}</Feld>
          {zf.feld(f.code)}
        </div>
        <div className="flex items-end gap-3 flex-wrap">
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">Bestätigungscode</span>
            {/* abtippen statt kopieren: nicht markierbar */}
            <span data-testid="bestaetigungscode" aria-label={vorbereiten.data ? `Bestätigungscode ${vorbereiten.data.code.split("").join(" ")}` : undefined}
              className="select-none font-mono text-[1.375rem] font-semibold tracking-[0.3em] px-3 py-1 rounded-md bg-fein border border-rand">
              {vorbereiten.data?.code ?? "······"}</span>
          </div>
          <Feld label="Code abtippen" fehler={f.bestaetigung} className="flex-1 min-w-[10rem]">
            {(p) => <Eingabe {...p} autoComplete="off" className="font-mono uppercase tracking-[0.2em]" value={bestaetigung} onChange={(e) => setBestaetigung(e.target.value)} />}
          </Feld>
        </div>
        {abgelaufen ? <Knopf klein className="self-start" onClick={() => { loeschen.reset(); setBestaetigung(""); vorbereitenStarten(); }}>Neuen Bestätigungscode anfordern</Knopf> : null}
        <Fehleranzeige fehler={vorbereiten.error} />
        {loeschen.error && !Object.keys(f).length ? <Fehleranzeige fehler={loeschen.error} /> : null}
      </div>
    </Dialog>
  );
}

/** Erkannter Text eines Dokuments aus „Scans“ (F163): lesen und kopieren */
function TextDialog({ dok, offen, onOffen }: { dok: Dokument; offen: boolean; onOffen: (o: boolean) => void }) {
  const melden = useHinweis();
  const text = useQuery({
    queryKey: ["dokument", dok.id, "text"],
    queryFn: () => api<{ text: string; sicherheit: number | null; verfahren: string; erkannt_am: string }>(`dokumente/${dok.id}/text/`),
    enabled: offen,
  });
  const kopieren = async () => {
    try {
      await navigator.clipboard.writeText(text.data?.text ?? "");
      melden("Text kopiert.");
    } catch {
      melden("Kopieren nicht möglich – bitte den Text markieren und mit Strg C kopieren.", "fehler");
    }
  };
  return (
    <Dialog offen={offen} onOffen={onOffen} titel={`Erkannter Text: ${dok.titel}`} breite={900}
      beschreibung={text.data ? `erkannt am ${zeitpunkt(text.data.erkannt_am)}${text.data.verfahren ? ` · ${text.data.verfahren}` : ""}${text.data.sicherheit != null ? ` · ${Math.round(text.data.sicherheit * 100)} % sicher` : ""}` : undefined}
      fuss={<><Knopf icon="kopieren" disabled={!text.data} onClick={() => void kopieren()}>Kopieren</Knopf><Knopf onClick={() => onOffen(false)}>Schließen</Knopf></>}>
      {text.isLoading ? <Laden /> : <pre tabIndex={0} className="m-0 font-mono text-[0.8125rem] whitespace-pre-wrap break-words max-h-[60vh] overflow-auto border border-rand rounded-lg p-3"
        data-testid="dokument-text">{text.data?.text}</pre>}
      {text.data?.text ? <KiUebersetzung text={text.data.text} sprachwahl /> : null}
      <Fehleranzeige fehler={text.error} />
    </Dialog>
  );
}

const TEXT_TYPEN = ["application/pdf", "image/jpeg", "image/png", "image/tiff"];

/**
 * „Text erkennen“ (F170): Der OCR-Dienst legt mit OCRmyPDF eine unsichtbare Textebene über die Seiten und ersetzt die
 * Datei durch diese PDF/A – das Aussehen bleibt. „Werte übernehmen“ (F171): Arbeitskopie in „Scans“ mit Prüfansicht.
 */
function Texterkennung({ dok }: { dok: Dokument }) {
  const { patient, erfassen } = useAkte();
  const { darf } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const melden = useHinweis();
  const [frage, setFrage] = useState(false);
  const laeuft = (e?: Dokument["erkennung"]) => !!e && (e.status === "wartet" || e.status === "laeuft");
  const stand = useQuery({
    queryKey: ["dokument", dok.id, "erkennung"],
    queryFn: () => api<Dokument>(`dokumente/${dok.id}/`),
    enabled: laeuft(dok.erkennung),
    refetchInterval: (q) => (laeuft(q.state.data?.erkennung ?? dok.erkennung) ? 2500 : false),
  });
  const e = stand.data?.erkennung ?? dok.erkennung ?? null;
  const vorher = useRef(e?.status);
  useEffect(() => {
    if (laeuft({ status: vorher.current } as Dokument["erkennung"]) && e && !laeuft(e)) {
      void qc.invalidateQueries({ queryKey: ["patient", patient.id] });
      melden(e.status === "fertig" ? "Text erkannt – das Dokument ist jetzt durchsuchbar." : `Text nicht erkannt: ${e.fehler}`,
        e.status === "fertig" ? "ok" : "fehler");
    }
    vorher.current = e?.status;
  }, [e?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const anfordern = useMutation({
    mutationFn: () => api<Dokument>(`dokumente/${dok.id}/text-erkennen/`, { method: "POST" }),
    onSuccess: (d) => {
      setFrage(false);
      qc.setQueryData(["dokument", dok.id, "erkennung"], d);
      void qc.invalidateQueries({ queryKey: ["patient", patient.id] });
    },
  });
  const werte = useMutation({
    mutationFn: () => api<{ scan: number }>(`dokumente/${dok.id}/werte-uebernehmen/`, { method: "POST" }),
    onSuccess: (r) => navigate(`/scans?id=${r.scan}`),
  });
  const textMoeglich = erfassen && !patient.ist_abgeschlossen && !!dok.text_erkennbar?.moeglich;
  const werteMoeglich = erfassen && !patient.ist_abgeschlossen && darf("scans_bearbeiten")
    && dok.herkunft !== "system" && TEXT_TYPEN.includes(dok.mime);
  if (!textMoeglich && !werteMoeglich && !e) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="dokument-texterkennung">
      {laeuft(e) ? (
        <Meldung art="info"><span className="flex items-center gap-2" data-testid="dokument-erkennung-laeuft">
          <span className="ladekreis" aria-hidden />
          {e!.status === "wartet" ? "Text erkennen: wartet auf den Erkennungsdienst …" : `Text wird erkannt … ${e!.schritt}`}
        </span></Meldung>
      ) : e?.status === "fehler" ? (
        <Meldung art="fehler">Text nicht erkannt: {e.fehler}</Meldung>
      ) : null}
      {anfordern.error ? <Meldung art="fehler">{anfordern.error.message}</Meldung> : null}
      {werte.error ? <Meldung art="fehler">{werte.error.message}</Meldung> : null}
      <div className="flex gap-2 flex-wrap">
        {textMoeglich && !laeuft(e) ? (
          <Knopf icon="scan" onClick={() => setFrage(true)} data-testid="dokument-text-erkennen">
            {dok.hat_text ? "Text neu erkennen" : "Text erkennen"}
          </Knopf>
        ) : null}
        {werteMoeglich ? (
          <Knopf icon="pfeilRechts" laedt={werte.isPending} onClick={() => werte.mutate()} data-testid="dokument-werte-uebernehmen"
            title="Laborwerte, BIA oder Diagnosen aus diesem Dokument in die Akte übernehmen (Prüfansicht in „Scans“)">
            Werte übernehmen
          </Knopf>
        ) : null}
      </div>
      <Bestaetigen offen={frage} onOffen={setFrage} titel={dok.hat_text ? "Text neu erkennen" : "Text erkennen"} knopf="Erkennen und ersetzen"
        laedt={anfordern.isPending} fehler={anfordern.error} onJa={() => anfordern.mutate()}
        text={<>EPM liest den Text aus dem Dokument und speichert eine durchsuchbare Fassung. Die Seiten sehen
          danach genauso aus wie vorher{dok.mime !== "application/pdf" ? " (das Bild wird dabei zur PDF)" : ""}; Titel,
          Typ, Datum und Notiz bleiben. Danach lässt sich das Dokument durchsuchen und der Text kopieren. Je nach
          Seitenzahl dauert das einige Minuten – die Akte kann währenddessen weiter benutzt werden.</>} />
    </div>
  );
}

function Details({ dok }: { dok: Dokument }) {
  const { patient, erfassen } = useAkte();
  const { darfBei } = useAuth();
  const [falsch, setFalsch] = useState<"umhaengen" | "loeschen" | null>(null);
  const umhaengenErlaubt = dok.herkunft !== "system" && !patient.ist_abgeschlossen && darfBei("dokumente_umhaengen", patient);
  const loeschenErlaubt = dok.herkunft !== "system" && !patient.ist_abgeschlossen && darfBei("dokumente_loeschen", patient);
  const typen = useAuswahl("dokumenttyp", false);
  const [titel, setTitel] = useState(dok.titel);
  const [typ, setTyp] = useState(dok.typ ? String(dok.typ) : "");
  const [am, setAm] = useState(dok.datum ? datum(dok.datum) : "");
  const [notiz, setNotiz] = useState(dok.notiz);
  const [lesen, setLesen] = useState(false);
  const [textOffen, setTextOffen] = useState(false);
  const qc = useQueryClient();
  const melden = useHinweis();
  useEffect(() => {
    setTitel(dok.titel); setTyp(dok.typ ? String(dok.typ) : ""); setAm(dok.datum ? datum(dok.datum) : ""); setNotiz(dok.notiz);
  }, [dok]);
  const neuLaden = () => {
    void qc.invalidateQueries({ queryKey: ["patient", patient.id] });
    void qc.invalidateQueries({ queryKey: ["startseite"] });
  };
  const speichern = useMutation({
    mutationFn: (art: "speichern" | "pruefen" | "ausblenden" | "einblenden") => {
      if (art === "ausblenden" || art === "einblenden") {
        return api<Dokument>(`dokumente/${dok.id}/`, { method: "PATCH", body: { ausgeblendet: art === "ausblenden" } });
      }
      const iso = am.trim() ? eingabeDatum(am) : null;
      if (am.trim() && !iso) throw new ApiFehler(400, "", null, { datum: "Bitte als TT.MM.JJJJ eingeben." });
      const daten = { titel: titel.trim(), typ: typ ? Number(typ) : null, datum: iso };
      if (art === "pruefen") return api<Dokument>(`dokumente/${dok.id}/geprueft/`, { body: daten });
      return api<Dokument>(`dokumente/${dok.id}/`, { method: "PATCH", body: { ...daten, notiz } });
    },
    onSuccess: (_d, art) => {
      neuLaden();
      melden({ speichern: "Dokument gespeichert.", pruefen: "Typ und Datum bestätigt.", ausblenden: "Dokument ausgeblendet.", einblenden: "Dokument wieder eingeblendet." }[art]);
    },
  });
  const f: Feldfehler = speichern.error instanceof ApiFehler ? speichern.error.felder : {};
  return (
    <div className="flex flex-col gap-3" data-testid="dokument-details">
      <span className="text-[0.8125rem] font-medium gedaempft">Vorschau</span>
      <Vorschau dok={dok} onOeffnen={() => (istPdf(dok) ? setLesen(true) : window.open(dateiUrl(dok, true), "_blank", "noopener"))} />
      <span className="font-medium break-words">{dok.titel}</span>
      {!dok.typ_geprueft && erfassen ? (
        <div className="meldung warn flex gap-2 items-start text-[0.8125rem]"><Icon name="warnung" /><span>Aus dem Altsystem übernommen. Bitte Typ und Datum prüfen.</span></div>
      ) : null}
      {dok.ausgeblendet ? <Chip>ausgeblendet</Chip> : null}
      {erfassen ? <>
      <Feld label="Titel" fehler={f.titel}>{(p) => <Eingabe {...p} value={titel} onChange={(e) => setTitel(e.target.value)} />}</Feld>
      <div className="grid grid-cols-2 gap-3">
        <Feld label="Typ" fehler={f.typ}>
          {(p) => (
            <Auswahl {...p} value={typ} onChange={(e) => setTyp(e.target.value)}>
              <option value="">—</option>
              {(typen.data ?? []).filter((t) => t.aktiv || String(t.id) === typ).map((t) => <option key={t.id} value={t.id}>{t.wert}</option>)}
            </Auswahl>
          )}
        </Feld>
        <Feld label="Datum" fehler={f.datum}>{(p) => <Eingabe {...p} className="num" value={am} onChange={(e) => setAm(e.target.value)} placeholder="TT.MM.JJJJ" />}</Feld>
      </div>
      <Feld label="Notiz" fehler={f.notiz}>{(p) => <Textfeld {...p} rows={2} value={notiz} onChange={(e) => setNotiz(e.target.value)} />}</Feld>
      </> : <>
        {/* nur lesen: Werte als Text statt ausgegrauter Felder */}
        <div className="grid grid-cols-2 gap-3">
          <Anzeige label="Typ">{dok.typ_name}</Anzeige>
          <Anzeige label="Datum">{dok.datum ? datum(dok.datum) : null}</Anzeige>
        </div>
        <Anzeige label="Notiz" mehrzeilig>{dok.notiz}</Anzeige>
      </>}
      <dl className="grid grid-cols-[5.625rem_minmax(0,1fr)] gap-x-2.5 gap-y-1.5 text-[0.8125rem] m-0">
        <dt className="gedaempft">Quelle</dt><dd className="m-0">{quelle(dok)}{dok.hochgeladen_von_name ? ` · ${dok.hochgeladen_von_name}` : ""}</dd>
        <dt className="gedaempft">Datei</dt><dd className="m-0 break-all">{dok.originalname}</dd>
        <dt className="gedaempft">Größe</dt><dd className="m-0 num">{dateigroesse(dok.groesse)}</dd>
        <dt className="gedaempft">Prüfsumme</dt><dd className="m-0 num" title={dok.sha256}>SHA-256 · {dok.sha256.slice(0, 4)}…{dok.sha256.slice(-4)}</dd>
      </dl>
      {speichern.error && !Object.keys(f).length ? <Meldung art="fehler">{speichern.error.message}</Meldung> : null}
      <div className="flex gap-2 flex-wrap">
        {istPdf(dok)
          ? <Knopf variante="pri" icon="auge" onClick={() => setLesen(true)}>Öffnen</Knopf>
          : <a className="btn pri" href={dateiUrl(dok, true)} target="_blank" rel="noopener"><Icon name="auge" />Öffnen</a>}
        <a className="btn sec" href={dateiUrl(dok, false)} download><Icon name="herunterladen" />Herunterladen</a>
        {dok.hat_text ? <Knopf icon="scan" onClick={() => setTextOffen(true)} data-testid="dokument-text-zeigen">Erkannter Text</Knopf> : null}
      </div>
      <Texterkennung key={dok.id} dok={dok} />
      {dok.hat_text ? <TextDialog dok={dok} offen={textOffen} onOffen={setTextOffen} /> : null}
      {istPdf(dok) ? (
        <Dialog offen={lesen} onOffen={setLesen} titel={dok.titel} breite={1100}
          beschreibung={<>{dok.originalname} · <a href={dateiUrl(dok, false)} download className="underline underline-offset-2">Herunterladen</a></>}>
          {lesen ? <PdfLeser url={dateiUrl(dok, true)} className="h-[68vh]" /> : null}
        </Dialog>
      ) : null}
      {erfassen ? (
        <div className="flex gap-2 flex-wrap">
          {!dok.typ_geprueft ? <Knopf variante="pri" laedt={speichern.isPending && speichern.variables === "pruefen"} onClick={() => speichern.mutate("pruefen")}>Typ und Datum bestätigen</Knopf> : null}
          <Knopf laedt={speichern.isPending && speichern.variables === "speichern"} onClick={() => speichern.mutate("speichern")}>Speichern</Knopf>
          <Knopf variante="geist" onClick={() => speichern.mutate(dok.ausgeblendet ? "einblenden" : "ausblenden")}>{dok.ausgeblendet ? "Wieder einblenden" : "Ausblenden"}</Knopf>
        </div>
      ) : null}
      {umhaengenErlaubt || loeschenErlaubt ? (
        <div className="flex flex-col gap-2 border-t border-rand pt-3" data-testid="falsch-zugeordnet">
          <span className="text-[0.8125rem] gedaempft">Falscher Patient oder fremdes Dokument?</span>
          <div className="flex gap-2 flex-wrap">
            {umhaengenErlaubt ? <Knopf klein icon="pfeilRechts" onClick={() => setFalsch("umhaengen")}>Anderem Patienten zuordnen</Knopf> : null}
            {loeschenErlaubt ? <Knopf klein variante="dng" onClick={() => setFalsch("loeschen")}>Endgültig löschen</Knopf> : null}
          </div>
          {umhaengenErlaubt ? <UmhaengenDialog dok={dok} offen={falsch === "umhaengen"} onOffen={(o) => setFalsch(o ? "umhaengen" : null)} /> : null}
          {loeschenErlaubt ? <LoeschenDialog dok={dok} offen={falsch === "loeschen"} onOffen={(o) => setFalsch(o ? "loeschen" : null)} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Seitenwechsel der Dokumentliste (Wunsch RGC 18.11.2026: auf dem Mac waren nur 11 von 33 Dokumenten zu sehen) */
const PRO_SEITE = [10, 20, 50, 0] as const;  // 0 = alle
const PRO_SEITE_SCHLUESSEL = "epm.dokumente.proSeite";

function gemerktProSeite(): number {
  try {
    const w = Number(localStorage.getItem(PRO_SEITE_SCHLUESSEL));
    return (PRO_SEITE as readonly number[]).includes(w) && localStorage.getItem(PRO_SEITE_SCHLUESSEL) !== null ? w : 20;
  } catch {
    return 20;
  }
}

type Hochladen = { name: string; status: "laeuft" | "ok" | "fehler"; meldung?: string };


/**
 * Reiter „Dokumente“ – oder, mit ``art`` (Kennung des Dokumenttyps), ein eigener Reiter der RGC nur mit diesem Typ
 * (OP-Berichte, Röntgen, Überweisungen, Einweisungen; 21.11.2026): dieselbe Liste, gefiltert, und neue Dateien
 * bekommen den Typ gleich mit.
 */
export function Dokumente({ art }: { art?: string } = {}) {
  const { patient, erfassen } = useAkte();
  const typen = useAuswahl("dokumenttyp", false);
  const typ = art ? (typen.data ?? []).find((t) => t.kennung === art) : undefined;
  const reiter = art ? DOKUMENT_REITER[art] : undefined;
  // Typ (noch) nicht geladen oder unter Vorlagen › Auswahllisten entfernt: keine ungefilterte Liste zeigen
  const typFehlt = !!art && !typ;
  // ?dokument=ID (z. B. aus der Karteikarte) wählt das Dokument vor
  const [params] = useSearchParams();
  const [gewaehlt, setGewaehlt] = useState<number | null>(() => Number(params.get("dokument")) || null);
  const [ausgeblendete, setAusgeblendete] = useState(false);
  const [ziehen, setZiehen] = useState(false);
  const [uploads, setUploads] = useState<Hochladen[]>([]);
  // Suche in Titel, Notiz und – bei Dokumenten aus „Scans“ – im erkannten Text (F163)
  const [suche, setSuche] = useState("");
  const begriff = suche.trim();
  const eingabe = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();
  const dokumente = useQuery({
    queryKey: ["patient", patient.id, "dokumente", ausgeblendete, begriff, ...(typ ? [typ.id] : [])],
    queryFn: () => alle<Dokument>(`dokumente/${abfrage({ patient: patient.id, ausgeblendet: ausgeblendete ? undefined : "false", search: begriff.length >= 2 ? begriff : undefined, typ: typ?.id })}`),
    placeholderData: (vorher) => vorher,
    enabled: !typFehlt,
  });
  const liste = dokumente.data ?? [];
  const aktiv = liste.find((d) => d.id === gewaehlt) ?? liste[0];
  const [proSeite, setProSeite] = useState(gemerktProSeite);
  const [seite, setSeite] = useState(1);
  const seiten = proSeite ? Math.max(1, Math.ceil(liste.length / proSeite)) : 1;
  const aktuelleSeite = Math.min(seite, seiten);
  const sichtbar = proSeite ? liste.slice((aktuelleSeite - 1) * proSeite, aktuelleSeite * proSeite) : liste;
  // neue Suche oder Filter: zurück auf Seite 1
  useEffect(() => setSeite(1), [begriff, ausgeblendete]);
  // ausgewähltes Dokument (z. B. ?dokument= oder nach dem Hochladen) auf seiner Seite zeigen
  useEffect(() => {
    if (!proSeite || gewaehlt == null) return;
    const i = liste.findIndex((d) => d.id === gewaehlt);
    if (i >= 0) setSeite(Math.floor(i / proSeite) + 1);
  }, [gewaehlt, proSeite, dokumente.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const proSeiteAendern = (w: number) => {
    setProSeite(w);
    setSeite(1);
    try { localStorage.setItem(PRO_SEITE_SCHLUESSEL, String(w)); } catch { /* ohne Speicher: nur für diese Ansicht */ }
  };
  const von = liste.length ? (proSeite ? (aktuelleSeite - 1) * proSeite + 1 : 1) : 0;
  const bis = proSeite ? Math.min(aktuelleSeite * proSeite, liste.length) : liste.length;

  const hochladen = async (dateien: FileList | File[]) => {
    for (const datei of Array.from(dateien)) {
      setUploads((u) => [...u.filter((x) => x.name !== datei.name), { name: datei.name, status: "laeuft" }]);
      const form = new FormData();
      form.append("patient", String(patient.id));
      form.append("datei", datei);
      form.append("titel", datei.name.replace(/\.[^.]+$/, ""));
      if (typ) form.append("typ", String(typ.id));
      try {
        const neu = await api<Dokument>("dokumente/", { form });
        setUploads((u) => u.map((x) => (x.name === datei.name ? { ...x, status: "ok" } : x)));
        setGewaehlt(neu.id);
      } catch (e) {
        const text = e instanceof ApiFehler ? (e.felder.datei || e.message) : String(e);
        setUploads((u) => u.map((x) => (x.name === datei.name ? { ...x, status: "fehler", meldung: text } : x)));
      }
    }
    void qc.invalidateQueries({ queryKey: ["patient", patient.id] });
  };

  if (typFehlt) {
    if (typen.isPending) return <Laden />;
    return <Meldung art="warn">Der Dokumenttyp für diesen Reiter fehlt. Bitte unter Vorlagen › Auswahllisten › Dokumenttyp
      prüfen, ob er ausgeblendet ist, oder EPM aktualisieren.</Meldung>;
  }
  return (
    <div className="akte-spalten stapel grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_21.25rem] fhd:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-5 items-start"
      data-testid={art ? `dokumente-${art}` : undefined}>
      <div className="flex flex-col gap-4 min-w-0">
        {erfassen ? (
          <div
            className={cx("rounded-[0.875rem] border-2 border-dashed px-5 py-6 flex items-center justify-center gap-3 flex-wrap text-sm", ziehen ? "border-akzent bg-akzent-weich" : "border-rand bg-flaeche")}
            onDragOver={(e) => { e.preventDefault(); setZiehen(true); }}
            onDragLeave={() => setZiehen(false)}
            onDrop={(e) => { e.preventDefault(); setZiehen(false); if (e.dataTransfer.files.length) void hochladen(e.dataTransfer.files); }}
            data-testid="ablage">
            <Icon name="hochladen" groesse={20} />
            <span>Dateien hierher (oder irgendwo auf die Akte) ziehen oder</span>
            <Knopf variante="pri" icon="plus" onClick={() => eingabe.current?.click()}>{reiter ? reiter.knopf : "Neues Dokument"}</Knopf>
            <span className="gedaempft text-[0.8125rem]">PDF, JPG, PNG, TXT · max. 50 MB</span>
            <input ref={eingabe} type="file" multiple hidden aria-label="Dateien hochladen" accept=".pdf,.jpg,.jpeg,.png,.txt,application/pdf,image/jpeg,image/png,text/plain"
              onChange={(e) => { if (e.target.files?.length) void hochladen(e.target.files); e.target.value = ""; }} />
          </div>
        ) : null}
        {uploads.length ? (
          <ul className="m-0 p-0 list-none flex flex-col gap-1.5" aria-live="polite" data-testid="uploads">
            {uploads.map((u) => (
              <li key={u.name} className={cx("meldung text-sm flex items-center gap-2", u.status === "fehler" ? "fehler" : u.status === "ok" ? "ok" : "info")}>
                <Icon name={u.status === "fehler" ? "warnung" : u.status === "ok" ? "haken" : "sanduhr"} />
                <span className="font-medium">{u.name}</span>
                <span>{u.status === "laeuft" ? "wird hochgeladen …" : u.status === "ok" ? "hochgeladen" : u.meldung}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <span className="lbl" data-testid="dokumente-anzahl">{seiten > 1 ? `${von}–${bis} von ${liste.length} Dokumenten` : `${liste.length} ${liste.length === 1 ? (reiter ? reiter.einzahl : "Dokument") : (reiter ? reiter.mehrzahl : "Dokumente")}`}</span>
          <label className="relative block grow max-w-sm">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 gedaempft pointer-events-none"><Icon name="suche" /></span>
            <input className="inp pl-[2.125rem]" type="search" aria-label="Dokumente durchsuchen" placeholder="Suchen in Titel, Notiz und erkanntem Text"
              value={suche} onChange={(e) => setSuche(e.target.value)} data-testid="dokumente-suche" />
          </label>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" checked={ausgeblendete} onChange={(e) => setAusgeblendete(e.target.checked)} /> Ausgeblendete anzeigen
          </label>
        </div>
        {/* Seitenwechsel über der Liste: bleibt sichtbar, auch wenn unten etwas abgeschnitten würde */}
        {liste.length > PRO_SEITE[0] ? (
          <div className="flex items-center justify-between gap-3 flex-wrap text-sm" data-testid="dokumente-seiten">
            <label className="flex items-center gap-2">
              <span className="gedaempft">Pro Seite</span>
              <select className="inp w-auto py-1" value={proSeite} onChange={(e) => proSeiteAendern(Number(e.target.value))} aria-label="Dokumente pro Seite">
                {PRO_SEITE.map((w) => <option key={w} value={w}>{w || "Alle"}</option>)}
              </select>
            </label>
            {seiten > 1 ? (
              <div className="flex items-center gap-2">
                <Knopf klein disabled={aktuelleSeite <= 1} onClick={() => setSeite(aktuelleSeite - 1)}>Zurück</Knopf>
                <span className="num" aria-live="polite">Seite {aktuelleSeite} von {seiten}</span>
                <Knopf klein disabled={aktuelleSeite >= seiten} onClick={() => setSeite(aktuelleSeite + 1)}>Weiter</Knopf>
              </div>
            ) : null}
          </div>
        ) : null}
        {/* eigener Scrollbereich: wird die Karte in der Spalte kürzer als die Tabelle, scrollt sie statt abzuschneiden */}
        <Karte className="overflow-auto min-h-0">
          {dokumente.isLoading ? <Laden /> : (
            <table className="tabelle" data-testid="dokumentliste">
              <thead><tr><th className="th">Dokument</th><th className="th">Typ</th><th className="th">Datum</th><th className="th text-right">Größe</th><th className="th">Von</th></tr></thead>
              <tbody>
                {sichtbar.map((d) => (
                  <tr key={d.id} className={cx(d.id === aktiv?.id && "gewaehlt", d.ausgeblendet && "opacity-60")}>
                    <td className="td">
                      <button type="button" className="bg-transparent border-0 p-0 cursor-pointer text-left inline-flex items-center gap-2 font-medium text-akzent-text"
                        aria-current={d.id === aktiv?.id ? "true" : undefined} onClick={() => setGewaehlt(d.id)}>
                        <Icon name={d.mime.startsWith("image/") ? "bild" : "dokument"} />{d.titel}
                      </button>
                      {d.hat_text ? <Chip className="ml-2" title="Text erkannt – durchsuchbar">Text</Chip> : null}
                    </td>
                    <td className="td"><span className="inline-flex items-center gap-2">{d.typ_name ?? "—"}{!d.typ_geprueft ? <Chip art="warn">Typ prüfen</Chip> : null}</span></td>
                    <td className="td num whitespace-nowrap">{datum(d.datum)}<FirmaMarke kurz={d.firma_kurz} className="ml-1.5" /></td>
                    <td className="td num text-right">{dateigroesse(d.groesse)}</td>
                    <td className="td">{d.herkunft === "altsystem" ? "Import" : d.herkunft === "system" ? "EPM" : d.hochgeladen_von_name ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {dokumente.data && !liste.length ? <Leer>{begriff.length >= 2 ? "Kein Dokument gefunden." : reiter ? `Noch keine ${reiter.mehrzahl}.` : "Noch keine Dokumente."}
            {/* nächster Schritt statt leerer Fläche (Bedienung für Pflegekräfte, 10.10.2026) */}
            {begriff.length >= 2 ? <><br />Anderes Suchwort versuchen oder „Ausgeblendete anzeigen“ anhaken.</>
              : erfassen ? <><br />{reiter ? `Datei mit „${reiter.knopf}“ auswählen oder oben in das Feld ziehen – sie bekommt den Typ „${typ?.wert}“.`
                : "Brief oder Befund mit „Neues Dokument“ auswählen oder die Datei oben in das Feld ziehen."}</> : null}</Leer> : null}
          <Fehleranzeige fehler={dokumente.error} />
        </Karte>
      </div>
      <Karte className="px-5 py-[1.125rem]">
        {aktiv ? <Details dok={aktiv} /> : <span className="text-sm gedaempft">Kein Dokument ausgewählt.</span>}
      </Karte>
    </div>
  );
}
