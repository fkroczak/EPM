/**
 * Dokumentvorlagen – Ansicht der Seite und Vorschau (aus Dokumentvorlagen.tsx, 04.12.2026, unverändert): Blöcke wie im
 * PDF, Kopf- und Fußband, Anschriftfeld, Text direkt auf der Seite, Live-Vorschau mit Testpatient, frühere Fassung,
 * E-Mail-Vorschau.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { abfrage, api, apiDatei } from "@/lib/api";
import type { Seite as Seitenliste } from "@/lib/api";
import { useBriefkopf } from "@/lib/daten";
import { datum } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { MEHRSPRACHIGE_FIRMA } from "@/lib/sprache";
import { Logo } from "@/components/layout/logo";
import { Auswahl, Fehleranzeige, Feld, Knopf, Laden, Ladekreis, Meldung, cx } from "@/components/ui/basis";
import { Dialog } from "@/components/ui/dialog";
import { PdfLeser } from "@/components/PdfAnsicht";
import { MM, RAND_LINKS, bandPfad, schwung } from "../vorlagenRaster";
import { MitFeldern, mitEmailArt, stil, useEinsetzen } from "./gemeinsam";
import type { Art, Aufbau, Ausrichtung, Block, Entwurf, Fokus, Testpatient } from "./gemeinsam";

export function BlockAnsicht({ b, tabellen }: { b: Block; tabellen: Aufbau["tabellen"] }) {
  const briefkopf = useBriefkopf();
  const a = briefkopf.data ? briefkopf.data.absender[briefkopf.data.aktiv] : null;
  const kopf = b.optionen?.ueberschrift && b.bezeichnung
    ? <div className="text-[1.05em] font-semibold pb-1 mb-1 border-b border-[#e6e5ee]">{b.bezeichnung}</div> : null;
  // Bereiche mit Überschrift erscheinen im PDF als Karte wie in der Oberfläche
  const karte = b.optionen?.ueberschrift && b.bezeichnung ? "border border-[#d9d8e3] rounded-md px-2 py-1.5" : "";
  switch (b.typ) {
    case "briefkopf":
      if (b.briefpapier) return (
        <div className="-mx-2 -mt-2 px-4 pt-3 pb-5 rounded-b-[50%_1.5rem] bg-[#BDC9C2] text-[#23272C] flex justify-between items-start">
          <Logo className="w-[9.375rem] h-[3.3125rem]" version={briefkopf.data?.logo.sha256} firma="rg" name="Regeneration Clinic" />
          <div className="flex flex-col items-end text-[0.9em]">
            <span className="font-semibold">Regeneration Clinic SIA</span><span>Briefpapier der Klinik (auf jeder Seite, mit Fußband)</span>
          </div>
        </div>
      );
      return (
        <div className={cx("flex justify-between items-end pb-2", b.mit_linie !== false && "border-b-2")} style={{ borderColor: /^#[0-9a-f]{6}$/i.test(b.linienfarbe ?? "") ? b.linienfarbe : "#251F53" }}>
          <Logo className="w-[9.375rem] h-[3.3125rem]" version={briefkopf.data?.logo.sha256} firma={briefkopf.data?.firma?.kuerzel} name={briefkopf.data?.firma?.name} />
          {b.absender !== false ? <div className="flex flex-col items-end text-right text-[0.9em] text-[#555]" data-testid="briefkopf-absender">
            {b.rechts?.trim() ? <span><MitFeldern text={b.rechts} /></span>
              : a ? <><span>{a.strasse} · {a.plz} {a.ort}</span><span>Tel. {a.telefon}</span><span>{a.email}</span></> : null}
          </div> : null}
        </div>
      );
    case "titel":
      return (
        <div className={cx("flex", b.neben_logo || b.optionen?.ausrichtung === "rechts" ? "flex-col items-end"
          : b.optionen?.ausrichtung === "mitte" ? "flex-col items-center" : "justify-between items-baseline", stil(b.optionen))}>
          <span className="text-[1.6em] font-semibold"><MitFeldern text={b.text} /></span>
          <span className="text-[1em] text-[#555]">{b.zusatz_label} <MitFeldern text={b.zusatz} /></span>
        </div>
      );
    case "text":
      return <div className={cx("text-[1em] leading-relaxed", karte, b.optionen?.linie_oben && "border-t border-[#c9c8d4] pt-1", stil(b.optionen))}>{kopf}<div className={b.optionen?.spalten === 3 ? "columns-3 gap-3" : b.optionen?.spalten === 2 ? "columns-2 gap-4" : undefined}><MitFeldern text={b.text} /></div></div>;
    case "kopfkarte":
      return (
        <div className={stil(b.optionen)}>{kopf}<div className="border border-[#d9d8e3] rounded-md px-2.5 py-2 text-[1em]">
          <div className="flex justify-between gap-3 items-start">
            <div><div className="text-[1.3em] font-semibold"><MitFeldern text={b.text} /></div>
              {b.untertitel ? <div className="text-[#3b3953]"><MitFeldern text={b.untertitel} /></div> : null}</div>
            {b.rechts ? <div className="text-right text-[0.8em] text-[#00325a]"><MitFeldern text={b.rechts} /></div> : null}
          </div>
          {b.felder?.length ? <div className="flex mt-1.5 pt-1 border-t border-[#ececf2]">
            {b.felder.map((e, i) => <div key={i} className={cx("flex flex-col px-2 min-w-0", i ? "border-l border-[#e1e0ea]" : "pl-0")}>
              <span className="text-[0.8em] text-[#5d5b72]">{e.label}</span><span className="truncate"><MitFeldern text={e.wert} /></span></div>)}
          </div> : null}
        </div></div>
      );
    case "fusszeile":
      return <div className={cx("flex justify-between gap-3 text-[0.8em] leading-snug", !b.band && "text-[#00325a]")}><span><MitFeldern text={b.text} /></span><span><MitFeldern text={b.rechts} /></span></div>;
    case "zweispaltig":
      return (
        <div className={cx("flex justify-between gap-4 text-[1em]", stil(b.optionen))}>
          <div><MitFeldern text={b.links} /></div>
          <div className={cx("text-right text-[#00325a]", b.rechts_klein && "text-[0.85em]")}><MitFeldern text={b.rechts} /></div>
        </div>
      );
    case "datenfelder":
    case "unterschrift": {
      if (b.typ === "datenfelder" && b.darstellung === "befund") {
        return (
          <div className={cx(karte, stil(b.optionen))}>
            {kopf}
            <table className="w-full border-collapse text-[1em]">
              {b.spaltenkoepfe ? <thead><tr>{["Bestandteil", "Menge", "Einheit"].map((t, i) => <th key={t} className={cx("font-medium text-[0.8em] text-[#666] border-b border-[#ccc] py-[2px] px-1.5", i === 1 ? "text-right" : "text-left")}>{t}</th>)}</tr></thead> : null}
              <tbody>{(b.felder ?? []).map((e, i) => (
                <tr key={i}><td className="py-[2px] px-1.5 border-b border-[#eee] align-top">{e.label}</td>
                  <td colSpan={2} className="py-[2px] px-1.5 border-b border-[#eee] align-top text-right"><MitFeldern text={e.wert} /></td></tr>
              ))}</tbody>
            </table>
          </div>
        );
      }
      const n = b.typ === "unterschrift" ? Math.min(Math.max(b.felder?.length ?? 1, 1), 4) : b.spalten ?? 1;
      const felder = b.felder ?? [];
      const zeilen = Array.from({ length: Math.ceil(felder.length / n) }, (_, i) => felder.slice(i * n, i * n + n));
      return (
        <div className={cx(karte, stil(b.optionen))}>
          {kopf}
          <table className="w-full border-collapse text-[1em]"><tbody>
            {zeilen.map((z, i) => (
              <tr key={i}>{z.map((e, j) => <Fragment key={j}>
                <td className="py-[0.1875rem] pr-2 text-[#666] border-b border-[#eee] align-top" style={{ width: `${36 / n}%` }}>{e.label}</td>
                <td className="py-[0.1875rem] pr-2 border-b border-[#eee] align-top"><MitFeldern text={e.wert} /></td>
              </Fragment>)}</tr>
            ))}
          </tbody></table>
          {b.typ === "unterschrift" ? <div className="mt-6 w-[12.5rem] border-t border-[#1b1932] pt-0.5 text-[0.85em] text-[#5d5b72]">{b.linie || "Unterschrift"}</div> : null}
        </div>
      );
    }
    case "tabelle": {
      const t = tabellen.find((x) => x.quelle === b.quelle);
      return (
        <div className={cx(karte, stil(b.optionen))}>
          {kopf}
          <table className="w-full border-collapse text-[1em]">
            <thead><tr>{(t?.spalten ?? []).map((s, i) => <th key={i} className="text-left font-semibold text-[#666] border-b border-[#ccc] py-[0.1875rem] pr-2">{s}</th>)}</tr></thead>
            <tbody><tr><td colSpan={t?.spalten.length ?? 1} className="py-[0.1875rem] text-[#888] italic">{t?.name ?? "unbekannte Tabelle"}</td></tr></tbody>
          </table>
        </div>
      );
    }
    case "trennlinie":
      return <hr className="border-0 border-t border-[#ccc] m-0" />;
    case "leerraum":
      return <div style={{ height: (b.hoehe_mm ?? 6) * 2.1 }} className="bg-[repeating-linear-gradient(45deg,transparent,transparent_4px,#f2f1f6_4px,#f2f1f6_8px)]" />;
    case "email":
      return (
        <div className="border border-dashed border-[#9a98b3] rounded-md px-2 py-1.5 text-[0.95em] bg-[#f7f7fb]">
          <div className="text-[0.85em] text-[#5d5b72] mb-0.5">E-Mail (nicht auf der PDF) · Doppelklick zum Bearbeiten</div>
          <div className="font-semibold"><MitFeldern text={b.betreff} /></div>
          <div className="line-clamp-6"><MitFeldern text={b.text} /></div>
        </div>
      );
    case "anschriftfeld": // im Querformat ohne feste Stelle, die Anschrift steht im Textfluss
      return <div className="text-[1em]"><MitFeldern text={b.text} /></div>;
    case "seitenumbruch":
      return <div className="text-center text-[0.9em] text-[#888] border-t border-dashed border-[#bbb] pt-0.5">Seitenumbruch</div>;
    default:
      return null;
  }
}

/** Farbige Fläche des Kopf- oder Fußbands (gespiegelt unten), Maße in mm wie in der PDF */
export function BandFlaeche({ b, breite, hoehe, fuss }: { b: Block; breite: number; hoehe: number; fuss?: boolean }) {
  return (
    <svg viewBox={`0 0 ${breite} ${hoehe}`} preserveAspectRatio="none" style={{ width: breite * MM, height: hoehe * MM }} className="block">
      <path fill={b.bandfarbe ?? "#E8E6F2"} d={bandPfad(b.kopfband || "gerade", breite, hoehe, schwung(hoehe, fuss))}
        transform={fuss ? `translate(0 ${hoehe}) scale(1 -1)` : undefined} />
    </svg>
  );
}

/** Kopfband mit Logo und Absender, wie es auf jeder (oder der ersten) Seite steht */
export function KopfbandAnsicht({ b, breite }: { b: Block; breite: number }) {
  const briefkopf = useBriefkopf();
  const a = briefkopf.data ? briefkopf.data.absender[briefkopf.data.aktiv] : null;
  return (
    <div className="relative">
      <BandFlaeche b={b} breite={breite} hoehe={b.bandhoehe_mm ?? 38} />
      <div className={cx("absolute flex justify-between items-start gap-6", b.logo_rechts && "flex-row-reverse")}
        style={{ top: 7 * MM, left: RAND_LINKS * MM, right: RAND_LINKS * MM, color: b.textfarbe ?? "#1b1932" }}>
        <Logo className="w-[9.375rem] h-[3.3125rem]" version={briefkopf.data?.logo.sha256} firma={briefkopf.data?.firma?.kuerzel} name={briefkopf.data?.firma?.name} />
        {b.absender !== false && (a || b.rechts?.trim()) ? (
          <div className={cx("flex flex-col text-[0.75rem] leading-snug", b.logo_rechts ? "items-start" : "items-end text-right")}>
            {b.rechts?.trim() ? <span><MitFeldern text={b.rechts} /></span>
              : a ? <><span>{a.strasse} · {a.plz} {a.ort}</span><span>Tel. {a.telefon}</span><span>{a.email}</span></> : null}
          </div>
        ) : null}
      </div>
      {b.band_seiten === "erste" ? <span className="absolute right-2 bottom-1 text-[0.625rem] px-1 rounded bg-white/80 text-[#3b3953]">nur erste Seite</span> : null}
    </div>
  );
}

/** Anschriftfeld nach DIN 5008: Rücksendeangabe oben (5 mm), Anschrift ab der Anschriftzone (nach 17,7 mm) */
export function AnschriftfeldAnsicht({ b }: { b: Block }) {
  return (
    <div className="h-full overflow-hidden outline outline-1 outline-dashed outline-[#9a98b3] -outline-offset-1">
      <div className="text-[0.62rem] leading-tight text-[#3b3953] whitespace-nowrap overflow-hidden" style={{ height: 5 * MM, paddingTop: 1.5 * MM, paddingLeft: 2 }}>
        <span className="border-b border-[#3b3953]"><MitFeldern text={b.ruecksendung} /></span>
      </div>
      <div className="text-[0.95em] leading-tight" style={{ paddingTop: 12.7 * MM, paddingLeft: 2 }}><MitFeldern text={b.text} /></div>
    </div>
  );
}

/** Text direkt auf der Seite schreiben (Doppelklick); Angaben aus der Akte setzt der Feldeinfüger an der Schreibmarke ein */
export function TextAufDerSeite({ wert, onWert, fokus, onFertig, einzeilig, gross }: {
  wert: string; onWert: (w: string) => void; fokus: Fokus; onFertig: () => void; einzeilig?: boolean; gross?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const einsetzen = useEinsetzen(ref, wert, onWert, fokus);
  // ausdrücklich anmelden: ein schon fokussiertes Feld meldet beim zweiten focus() kein onFocus mehr
  useEffect(() => { const el = ref.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); einsetzen.onFocus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const el = ref.current; if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; } }, [wert]);
  return (
    <textarea ref={ref} aria-label="Text auf der Seite" value={wert} rows={1} onFocus={einsetzen.onFocus} onBlur={onFertig}
      onChange={(e) => onWert(einzeilig ? e.target.value.replace(/\n/g, " ") : e.target.value)}
      onKeyDown={(e) => { if (e.key === "Escape" || (einzeilig && e.key === "Enter")) { e.preventDefault(); onFertig(); } }}
      className={cx("block w-full resize-none overflow-hidden border-0 outline-none bg-[#f3f2fa] rounded-sm p-0 font-[inherit] text-inherit",
        gross ? "text-[1.6em] font-semibold" : "text-[1em] leading-relaxed")} />
  );
}

/** Betreff und Text der E-Mail mit einem Testpatienten, wie im Dialog „Schreiben und E-Mail“ */
export function EmailVorschau({ art, bloecke, ausrichtung }: { art: Art; bloecke: Block[]; ausrichtung: Ausrichtung }) {
  const patienten = useQuery({
    queryKey: ["patienten", "testpatienten"],
    queryFn: () => api<Seitenliste<Testpatient>>(`patienten/${abfrage({ test: "nur", seitengroesse: 50 })}`),
  });
  const [patient, setPatient] = useState("");
  useEffect(() => {
    if (!patient && patienten.data?.results[0]) setPatient(String(patienten.data.results[0].id));
  }, [patienten.data, patient]);
  const mail = useQuery({
    queryKey: ["vorlagen", art, "vorschau-mail", patient, JSON.stringify(bloecke)],
    queryFn: () => api<{ betreff: string; text: string }>(`vorlagen/${art}/vorschau/`, { body: { patient: Number(patient), bloecke, ausrichtung, ausgabe: "email" } }),
    enabled: !!patient, gcTime: 0, retry: false,
  });
  return (
    <div className="flex flex-col gap-2" data-testid="email-vorschau">
      <Feld label="Testpatient" className="max-w-[20rem]">{(p) => (
        <Auswahl {...p} value={patient} onChange={(e) => setPatient(e.target.value)}>
          {(patienten.data?.results ?? []).map((t) => <option key={t.id} value={t.id}>{t.nachname}, {t.vorname} · Nr. {t.nummer}</option>)}
        </Auswahl>
      )}</Feld>
      <Fehleranzeige fehler={mail.error} />
      {mail.data ? (
        <div className="border border-rand rounded-lg bg-white text-[#1a1a1a] px-5 py-4 text-[0.9375rem]">
          <div className="font-semibold mb-3">{mail.data.betreff}</div>
          <div className="whitespace-pre-wrap leading-relaxed">{mail.data.text}</div>
        </div>
      ) : mail.isFetching ? <Laden text="Vorschau wird erstellt …" /> : null}
    </div>
  );
}

/** Vorschau mit Testpatient als echte PDF (F180: neben dem Editor statt im Dialog). Folgt dem Stand im Editor – auch
 *  ungespeichert – kurz nach jeder Änderung; ``onGeprueft`` meldet, welcher Stand zu sehen war. */
export function LiveVorschau({ art, bloecke, ausrichtung, onGeprueft, hoehe = "h-[72vh]" }: {
  art: Art; bloecke: Block[]; ausrichtung?: Ausrichtung; onGeprueft?: (stand: string) => void; hoehe?: string;
}) {
  const patienten = useQuery({
    queryKey: ["patienten", "testpatienten"],
    queryFn: () => api<Seitenliste<Testpatient>>(`patienten/${abfrage({ test: "nur", seitengroesse: 50 })}`),
  });
  const [patient, setPatient] = useState("");
  // Sprache der Vorschau (RGC, 06.12.2026): feste Texte aus den Übersetzungen der Vorlage
  const { ich } = useAuth();
  const [sprache, setSprache] = useState("de");
  const stand = useMemo(() => JSON.stringify({ bloecke, ausrichtung }), [bloecke, ausrichtung]);
  const [schluessel, setSchluessel] = useState(stand);
  useEffect(() => {
    if (stand === schluessel) return;
    const t = window.setTimeout(() => setSchluessel(stand), 700);
    return () => window.clearTimeout(t);
  }, [stand, schluessel]);
  useEffect(() => {
    if (!patient && patienten.data?.results[0]) setPatient(String(patienten.data.results[0].id));
  }, [patienten.data, patient]);
  const pdf = useQuery({
    // die Sprache gehört nicht zum geprüften Stand (``onGeprueft``): sie ändert nur, wie die Vorschau gedruckt wird
    queryKey: ["vorlagen", art, "vorschau", patient, schluessel, sprache],
    queryFn: () => apiDatei(`vorlagen/${art}/vorschau/`, { method: "POST", body: { patient: Number(patient), sprache, ...JSON.parse(schluessel) } }),
    enabled: !!patient, gcTime: 0, retry: false, placeholderData: keepPreviousData,
  });
  const mitEmail = mitEmailArt(art) && bloecke.some((b) => b.typ === "email");
  const mail = useQuery({
    queryKey: ["vorlagen", art, "vorschau-mail", patient, schluessel],
    queryFn: () => api<{ betreff: string; text: string }>(`vorlagen/${art}/vorschau/`, { body: { patient: Number(patient),
      ...JSON.parse(schluessel), ausgabe: "email" } }),
    enabled: mitEmail && !!patient, gcTime: 0, retry: false, placeholderData: keepPreviousData,
  });
  const aktuell = !!pdf.data && !pdf.isPlaceholderData && !pdf.isFetching && schluessel === stand;
  useEffect(() => { if (aktuell) onGeprueft?.(schluessel); }, [aktuell, schluessel, onGeprueft]);
  return (
    <div className="flex flex-col gap-2.5 min-w-0" data-testid="vorlage-vorschau">
      <div className="flex items-end gap-3 flex-wrap">
        <Feld label="Testpatient" className="min-w-[16rem]">{(p) => (
          <Auswahl {...p} value={patient} onChange={(e) => setPatient(e.target.value)}>
            {(patienten.data?.results ?? []).map((t) => <option key={t.id} value={t.id}>{t.nachname}, {t.vorname} · Nr. {t.nummer}</option>)}
          </Auswahl>
        )}</Feld>
        {ich?.firma === MEHRSPRACHIGE_FIRMA ? (
          <Feld label="Sprache">{(p) => (
            <Auswahl {...p} value={sprache} onChange={(e) => setSprache(e.target.value)}>
              <option value="de">Deutsch</option>
              {(ich.uebersetzung?.vorlagen ?? ["en", "lv"]).includes("en") ? <option value="en">Englisch</option> : null}
              {(ich.uebersetzung?.vorlagen ?? ["en", "lv"]).includes("lv") ? <option value="lv">Lettisch</option> : null}
            </Auswahl>
          )}</Feld>
        ) : null}
        <span className="text-[0.75rem] gedaempft pb-2 flex items-center gap-1.5" data-testid="vorschau-stand">
          {pdf.isFetching || schluessel !== stand ? <><Ladekreis groesse={12} /> wird aktualisiert …</>
            : aktuell ? "Zeigt den aktuellen Stand – auch ungespeicherte Änderungen. Wasserzeichen „ENTWURF“." : null}
        </span>
      </div>
      {patienten.data && !patienten.data.results.length ? <Meldung art="warn">Es gibt keine Testpatienten. Eine Vorschau braucht eine
        Akte, die als Testpatient markiert ist – echte Akten erscheinen hier nie.</Meldung> : null}
      <Fehleranzeige fehler={pdf.error} />
      {pdf.data ? (
        <PdfLeser url={`vorschau-${art}-${patient}-${pdf.dataUpdatedAt}`} laden={() => Promise.resolve(pdf.data.daten)} className={hoehe} />
      ) : pdf.isFetching ? <Laden text="PDF wird erzeugt …" /> : null}
      {mail.data ? (
        <div className="border border-rand rounded-lg px-3 py-2 text-[0.8438rem] bg-flaeche" data-testid="vorschau-email">
          <div className="lbl mb-1">E-Mail (wird beim Versand vorgeschlagen)</div>
          <div className="font-semibold mb-1">{mail.data.betreff}</div>
          <div className="whitespace-pre-wrap">{mail.data.text}</div>
        </div>
      ) : null}
    </div>
  );
}

/** Frühere Fassung ansehen (F180): PDF mit Testpatient, auf Wunsch wiederherstellen */
export function FassungDialog({ art, version, onZu, onWiederherstellen }: {
  art: Art; version: number | null; onZu: () => void; onWiederherstellen?: (v: number) => void;
}) {
  const v = useQuery({
    queryKey: ["vorlagen", art, "versionen", version],
    queryFn: () => api<Entwurf>(`vorlagen/${art}/versionen/${version}/`),
    enabled: version !== null,
  });
  return (
    <Dialog offen={version !== null} onOffen={(o) => { if (!o) onZu(); }} titel={`Fassung ${version ?? ""} ansehen`} breite={1000}
      beschreibung={v.data ? `${v.data.status === "aktiv" ? "In Gebrauch" : "Freigegeben"} am ${datum(v.data.veroeffentlicht_am)}${v.data.veroeffentlicht_von ? ` von ${v.data.veroeffentlicht_von}` : ""}${v.data.notiz ? ` · ${v.data.notiz}` : ""}.` : undefined}
      fuss={<><Knopf onClick={onZu}>Schließen</Knopf>
        {onWiederherstellen && version !== null ? <Knopf variante="pri" onClick={() => onWiederherstellen(version)}>Diese Fassung wiederherstellen</Knopf> : null}</>}>
      <Fehleranzeige fehler={v.error} />
      {v.data ? <LiveVorschau art={art} bloecke={v.data.bloecke} ausrichtung={v.data.ausrichtung} hoehe="h-[60vh]" /> : <Laden />}
    </Dialog>
  );
}
