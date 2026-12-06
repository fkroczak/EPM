/**
 * Dokumentvorlagen – Editor einer Vorlage (aus Dokumentvorlagen.tsx, 04.12.2026, unverändert): Aufbau links, Seite in
 * der Mitte, Eigenschaften rechts; „1 Bearbeiten → 2 Vorschau prüfen → 3 Freigeben“; eigene Vorlagen anlegen.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiFehler, api } from "@/lib/api";
import { datum } from "@/lib/format";
import { Chip, Eingabe, Fehleranzeige, Feld, Karte, Knopf, Laden, Meldung, Segmente, cx } from "@/components/ui/basis";
import { Dialog } from "@/components/ui/dialog";
import { Begriff } from "@/components/ui/Begriff";
import { Erklaerung } from "@/components/ui/erklaerung";
import { useHinweis } from "@/components/ui/hinweise";
import { Icon } from "@/components/ui/icon";
import { useSortierbar } from "@/components/ui/sortierbar";
import { BAND_ABSTAND, DIN, DIN_BREITE, DIN_HOEHE, DIN_INFO_BREITE, DIN_INFO_LINKS, DIN_LINKS, MM, RAND_LINKS, RAND_OBEN, SPALTE,
  SPALTEN, freierPlatz, imRaster, insRaster, ordne, rasterBreite, rasterLinks, setze, vonBis, ziehRand, zeilen } from "../vorlagenRaster";
import type { Ziel } from "../vorlagenRaster";
import { BAUSTEINE, FeldNamen, FirmaChip, HINWEIS, MitFeldern, SCHRIFT_PX, TYPNAME, kopierbar, mitEmailArt, neuerBlock,
  neuesAnschriftfeld, vorlageStatus } from "./gemeinsam";
import type { Ansicht, Art, Aufbau, Ausrichtung, Block, Entwurf, Optionen, Uebersicht } from "./gemeinsam";
import { AnschriftfeldAnsicht, BandFlaeche, BlockAnsicht, FassungDialog, KopfbandAnsicht, LiveVorschau, TextAufDerSeite } from "./Vorschau";
import { Feldeinfueger } from "./Wahlen";
import { BlockEigenschaften, EmailFenster } from "./BlockEigenschaften";
import { VorlagenUebersetzungen } from "./Uebersetzungen";

export function EditorFuerArt({ art, onArt, aktionenZiel, onGeaendert }: {
  art: Art; onArt: (a: Art | null) => void; aktionenZiel: HTMLElement | null; onGeaendert: (geaendert: boolean) => void;
}) {
  const qc = useQueryClient();
  const melden = useHinweis();
  const aufbau = useQuery({ queryKey: ["vorlagen", art], queryFn: () => api<Aufbau>(`vorlagen/${art}/`) });
  const entwurf = useQuery({ queryKey: ["vorlagen", art, "entwurf"], queryFn: () => api<Entwurf>(`vorlagen/${art}/entwurf/`) });
  const [bloecke, setBloecke] = useState<Block[] | null>(null);
  const [geladen, setGeladen] = useState("");
  const [auswahl, setAuswahl] = useState<string | null>(null);
  const [ansicht, setAnsicht] = useState<Ansicht>("seite");
  // Stand, der zuletzt in der Vorschau mit Testpatient zu sehen war (Schritt 2 „geprüft“)
  const [geprueft, setGeprueft] = useState("");
  const [freigabeFrage, setFreigabeFrage] = useState(false);
  const [verwerfen, setVerwerfen] = useState(false);
  const [modusFrage, setModusFrage] = useState(false);
  const [fassung, setFassung] = useState<number | null>(null);
  const [wiederherstellen, setWiederherstellen] = useState<number | null>(null);
  // eigene Schreiben (F176) und Kopie als eigene Vorlage (F180)
  const [eigenAendern, setEigenAendern] = useState(false);
  const [kopieren, setKopieren] = useState(false);
  // Seitenformat des Entwurfs (13.10.2026) – wird mit den Blöcken gespeichert
  const [ausrichtung, setAusrichtung] = useState<Ausrichtung | null>(null);
  // eigene Vorlage der aktiven Firma anlegen bzw. ablegen (11.10.2026)
  const [firmaFrage, setFirmaFrage] = useState<"anlegen" | "entfernen" | null>(null);
  const firmaM = useMutation({
    mutationFn: (eigene: boolean) => api<Uebersicht>(`vorlagen/${art}/firma/`, { body: { eigene } }),
    onSuccess: (u) => {
      setFirmaFrage(null);
      setBloecke(null);
      setAusrichtung(null);
      void qc.invalidateQueries({ queryKey: ["vorlagen"] });
      melden(u.firma?.eigene ? `Eigene Vorlage für ${u.firma.name} angelegt – Änderungen hier gelten nur dort.`
        : `Eigene Vorlage abgelegt. ${u.firma?.name ?? "Die Firma"} nutzt wieder die gemeinsame Vorlage (Fassung ${u.aktiv.version}).`);
    },
  });
  // Entwurfsmodus der Vordrucke manuell aus- bzw. wieder einschalten (Festlegung 03.10.2026, U17)
  const modus = useMutation({
    mutationFn: (aus: boolean) => api<Uebersicht>(`vorlagen/${art}/entwurfsmodus/`, { body: { aus } }),
    onSuccess: (u) => {
      void qc.invalidateQueries({ queryKey: ["vorlagen", art], exact: true });
      void qc.invalidateQueries({ queryKey: ["vorlagen"] });
      setModusFrage(false);
      melden(u.entwurfsmodus?.aus ? "Entwurfsmodus ausgeschaltet: Die PDFs tragen kein Wasserzeichen „ENTWURF“ mehr." : "Entwurfsmodus wieder eingeschaltet.");
    },
  });
  const fokus = useRef<{ setze: (feld: string) => void } | null>(null);
  const waehleBlock = (id: string | null) => {
    // das Einfügen gilt dem ersten Textfeld des neuen Blocks, bis in ein anderes geklickt wird (FeldText meldet sich an)
    if (id !== auswahl) fokus.current = null;
    setAuswahl(id);
  };

  useEffect(() => {
    if (entwurf.data && bloecke === null) {
      // ältere Vorlagen (Drittel/Hälfte nebeneinander) erscheinen gleich im 6-Spalten-Raster
      const b = insRaster(entwurf.data.bloecke);
      setBloecke(structuredClone(b));
      setAusrichtung(entwurf.data.ausrichtung ?? "hoch");
      setGeladen(JSON.stringify({ bloecke: b, ausrichtung: entwurf.data.ausrichtung ?? "hoch" }));
      setAuswahl(entwurf.data.bloecke[0]?.id ?? null);
    }
  }, [entwurf.data, bloecke]);

  const neuLaden = (geladenBloecke: Block[], a?: Ausrichtung) => {
    const b = insRaster(geladenBloecke);
    setBloecke(structuredClone(b));
    const neu = a ?? ausrichtung ?? "hoch";
    setAusrichtung(neu);
    setGeladen(JSON.stringify({ bloecke: b, ausrichtung: neu }));
  };
  const geaendert = bloecke !== null && JSON.stringify({ bloecke, ausrichtung: ausrichtung ?? "hoch" }) !== geladen;
  useEffect(() => { onGeaendert(geaendert); }, [geaendert, onGeaendert]);
  useEffect(() => () => onGeaendert(false), [onGeaendert]);
  const felderNach = useMemo(() => new Map((aufbau.data?.felder ?? []).map((f) => [f.name, f])), [aufbau.data]);

  const speichern = useMutation({
    mutationFn: () => api<Entwurf>(`vorlagen/${art}/entwurf/`, { method: "PUT", body: { bloecke, ausrichtung } }),
    onSuccess: (e) => {
      neuLaden(e.bloecke, e.ausrichtung);
      qc.setQueryData(["vorlagen", art, "entwurf"], e);
      void qc.invalidateQueries({ queryKey: ["vorlagen", art], exact: true });
      void qc.invalidateQueries({ queryKey: ["vorlagen", "liste"] });
      melden(`Gespeichert. In der Praxis gilt weiter Fassung ${aufbau.data?.aktiv.version} – zum Übernehmen „Freigeben“.`);
    },
  });
  const freigeben = useMutation({
    mutationFn: async () => {
      if (geaendert || !entwurf.data?.ist_entwurf) await api(`vorlagen/${art}/entwurf/`, { method: "PUT", body: { bloecke, ausrichtung } });
      return api<Uebersicht>(`vorlagen/${art}/veroeffentlichen/`, { method: "POST" });
    },
    onSuccess: (u) => {
      setFreigabeFrage(false);
      setBloecke(null);
      setAnsicht("seite");
      void qc.invalidateQueries({ queryKey: ["vorlagen"] });
      melden(`Fassung ${u.aktiv.version} freigegeben. Sie gilt ab sofort für neue PDFs und E-Mails.`);
    },
  });
  const verwerfenM = useMutation({
    mutationFn: () => api(`vorlagen/${art}/entwurf/`, { method: "DELETE" }),
    onSuccess: () => {
      setVerwerfen(false);
      setBloecke(null);
      void qc.invalidateQueries({ queryKey: ["vorlagen"] });
      melden(`Änderungen verworfen. Fassung ${aufbau.data?.aktiv.version} bleibt in Gebrauch.`);
    },
  });
  const wiederherstellenM = useMutation({
    mutationFn: (v: number) => api<Entwurf>(`vorlagen/${art}/versionen/${v}/wiederherstellen/`, { method: "POST" }),
    onSuccess: (e, v) => {
      setWiederherstellen(null);
      setFassung(null);
      neuLaden(e.bloecke, e.ausrichtung);
      setAuswahl(e.bloecke[0]?.id ?? null);
      qc.setQueryData(["vorlagen", art, "entwurf"], e);
      void qc.invalidateQueries({ queryKey: ["vorlagen", art], exact: true });
      void qc.invalidateQueries({ queryKey: ["vorlagen", "liste"] });
      melden(`Fassung ${v} wiederhergestellt und gespeichert. Bitte in der Vorschau prüfen und freigeben.`);
    },
  });
  const startvorlage = useMutation({
    mutationFn: () => api<{ bloecke: Block[] }>(`vorlagen/${art}/startvorlage/`),
    onSuccess: (v) => { setBloecke(structuredClone(insRaster(v.bloecke))); setAuswahl(v.bloecke[0]?.id ?? null); melden("Mitgelieferte Startvorlage als Grundlage geladen – noch nicht gespeichert."); },
  });

  const sort = useSortierbar(bloecke ?? [], (neu) => setBloecke(ordne(neu)));
  // Gestaltung am Raster (14.10.2026): Text direkt auf der Seite, Ziehen mit Anzeige des Ziels, Raster einblenden
  const [bearbeitet, setBearbeitet] = useState<string | null>(null);
  const [zieht, setZieht] = useState<string | null>(null);
  const [anzeige, setAnzeige] = useState<{ ziel: Ziel; top: number; left: number; width: number; height: number } | null>(null);
  const [rasterZeigen, setRasterZeigen] = useState(true);
  // E-Mail der Schreiben im eigenen Fenster bearbeiten (14.10.2026)
  const [emailFenster, setEmailFenster] = useState(false);
  const inhaltRef = useRef<HTMLDivElement>(null);
  const gezogen = useRef(false);
  if (aufbau.error || entwurf.error) {
    return (
      <div className="flex flex-col gap-3 items-start">
        <Fehleranzeige fehler={aufbau.error ?? entwurf.error} />
        <Knopf icon="zurueck" onClick={() => onArt(null)}>Alle Vorlagen</Knopf>
      </div>
    );
  }
  if (!aufbau.data || !entwurf.data || !bloecke) return <Laden />;
  const a = aufbau.data;
  const gewaehlt = bloecke.find((b) => b.id === auswahl) ?? null;
  const index = gewaehlt ? bloecke.indexOf(gewaehlt) : -1;
  const aendereBlock = (id: string, neu: Partial<Block>) => setBloecke((alt) => ordne((alt ?? []).map((b) => (b.id === id ? { ...b, ...neu } : b))));
  const aendere = (neu: Partial<Block>) => { if (auswahl) aendereBlock(auswahl, neu); };
  const aendereOptionen = (neu: Partial<Optionen>) => aendere({ optionen: { ...gewaehlt?.optionen, ...neu } });
  const verschiebe = (i: number, nach: number) => {
    if (nach < 0 || nach >= bloecke.length) return;
    const neu = [...bloecke];
    const [x] = neu.splice(i, 1);
    neu.splice(nach, 0, x);
    setBloecke(neu);
  };
  const entferne = (id: string) => { const neu = ordne(bloecke.filter((b) => b.id !== id)); setBloecke(neu); waehleBlock(neu[0]?.id ?? null); };
  const reihen = zeilen(bloecke);
  const hinzufuegen = (typ: string) => {
    if (gezogen.current) return; // gerade auf die Seite gezogen
    const b = neuerBlock(typ, bloecke, a.tabellen);
    // hinter die Zeile des markierten Abschnitts, damit ein Nebeneinander nicht auseinanderfällt
    const ende = index >= 0 ? Math.max(...(reihen.find((z) => z.includes(index)) ?? [index])) + 1 : bloecke.length;
    const nach = typ === "briefkopf" ? 0 : typ === "fusszeile" || typ === "email" ? bloecke.length : ende;
    const neu = [...bloecke];
    neu.splice(nach, 0, b);
    setBloecke(ordne(neu));
    waehleBlock(b.id);
  };
  // Anschriftfeld nach DIN 5008 ein- und ausschalten: steht hinter dem Briefkopf, bringt eigene Falzmarken mit
  const dinBlock = bloecke.find((b) => b.typ === "anschriftfeld");
  const schalteDin = (an: boolean) => {
    if (!an) { if (dinBlock) entferne(dinBlock.id); return; }
    const feld = neuesAnschriftfeld(bloecke, a.felder);
    const kopf = bloecke.findIndex((b) => b.typ === "briefkopf");
    const neu = bloecke.map((b) => (b.typ === "briefkopf" && b.falzmarken ? { ...b, falzmarken: false } : b));
    neu.splice(kopf + 1, 0, feld);
    setBloecke(ordne(neu));
    waehleBlock(feld.id);
    // Abschnitte, die schon eine Anschrift enthalten (z. B. „Empfänger und Datum“), stünden sonst doppelt
    const doppelt = bloecke.filter((b) => b.typ !== "briefkopf" && /\{\{\s*(Patient\.Straße|Absender\.Straße)\s*\}\}/.test(
      [b.text, b.links, b.rechts].join(" "))).map((b) => `„${b.bezeichnung || TYPNAME[b.typ]}“`);
    melden(doppelt.length ? `Anschriftfeld eingefügt. ${doppelt.join(", ")} ${doppelt.length > 1 ? "enthalten" : "enthält"} ebenfalls eine Anschrift – bei Bedarf entfernen.`
      : "Anschriftfeld nach DIN 5008 eingefügt.");
  };

  /** Ziel unter dem Mauszeiger: neue Zeile zwischen zwei Zeilen oder ein freier Platz in einer Zeile */
  const zielAn = (x: number, y: number, ziehtId: string | null, raster: boolean, breite: number) => {
    const inhalt = inhaltRef.current;
    if (!inhalt) return null;
    const r0 = inhalt.getBoundingClientRect();
    if (x < r0.left - 60 || x > r0.right + 60 || y < r0.top - 120 || y > r0.bottom + 160) return null;
    const zeilenEl = [...inhalt.querySelectorAll<HTMLElement>("[data-zeile]")];
    const linie = (top: number, vorId: string | null) => ({ ziel: { art: "zeile", vorId } as Ziel, top: top - r0.top - 2, left: 0, width: r0.width, height: 4 });
    if (!zeilenEl.length) return linie(r0.top, null);
    const prozent = ((x - r0.left) / r0.width) * 100;
    const spalte = Math.min(SPALTEN, Math.max(1, Math.floor(prozent / (SPALTE + 2.8)) + 1));
    for (let n = 0; n < zeilenEl.length; n += 1) {
      const el = zeilenEl[n];
      const r = el.getBoundingClientRect();
      const ids = (el.dataset.zeile ?? "").split(" ");
      const naechste = zeilenEl[n + 1]?.dataset.zeile?.split(" ")[0] ?? null;
      if (y < r.top) return linie(r.top - 5, ids[0]);
      if (y > r.bottom) continue;
      const rel = (y - r.top) / Math.max(r.height, 1);
      const mitglieder = ids.map((id) => bloecke.find((b) => b.id === id)).filter((b): b is Block => !!b);
      const fuegbar = raster && mitglieder.every(imRaster) && mitglieder.some((b) => b.id !== ziehtId);
      if (fuegbar && rel > 0.2 && rel < 0.8) {
        const platz = freierPlatz(mitglieder.filter((b) => b.id !== ziehtId).map(vonBis), spalte, breite);
        if (platz) return { ziel: { art: "neben", zeileIds: ids, von: platz[0], bis: platz[1] } as Ziel, top: r.top - r0.top,
          height: Math.max(r.height, 24), left: (rasterLinks(platz[0]) / 100) * r0.width, width: (rasterBreite(platz[0], platz[1]) / 100) * r0.width };
      }
      return rel < 0.5 ? linie(r.top - 5, ids[0]) : linie(r.bottom + 5, naechste);
    }
    return linie(zeilenEl[zeilenEl.length - 1].getBoundingClientRect().bottom + 5, null);
  };
  /** Block (oder neuen Baustein) mit Maus, Stift oder Finger auf die Seite ziehen; ein Klick ohne Bewegung wählt nur */
  const ziehStart = (e: ReactPointerEvent, quelle: { id: string } | { typ: string }) => {
    if (e.button !== 0) return;
    const block = "id" in quelle ? bloecke.find((b) => b.id === quelle.id) ?? null : null;
    const typ = block?.typ ?? ("typ" in quelle ? quelle.typ : "");
    if (block && bearbeitet === block.id) return;
    const breite = block && imRaster(block) && block.optionen?.raster_von ? vonBis(block)[1] - vonBis(block)[0] + 1 : SPALTEN;
    const start = { x: e.clientX, y: e.clientY };
    let aktiv = false;
    let letztes: Ziel | null = null;
    const bewegen = (ev: PointerEvent) => {
      if (!aktiv && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return;
      if (!aktiv) { aktiv = true; setZieht(block?.id ?? `neu:${typ}`); }
      ev.preventDefault();
      const t = zielAn(ev.clientX, ev.clientY, block?.id ?? null, imRaster({ id: "", typ }), breite);
      letztes = t?.ziel ?? null;
      setAnzeige(t);
    };
    const ende = (abbrechen: boolean) => {
      window.removeEventListener("pointermove", bewegen);
      window.removeEventListener("pointerup", hoch);
      window.removeEventListener("pointercancel", abbruch);
      setAnzeige(null);
      setZieht(null);
      if (!aktiv) return;
      gezogen.current = true;
      window.setTimeout(() => { gezogen.current = false; }, 0);
      if (abbrechen || !letztes) return;
      if (block) {
        if (letztes.art === "zeile" && letztes.vorId === block.id) return;
        setBloecke(setze(bloecke, block.id, null, letztes));
        waehleBlock(block.id);
      } else {
        const neu = neuerBlock(typ, bloecke, a.tabellen);
        setBloecke(setze(bloecke, null, neu, letztes));
        waehleBlock(neu.id);
      }
    };
    const hoch = () => ende(false);
    const abbruch = () => ende(true);
    window.addEventListener("pointermove", bewegen);
    window.addEventListener("pointerup", hoch);
    window.addEventListener("pointercancel", abbruch);
  };
  /** Breite am linken oder rechten Rand ziehen; rastet an den 6 Spalten ein */
  const randStart = (e: ReactPointerEvent, id: string, seite: "links" | "rechts") => {
    e.stopPropagation();
    e.preventDefault();
    setZieht("rand");
    const bewegen = (ev: PointerEvent) => {
      const r = inhaltRef.current?.getBoundingClientRect();
      if (r) setBloecke((alt) => (alt ? ziehRand(alt, id, seite, ((ev.clientX - r.left) / r.width) * 100) : alt));
    };
    const hoch = () => {
      window.removeEventListener("pointermove", bewegen);
      window.removeEventListener("pointerup", hoch);
      window.removeEventListener("pointercancel", hoch);
      setZieht(null);
      setBloecke((alt) => (alt ? ordne(alt) : alt));
    };
    window.addEventListener("pointermove", bewegen);
    window.addEventListener("pointerup", hoch);
    window.addEventListener("pointercancel", hoch);
  };
  const einfuegen = (name: string) => {
    if (fokus.current) fokus.current.setze(name);
    else melden(gewaehlt ? "Dieser Abschnitt hat kein Textfeld. Bitte einen Abschnitt mit Text markieren (z. B. „Text“)." : "Bitte zuerst einen Abschnitt markieren.");
  };
  const quer = ausrichtung === "quer";
  const kopfBlock = bloecke.find((b) => b.typ === "briefkopf");
  const band = kopfBlock && !kopfBlock.briefpapier && kopfBlock.kopfband ? kopfBlock : null;
  const din = !quer ? dinBlock : undefined;
  const seiteMm = quer ? { b: 297, h: 210 } : { b: 210, h: 297 };
  const oben = band ? (band.bandhoehe_mm ?? 38) + BAND_ABSTAND : RAND_OBEN;
  const fussBlock = bloecke.find((b) => b.typ === "fusszeile");
  const unten = Math.max(18, 10 + 3.6 * ((fussBlock?.text ?? "").split("\n").length));
  // Fußband: eigenes der Fußzeile, sonst (ältere Angabe) das des Kopfbands
  const fussband: Block | null = fussBlock?.band ? { ...fussBlock, kopfband: fussBlock.band } : band?.fussband ? band : null;
  // Kopfband, Anschriftfeld und Fußzeile stehen an festen Stellen der Seite, nicht im Textfluss
  const fest = (b: Block) => (b === band) || (b === din) || (b === fussBlock);
  const schreibbar = (b: Block) => b.typ === "text" || b.typ === "titel";
  const rahmen = (b: Block, i: number) => (
    <div key={b.id} role="button" tabIndex={0} aria-label={`Block ${b.bezeichnung || TYPNAME[b.typ]}`} data-block={b.id}
      onClick={() => waehleBlock(b.id)} onKeyDown={(e) => { if (e.key === "Enter" && bearbeitet !== b.id) waehleBlock(b.id); }}
      onDoubleClick={() => { if (schreibbar(b)) { waehleBlock(b.id); setBearbeitet(b.id); } else if (b.typ === "email") { waehleBlock(b.id); setEmailFenster(true); } }}
      onPointerDown={(e) => { if (e.pointerType === "mouse" && !fest(b)) ziehStart(e, { id: b.id }); }}
      title={schreibbar(b) ? "Ziehen zum Verschieben · Doppelklick zum Schreiben" : b.typ === "email" ? "Doppelklick: E-Mail bearbeiten" : "Ziehen zum Verschieben"}
      className={cx("relative px-2 py-1.5 rounded", bearbeitet === b.id ? "cursor-text" : "cursor-grab", zieht === b.id && "opacity-40",
        b.id === auswahl ? "outline outline-2 outline-[#251F53]" : "hover:outline hover:outline-1 hover:outline-[#c9c8d4]")}>
      {b.id === auswahl ? <>
        {/* Griff: Ziehen mit Finger oder Stift (die Maus zieht am ganzen Block) */}
        <span className="absolute -top-2.5 left-1.5 text-[0.625rem] bg-[#251F53] text-white px-1.5 rounded-sm cursor-grab touch-none select-none"
          onPointerDown={(e) => { if (e.pointerType !== "mouse") { e.stopPropagation(); ziehStart(e, { id: b.id }); } }}>⠿ {b.bezeichnung || TYPNAME[b.typ]}</span>
        {imRaster(b) && bearbeitet !== b.id ? (["links", "rechts"] as const).map((seite) => (
          <span key={seite} aria-hidden onPointerDown={(e) => randStart(e, b.id, seite)} title="Ziehen: Breite im Raster ändern"
            className={cx("absolute top-1/2 -translate-y-1/2 w-2.5 h-7 rounded-sm bg-[#251F53] cursor-ew-resize touch-none border-2 border-white",
              seite === "links" ? "-left-1.5" : "-right-1.5")} data-testid={`rand-${seite}`} />
        )) : null}
        <span className="absolute -top-3 right-1 flex gap-0.5">
          <button type="button" aria-label="nach oben" title="nach oben" disabled={i === 0} onClick={(e) => { e.stopPropagation(); verschiebe(i, i - 1); }} className="w-5 h-5 border border-[#251F53] bg-white text-[#251F53] rounded text-[0.6875rem] p-0 cursor-pointer">↑</button>
          <button type="button" aria-label="nach unten" title="nach unten" disabled={i === bloecke.length - 1} onClick={(e) => { e.stopPropagation(); verschiebe(i, i + 1); }} className="w-5 h-5 border border-[#251F53] bg-white text-[#251F53] rounded text-[0.6875rem] p-0 cursor-pointer">↓</button>
          <button type="button" aria-label="entfernen" title="Abschnitt entfernen" onClick={(e) => { e.stopPropagation(); entferne(b.id); }} className="w-5 h-5 border border-[#251F53] bg-white text-[#251F53] rounded text-[0.6875rem] p-0 cursor-pointer">×</button>
        </span>
      </> : null}
      <div style={{ fontSize: SCHRIFT_PX[b.optionen?.schrift ?? "normal"] }}>
        {bearbeitet === b.id && schreibbar(b)
          ? <TextAufDerSeite wert={b.text ?? ""} onWert={(w) => aendereBlock(b.id, { text: w })} fokus={fokus} einzeilig={b.typ === "titel"}
            onFertig={() => setBearbeitet(null)} gross={b.typ === "titel"} />
          : <BlockAnsicht b={b} tabellen={a.tabellen} />}
      </div>
    </div>
  );
  /** Eine Zeile der Seite: Blöcke an ihren Spalten wie im PDF (Breite und Abstand in % wie gestaltung.raster_zeile) */
  const zeile = (z: number[]) => {
    const ids = z.map((i) => bloecke[i].id).join(" ");
    const imGitter = z.some((i) => imRaster(bloecke[i]) && (bloecke[i].optionen?.raster_von || bloecke[i].optionen?.raster_bis || bloecke[i].optionen?.neben_vorherigem));
    if (!imGitter && z.length === 1) return <div key={ids} data-zeile={ids}>{rahmen(bloecke[z[0]], z[0])}</div>;
    let rechts = 0;
    return (
      <div key={ids} data-zeile={ids} className="flex items-start" data-testid={z.length > 1 ? "nebeneinander" : undefined}>
        {z.map((i) => {
          const [von, bis] = vonBis(bloecke[i]);
          const links = rasterLinks(von);
          const stil = { marginLeft: `${links - rechts}%`, width: `${rasterBreite(von, bis)}%`, flex: "none" };
          rechts = links + rasterBreite(von, bis);
          return <div key={bloecke[i].id} style={stil}>{rahmen(bloecke[i], i)}</div>;
        })}
      </div>
    );
  };
  const sichtbar = reihen.filter((z) => !(z.length === 1 && fest(bloecke[z[0]])));
  const dinStelle = din ? bloecke.indexOf(din) : -1;
  const festerRahmen = (b: Block, inhalt: ReactNode, stil: CSSProperties, testid: string) => (
    <div role="button" tabIndex={0} aria-label={`Block ${b.bezeichnung || TYPNAME[b.typ]}`} data-testid={testid} style={stil}
      onClick={() => waehleBlock(b.id)} onKeyDown={(e) => { if (e.key === "Enter") waehleBlock(b.id); }}
      className={cx("absolute cursor-pointer", b.id === auswahl ? "outline outline-2 outline-[#251F53] z-10" : "hover:outline hover:outline-1 hover:outline-[#c9c8d4]")}>
      {inhalt}
    </div>
  );
  const einmal = (typ: string) => ["briefkopf", "fusszeile", "email", "anschriftfeld"].includes(typ) && bloecke.some((b) => b.typ === typ);
  const serverFehler = [speichern.error, freigeben.error, wiederherstellenM.error].find((e) => e instanceof ApiFehler) as ApiFehler | undefined;
  const fehlerListe = serverFehler ? (Array.isArray((serverFehler.daten as { bloecke?: string[] })?.bloecke)
    ? (serverFehler.daten as { bloecke: string[] }).bloecke : [serverFehler.message]) : [];
  const freigebbar = geaendert || entwurf.data.ist_entwurf;
  const stand = JSON.stringify({ bloecke, ausrichtung });
  const naechste = a.naechste_fassung ?? Math.max(0, ...a.versionen.map((v) => v.version ?? 0)) + 1;
  const verInfo = geaendert ? "Ungespeicherte Änderungen"
    : entwurf.data.ist_entwurf ? "Gespeichert, noch nicht freigegeben"
    : `Fassung ${a.aktiv.version} ist in Gebrauch`;
  const schritt = ansicht === "vorschau" ? 2 : 1;
  const schrittKnopf = (nr: number, titel: string, unter: string, onClick: () => void, opt: { aktiv?: boolean; fertig?: boolean; aus?: boolean; titelHinweis?: string } = {}) => (
    <li className="flex-1 min-w-[12rem]">
      <button type="button" onClick={onClick} disabled={opt.aus} aria-current={opt.aktiv ? "step" : undefined} title={opt.titelHinweis}
        className={cx("w-full h-full flex items-center gap-2.5 px-3 py-2 rounded-lg border text-left cursor-pointer font-[inherit] disabled:cursor-not-allowed disabled:opacity-60",
          opt.aktiv ? "border-akzent bg-akzent-weich text-akzent-text" : "border-rand bg-flaeche text-tinte hover:border-akzent")}>
        <span className={cx("w-6 h-6 rounded-full inline-flex items-center justify-center text-[0.8125rem] font-semibold shrink-0",
          opt.fertig ? "bg-ok text-white" : opt.aktiv ? "bg-akzent text-auf-akzent" : "bg-fein text-text2")}>{opt.fertig ? <Icon name="haken" /> : nr}</span>
        <span className="flex flex-col min-w-0">
          <span className="font-medium text-[0.875rem]">{titel}</span>
          <span className="text-[0.75rem] gedaempft leading-snug">{unter}</span>
        </span>
      </button>
    </li>
  );

  return (
    <FeldNamen.Provider value={felderNach}>
    <div className="stapel flex flex-col gap-5" data-testid="dokumentvorlagen">
      {aktionenZiel ? createPortal(<>
        {(() => {
          const standText = <span className={cx("text-[0.8125rem]", geaendert ? "text-warn font-medium" : "gedaempft")} data-testid="vorlage-stand">{verInfo}</span>;
          return geaendert ? standText : <Begriff name={entwurf.data.ist_entwurf ? "entwurf" : "fassung"}>{standText}</Begriff>;
        })()}
        <Knopf laedt={speichern.isPending} disabled={!geaendert} onClick={() => speichern.mutate()}
          title="Speichert die Änderungen, ohne sie freizugeben – in der Praxis gilt weiter die bisherige Fassung.">Speichern</Knopf>
        <Knopf variante="pri" icon="haken" onClick={() => setFreigabeFrage(true)} disabled={!freigebbar}
          title={freigebbar ? "Änderungen für die Praxis übernehmen" : "Keine Änderungen zum Freigeben"}>Freigeben</Knopf>
      </>, aktionenZiel) : null}

      <div className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex flex-col gap-1 min-w-0 max-w-[52rem]">
            <button type="button" onClick={() => onArt(null)}
              className="self-start inline-flex items-center gap-1 bg-transparent border-0 p-0 cursor-pointer text-[0.8125rem] text-akzent-text font-[inherit]">
              <Icon name="zurueck" /> Alle Vorlagen</button>
            <h2 className="m-0 text-[1.125rem] font-semibold flex items-center gap-2 flex-wrap" data-testid="vorlage-name">
              {a.name} <Chip art={vorlageStatus(a).art}>{vorlageStatus(a).text}</Chip><FirmaChip f={a.firma} /></h2>
            {a.wofuer ? <span className="text-sm">{a.wofuer}</span> : null}
            {a.wo ? <span className="text-[0.8125rem] gedaempft"><strong className="font-medium text-text2">Wo benutzt:</strong> {a.wo}</span> : null}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {a.eigen ? <Knopf klein icon="stift" onClick={() => setEigenAendern(true)}>Name und Einstellungen</Knopf> : null}
            {kopierbar(art) ? <Knopf klein icon="kopieren" onClick={() => setKopieren(true)}>Als eigene Vorlage kopieren</Knopf> : null}
            {a.firma?.moeglich ? (a.firma.eigene
              ? <Knopf klein onClick={() => { firmaM.reset(); setFirmaFrage("entfernen"); }} data-testid="firma-entfernen">Eigene Vorlage entfernen</Knopf>
              : <Knopf klein onClick={() => { firmaM.reset(); setFirmaFrage("anlegen"); }} data-testid="firma-anlegen">Eigene Vorlage für {a.firma.name} anlegen</Knopf>) : null}
          </div>
        </div>
        {a.firma?.mehrere && !a.firma.gebunden ? (
          <span className="text-[0.8125rem] gedaempft" data-testid="firma-hinweis">
            {a.firma.eigene
              ? `Sie bearbeiten die eigene Vorlage der ${a.firma.name}. Die anderen Firmen nutzen weiter die gemeinsame Vorlage.`
              : `Diese Vorlage ist gemeinsam: Was Sie hier ändern und freigeben, gilt in allen Firmen. Soll nur die ${a.firma.name} etwas anderes bekommen, legen Sie eine eigene Vorlage an (Kopie der gemeinsamen).`}
          </span>
        ) : null}
        <ol className="m-0 p-0 list-none flex gap-2 flex-wrap" aria-label="So ändern Sie eine Vorlage" data-testid="schritte">
          {schrittKnopf(1, "1 · Bearbeiten", "Text und Aufbau ändern, dann „Speichern“", () => setAnsicht("seite"), { aktiv: schritt === 1 })}
          {schrittKnopf(2, "2 · Vorschau prüfen", "So sieht es mit einem Testpatienten aus", () => setAnsicht("vorschau"),
            { aktiv: schritt === 2, fertig: geprueft === stand && freigebbar })}
          {schrittKnopf(3, "3 · Freigeben", `Ab dann gilt es für alle neuen PDFs (Fassung ${naechste})`, () => setFreigabeFrage(true),
            { aus: !freigebbar, titelHinweis: freigebbar ? undefined : "Noch keine Änderungen – erst bearbeiten" })}
        </ol>
      </div>

      {a.eigen ? <EigeneVorlageDialog offen={eigenAendern} onOffen={setEigenAendern} vorlage={a} /> : null}
      <EigeneVorlageDialog offen={kopieren} onOffen={setKopieren} kopieVon={a} onAngelegt={(neu) => onArt(neu)} />
      {art !== "infusionsplan" && art !== "patientendatenblatt" && !mitEmailArt(art) && !a.aktiv.veroeffentlicht_von && a.entwurfsmodus?.moeglich ? (
        a.entwurfsmodus?.aus ? (
          <Meldung><span className="flex items-start justify-between gap-3 flex-wrap" data-testid="entwurfsmodus-aus">
            <span>Entwurfsmodus ausgeschaltet: Die PDFs dieser mitgelieferten Vorlage tragen kein Wasserzeichen „ENTWURF“ und keinen
              Hinweisblock mehr. Stellen in [eckigen Klammern] bleiben stehen, bis die Vorlage bearbeitet und freigegeben ist.</span>
            <Knopf klein laedt={modus.isPending} onClick={() => modus.mutate(false)}>Entwurfsmodus wieder einschalten</Knopf></span></Meldung>
        ) : (
          <Meldung art="warn"><span className="flex items-start justify-between gap-3 flex-wrap">
            <span data-testid="vorlage-ungeprueft">Diese Vorlage ist der mitgelieferte <Begriff name="entwurf">Entwurf</Begriff>: Stellen in [eckigen Klammern]
              sind von der Stiftung auszufüllen, der Text ist rechtlich zu prüfen. Bis sie hier bearbeitet und freigegeben ist,
              tragen die PDFs in den Akten das Wasserzeichen „ENTWURF“.</span>
            <Knopf klein onClick={() => { modus.reset(); setModusFrage(true); }}>Entwurfsmodus ausschalten</Knopf></span></Meldung>
        )
      ) : null}
      <Dialog offen={modusFrage} onOffen={setModusFrage} titel="Entwurfsmodus ausschalten" breite={540}
        beschreibung="Die PDFs dieses Vordrucks werden ohne Wasserzeichen „ENTWURF“ und ohne den Hinweisblock für die Bearbeiter erzeugt – mit dem Text der mitgelieferten Vorlage."
        fuss={<><Knopf onClick={() => setModusFrage(false)}>Abbrechen</Knopf>
          <Knopf variante="dng" laedt={modus.isPending} onClick={() => modus.mutate(true)}>Ausschalten</Knopf></>}>
        <div className="flex flex-col gap-3">
          <Meldung art="warn">Der Text ist nicht rechtlich geprüft, und Stellen in [eckigen Klammern] bleiben stehen. Bitte nur ausschalten,
            wenn die Stiftung den Vordruck so verwenden will. Die Änderung steht im Audit-Log; jederzeit wieder einschaltbar.</Meldung>
          <Fehleranzeige fehler={modus.error} />
        </div>
      </Dialog>
      <Dialog offen={firmaFrage === "anlegen"} onOffen={(o) => { if (!o) setFirmaFrage(null); }} titel={`Eigene Vorlage für ${a.firma?.name ?? ""} anlegen`} breite={540}
        beschreibung={`Kopie der gemeinsamen Vorlage (Fassung ${a.aktiv.version}), sofort in Gebrauch – nur in der ${a.firma?.name ?? "Firma"}. Die anderen Firmen nutzen weiter die gemeinsame Vorlage.`}
        fuss={<><Knopf onClick={() => setFirmaFrage(null)}>Abbrechen</Knopf>
          <Knopf variante="pri" laedt={firmaM.isPending} onClick={() => firmaM.mutate(true)}>Eigene Vorlage anlegen</Knopf></>}>
        <div className="flex flex-col gap-3">
          {geaendert || entwurf.data.ist_entwurf ? <Meldung art="warn">Nicht freigegebene Änderungen an der gemeinsamen Vorlage bleiben dort; die Kopie startet mit der freigegebenen Fassung.</Meldung> : null}
          <Fehleranzeige fehler={firmaM.error} />
        </div>
      </Dialog>
      <Dialog offen={firmaFrage === "entfernen"} onOffen={(o) => { if (!o) setFirmaFrage(null); }} titel="Eigene Vorlage entfernen" breite={540}
        beschreibung={`Die ${a.firma?.name ?? "Firma"} nutzt danach wieder die gemeinsame Vorlage. Die eigenen Fassungen bleiben abgelöst erhalten; ein nicht freigegebener Entwurf wird verworfen.`}
        fuss={<><Knopf onClick={() => setFirmaFrage(null)}>Abbrechen</Knopf>
          <Knopf variante="dng" laedt={firmaM.isPending} onClick={() => firmaM.mutate(false)}>Entfernen</Knopf></>}>
        <Fehleranzeige fehler={firmaM.error} />
      </Dialog>
      {fehlerListe.length ? <Meldung art="fehler"><ul className="m-0 pl-4" data-testid="vorlage-fehler">{fehlerListe.map((f) => <li key={f}>{f}</li>)}</ul></Meldung> : null}

      <div className="stapel grid grid-cols-1 xl:grid-cols-[13.75rem_minmax(0,1fr)_20rem] gap-5 items-start">
        <aside className="flex flex-col gap-3.5 min-w-0">
          <Karte className="p-2.5 flex flex-col gap-0.5" data-testid="aufbau">
            <span className="lbl px-1.5 pb-1.5 pt-1 flex items-center gap-1.5">Aufbau
              <Erklaerung titel="Aufbau der Vorlage">Die Vorlage besteht aus Abschnitten von oben nach unten (Briefkopf, Text, Tabelle …).
                Einen Abschnitt anklicken, um ihn rechts zu ändern. Reihenfolge per Ziehen am Griff oder mit ↑ ↓ am markierten Abschnitt.</Erklaerung></span>
            {bloecke.map((b, i) => (
              <div key={b.id} {...sort.zeile(i)} className={cx("flex items-center rounded-md", sort.ueber === i && "outline outline-2 outline-akzent")}>
                <button type="button" aria-current={b.id === auswahl ? "true" : undefined} onClick={() => waehleBlock(b.id)}
                  className={cx("flex-1 min-w-0 flex justify-between items-center gap-2 px-2.5 py-[0.4375rem] border-0 rounded-md text-[0.8438rem] text-left cursor-pointer",
                    b.id === auswahl ? "bg-akzent-weich text-akzent-text font-medium" : "bg-transparent hover:bg-fein")}>
                  <span className="truncate">{b.bezeichnung || TYPNAME[b.typ]}</span>
                  <span className="text-[0.7188rem] gedaempft shrink-0">{TYPNAME[b.typ]}</span>
                </button>
                <span tabIndex={0} {...sort.griff(i, b.bezeichnung || TYPNAME[b.typ], `vorlage-${art}`)} className="px-1 cursor-grab gedaempft"><Icon name="griff" /></span>
              </div>
            ))}
          </Karte>
          <Karte className="p-3 flex flex-col gap-2" data-testid="bausteine">
            <span className="lbl">Abschnitt hinzufügen</span>
            <div className="flex flex-wrap gap-1.5">
              {BAUSTEINE.filter((t) => a.bausteine.some((x) => x.typ === t)).map((t) => (
                <button key={t} type="button" disabled={einmal(t)} onClick={() => hinzufuegen(t)} title={`${HINWEIS[t]} – Klicken oder auf die Seite ziehen`}
                  onPointerDown={(e) => { if (!einmal(t) && ansicht === "seite") ziehStart(e, { typ: t }); }}
                  className="px-2.5 py-1.5 border border-dashed border-rand rounded-lg bg-flaeche text-[0.8125rem] cursor-grab touch-none disabled:opacity-50 disabled:cursor-not-allowed">
                  + {TYPNAME[t]}
                </button>
              ))}
            </div>
            <span className="text-xs gedaempft leading-normal">Ein Klick setzt den neuen Abschnitt hinter den markierten; oder auf die Seite ziehen.</span>
          </Karte>
          <Karte className="p-3.5 flex flex-col gap-1.5" data-testid="versionen">
            <span className="lbl flex items-center gap-1.5">Frühere <Begriff name="fassung">Fassungen</Begriff>
              <Erklaerung titel="Fassungen">Bei jedem Freigeben entsteht eine neue Fassung; die alten bleiben erhalten (bis zur Übernahme der Altdaten
                ersetzt Freigeben die Fassung 1). „Ansehen“ zeigt eine
                Fassung mit Testpatient, „Wiederherstellen“ übernimmt sie als Grundlage – in Gebrauch ist sie erst nach dem Freigeben.
                Jede PDF vermerkt, mit welcher Fassung sie erzeugt wurde.</Erklaerung></span>
            <ul className="m-0 p-0 list-none flex flex-col gap-1.5 text-[0.8125rem]">
              {a.entwurf ? <li className="text-warn"><strong className="font-medium"><Begriff name="entwurf">Noch nicht freigegeben</Begriff></strong> · {datum(a.entwurf.geaendert_am)}{a.entwurf.geaendert_von ? ` · ${a.entwurf.geaendert_von}` : ""}{a.entwurf.notiz ? ` · ${a.entwurf.notiz}` : ""}</li> : null}
              {a.versionen.map((v) => (
                <li key={v.id} className="flex flex-col gap-0.5" data-testid="fassung">
                  <span><strong className="font-medium">Fassung {v.version}</strong> · {v.status === "aktiv" ? `in Gebrauch seit ${datum(v.veroeffentlicht_am)}` : datum(v.veroeffentlicht_am)}
                    {v.veroeffentlicht_von ? ` · ${v.veroeffentlicht_von}` : ""}{v.notiz ? <span className="gedaempft"> · {v.notiz}</span> : null}</span>
                  <span className="flex gap-3">
                    <button type="button" className="text-xs underline bg-transparent border-0 cursor-pointer text-akzent-text p-0"
                      onClick={() => setFassung(v.version!)} aria-label={`Fassung ${v.version} ansehen`}>ansehen</button>
                    {v.status !== "aktiv" || a.entwurf ? (
                      <button type="button" className="text-xs underline bg-transparent border-0 cursor-pointer text-akzent-text p-0"
                        onClick={() => { wiederherstellenM.reset(); setWiederherstellen(v.version!); }} aria-label={`Fassung ${v.version} wiederherstellen`}>wiederherstellen</button>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
            <button type="button" className="self-start text-xs underline bg-transparent border-0 cursor-pointer text-akzent-text p-0 mt-1"
              onClick={() => startvorlage.mutate()} title="Aufbau, wie er mit EPM ausgeliefert wird, in den Editor laden">Mitgelieferte Startvorlage laden</button>
          </Karte>
          <VorlagenUebersetzungen art={art} />
        </aside>

        <div className="flex flex-col gap-2.5 min-w-0">
          <div className="flex items-center gap-3 flex-wrap">
            <Segmente label="Ansicht" wert={ansicht} onWahl={setAnsicht} className="self-start"
              werte={[{ wert: "seite", text: "Seite bearbeiten" }, { wert: "vorschau", text: "Vorschau mit Testpatient" }]} />
            {a.querformat_moeglich ? (
              <Segmente label="Seitenformat" wert={ausrichtung ?? "hoch"} onWahl={(w) => setAusrichtung(w)} className="self-start"
                werte={[{ wert: "hoch", text: "Hochformat" }, { wert: "quer", text: "Querformat" }]} />
            ) : null}
            {a.bausteine.some((x) => x.typ === "anschriftfeld") ? (
              <span className="flex items-center gap-1.5 text-[0.8438rem]">
                <label className="flex items-center gap-2" title={quer ? "Nur im Hochformat" : undefined}>
                  <input type="checkbox" role="switch" checked={!!dinBlock} disabled={quer && !dinBlock} onChange={(e) => schalteDin(e.target.checked)} data-testid="din-schalter" />
                  DIN 5008: Anschriftfeld für Fensterumschlag</label>
                <Erklaerung titel="Anschriftfeld nach DIN 5008">Setzt Rücksendeangabe, Anschrift und Informationsblock an die festen Stellen für den
                  Fensterumschlag (Form B: Anschrift 45 mm vom oberen Rand, Form A: 27 mm), dazu Falz- und Lochmarke. Der Text beginnt darunter.
                  Für Pläne und Vordrucke, die nicht verschickt werden (z. B. den Infusionsplan), ausgeschaltet lassen.</Erklaerung>
              </span>
            ) : null}
            {bloecke.some((b) => b.typ === "email") ? (
              <Knopf klein icon="stift" data-testid="email-bearbeiten" onClick={() => { const e = bloecke.find((b) => b.typ === "email"); if (e) waehleBlock(e.id); setEmailFenster(true); }}>
                E-Mail bearbeiten</Knopf>
            ) : null}
            {ansicht === "seite" ? (
              <label className="flex items-center gap-2 text-[0.8438rem]">
                <input type="checkbox" checked={rasterZeigen} onChange={(e) => setRasterZeigen(e.target.checked)} />Raster zeigen</label>
            ) : null}
          </div>
          {ansicht === "seite" ? <span className="text-[0.75rem] gedaempft -mt-1" data-testid="raster-hinweis">
            Abschnitte mit der Maus verschieben – sie rasten an {SPALTEN} Spalten ein. Am Rand ziehen ändert die Breite, Doppelklick schreibt
            direkt auf der Seite. Bausteine lassen sich aus „Abschnitt hinzufügen“ auf die Seite ziehen.</span> : null}
          {ansicht === "seite" ? (
            <div className="py-6 bg-[#E6E5EE] rounded-xl overflow-auto min-w-0" data-testid="vorlage-seite">
              <div className="relative mx-auto bg-white text-[#1a1a1a] shadow-md"
                style={{ width: seiteMm.b * MM, minHeight: seiteMm.h * MM,
                  padding: `${oben * MM}px ${RAND_LINKS * MM}px ${(fussband ? unten + 6 : unten) * MM}px` }}>
                {band ? festerRahmen(band, <KopfbandAnsicht b={band} breite={seiteMm.b} />, { top: 0, left: 0 }, "kopfband") : null}
                {fussband ? <div className="absolute bottom-0 left-0 pointer-events-none" data-testid="fussband">
                  <BandFlaeche b={fussband} breite={seiteMm.b} hoehe={unten + 4} fuss /></div> : null}
                {fussBlock ? festerRahmen(fussBlock, <div style={{ fontSize: 10, color: fussband?.textfarbe }}><BlockAnsicht b={fussBlock} tabellen={a.tabellen} /></div>,
                  { top: `calc(100% - ${(unten - 4) * MM + 4}px)`, left: RAND_LINKS * MM - 4, right: RAND_LINKS * MM - 4, padding: 4 }, "fusszeile") : null}
                {din ? <>
                  {festerRahmen(din, <AnschriftfeldAnsicht b={din} />, { top: DIN[din.form ?? "B"].oben * MM, left: DIN_LINKS * MM,
                    width: DIN_BREITE * MM, height: DIN_HOEHE * MM }, "anschriftfeld")}
                  {din.rechts ? festerRahmen(din, <div className="text-[0.85em] leading-snug"><MitFeldern text={din.rechts} /></div>,
                    { top: DIN[din.form ?? "B"].info_oben * MM, left: DIN_INFO_LINKS * MM, width: DIN_INFO_BREITE * MM }, "informationsblock") : null}
                </> : null}
                <div ref={inhaltRef} className="relative flex flex-col gap-2.5" data-testid="seiteninhalt">
                  {rasterZeigen || zieht ? (
                    <div aria-hidden className="absolute -top-2 -bottom-2 inset-x-0 pointer-events-none" data-testid="raster">
                      {Array.from({ length: SPALTEN }, (_, n) => (
                        <div key={n} className={cx("absolute top-0 bottom-0 border-x border-dashed", zieht ? "bg-[#251F53]/[0.06] border-[#251F53]/25" : "bg-[#251F53]/[0.025] border-[#251F53]/10")}
                          style={{ left: `${rasterLinks(n + 1)}%`, width: `${SPALTE}%` }} />
                      ))}
                    </div>
                  ) : null}
                  {din ? <div className="flex flex-col gap-2.5" style={{ minHeight: Math.max(0, DIN[din.form ?? "B"].text_ab - oben) * MM }}>
                    {sichtbar.filter((z) => z[0] < dinStelle).map(zeile)}</div> : null}
                  {sichtbar.filter((z) => !din || z[0] > dinStelle).map(zeile)}
                  {anzeige ? <div aria-hidden data-testid="ziel-anzeige"
                    className={cx("absolute pointer-events-none rounded", anzeige.ziel.art === "neben" ? "border-2 border-dashed border-[#251F53] bg-[#251F53]/10" : "bg-[#251F53]")}
                    style={{ top: anzeige.top, left: anzeige.left, width: anzeige.width, height: anzeige.height }} /> : null}
                </div>
              </div>
            </div>
          ) : <LiveVorschau art={art} bloecke={bloecke} ausrichtung={ausrichtung ?? "hoch"} onGeprueft={setGeprueft} />}
        </div>

        <aside className="flex flex-col gap-3.5 min-w-0">
          {gewaehlt ? <BlockEigenschaften key={gewaehlt.id} b={gewaehlt} vorher={bloecke[index - 1]} aufbau={a} aendere={aendere} aendereOptionen={aendereOptionen} fokus={fokus} />
            : <Karte className="p-4 text-sm gedaempft">Abschnitt im Aufbau oder auf der Seite anklicken.</Karte>}
          <Feldeinfueger felder={a.felder} onWahl={einfuegen} />
          <div className="flex gap-2 p-3 rounded-lg bg-fein text-[0.7812rem] leading-normal text-text2">
            <Icon name="info" /><span>Änderungen gelten erst nach „Freigeben“. Schon erzeugte PDFs und freigegebene Pläne bleiben unverändert.</span>
          </div>
          {entwurf.data.ist_entwurf ? <Knopf variante="geist" onClick={() => setVerwerfen(true)}>Nicht freigegebene Änderungen verwerfen</Knopf> : null}
        </aside>
      </div>

      <Dialog offen={freigabeFrage} onOffen={setFreigabeFrage} titel={`${a.name}: Änderungen freigeben`} breite={540}
        beschreibung={a.nur_fassung_1
          ? `Ersetzt Fassung 1 (bis zur Übernahme der Altdaten gibt es nur sie) und gilt ab sofort für alle neuen PDFs${mitEmailArt(art) ? " und E-Mails" : ""}.`
          : `Wird Fassung ${naechste} und gilt ab sofort für alle neuen PDFs${mitEmailArt(art) ? " und E-Mails" : ""}. Fassung ${a.aktiv.version} bleibt erhalten und lässt sich wiederherstellen.`}
        fuss={<><Knopf onClick={() => setFreigabeFrage(false)}>Abbrechen</Knopf><Knopf variante="pri" laedt={freigeben.isPending} onClick={() => freigeben.mutate()}>Freigeben</Knopf></>}>
        <div className="flex flex-col gap-3">
          {geprueft !== stand ? (
            <Meldung art="warn"><span className="flex items-start justify-between gap-3 flex-wrap" data-testid="freigabe-ungeprueft">
              <span>Diesen Stand haben Sie noch nicht in der Vorschau mit Testpatient angesehen.</span>
              <Knopf klein onClick={() => { setFreigabeFrage(false); setAnsicht("vorschau"); }}>Erst Vorschau ansehen</Knopf></span></Meldung>
          ) : <Meldung art="ok">In der Vorschau geprüft.</Meldung>}
          <span className="text-sm">Bereits erzeugte PDFs und freigegebene Pläne behalten ihr Aussehen.</span>
          <Fehleranzeige fehler={freigeben.error} />
        </div>
      </Dialog>
      <Dialog offen={verwerfen} onOffen={setVerwerfen} titel="Nicht freigegebene Änderungen verwerfen" breite={480}
        beschreibung={`Fassung ${a.aktiv.version} bleibt unverändert in Gebrauch.`}
        fuss={<><Knopf onClick={() => setVerwerfen(false)}>Abbrechen</Knopf><Knopf variante="dng" laedt={verwerfenM.isPending} onClick={() => verwerfenM.mutate()}>Verwerfen</Knopf></>}>
        <Fehleranzeige fehler={verwerfenM.error} />
      </Dialog>
      <Dialog offen={wiederherstellen !== null} onOffen={(o) => { if (!o) setWiederherstellen(null); }} titel={`Fassung ${wiederherstellen} wiederherstellen`} breite={520}
        beschreibung="Die Fassung wird als Grundlage übernommen und gespeichert. In Gebrauch ist sie erst, wenn Sie sie danach freigeben."
        fuss={<><Knopf onClick={() => setWiederherstellen(null)}>Abbrechen</Knopf>
          <Knopf variante="pri" laedt={wiederherstellenM.isPending} onClick={() => wiederherstellenM.mutate(wiederherstellen!)}>Wiederherstellen</Knopf></>}>
        <div className="flex flex-col gap-3">
          {geaendert || entwurf.data.ist_entwurf ? <Meldung art="warn">Ihre noch nicht freigegebenen Änderungen werden dabei ersetzt.</Meldung> : null}
          <Fehleranzeige fehler={wiederherstellenM.error} />
        </div>
      </Dialog>
      {emailFenster && bloecke.some((b) => b.typ === "email") ? (
        <EmailFenster art={art} bloecke={bloecke} ausrichtung={ausrichtung ?? "hoch"} felder={a.felder} onZu={() => setEmailFenster(false)}
          onUebernehmen={(neu) => { const e = bloecke.find((b) => b.typ === "email"); if (e) aendereBlock(e.id, neu); setEmailFenster(false); }} />
      ) : null}
      <FassungDialog art={art} version={fassung} onZu={() => setFassung(null)}
        onWiederherstellen={a.versionen.find((v) => v.version === fassung)?.status === "aktiv" && !a.entwurf ? undefined
          : (v) => { wiederherstellenM.reset(); setWiederherstellen(v); }} />
    </div>
    </FeldNamen.Provider>
  );
}

/** Eigenes Schreiben anlegen (ohne ``vorlage``) oder Name, Beschreibung, Termin und aktiv ändern (F176); mit
 *  ``kopieVon`` als Kopie einer bestehenden Vorlage anlegen (F180). */
export function EigeneVorlageDialog({ offen, onOffen, vorlage, kopieVon, onAngelegt }: {
  offen: boolean; onOffen: (o: boolean) => void; vorlage?: Uebersicht; kopieVon?: Uebersicht; onAngelegt?: (art: Art) => void;
}) {
  const qc = useQueryClient();
  const melden = useHinweis();
  const [name, setName] = useState("");
  const [beschreibung, setBeschreibung] = useState("");
  const [mitTermin, setMitTermin] = useState(false);
  const [aktiv, setAktiv] = useState(true);
  const [gesetzt, setGesetzt] = useState(false);
  if (offen && !gesetzt) {
    setGesetzt(true);
    setName(vorlage?.name ?? (kopieVon ? `${kopieVon.name} (Kopie)` : ""));
    setBeschreibung(vorlage?.eigen?.beschreibung ?? (kopieVon?.eigen?.beschreibung ?? ""));
    setMitTermin(!!(vorlage?.eigen?.mit_termin ?? kopieVon?.eigen?.mit_termin ?? kopieVon?.art === "terminbestaetigung"));
    setAktiv(vorlage?.eigen?.aktiv ?? true);
  }
  if (!offen && gesetzt) setGesetzt(false);
  const speichern = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), beschreibung: beschreibung.trim(), mit_termin: mitTermin, ...(vorlage ? { aktiv } : {}) };
      return vorlage ? api<Uebersicht>(`vorlagen/${vorlage.art}/eigen/`, { method: "PATCH", body })
        : kopieVon ? api<Uebersicht>(`vorlagen/${kopieVon.art}/duplizieren/`, { body })
        : api<Uebersicht>("vorlagen/", { body });
    },
    onSuccess: (u) => {
      void qc.invalidateQueries({ queryKey: ["vorlagen"] });
      void qc.invalidateQueries({ queryKey: ["schreiben"] });
      melden(vorlage ? "Gespeichert." : `„${u.name}“ angelegt und in der Akte wählbar – jetzt Text anpassen, in der Vorschau prüfen und freigeben.`);
      onOffen(false);
      onAngelegt?.(u.art);
    },
  });
  const f = speichern.error instanceof ApiFehler ? speichern.error.felder : {};
  return (
    <Dialog offen={offen} onOffen={onOffen} titel={vorlage ? `„${vorlage.name}“ ändern` : kopieVon ? `„${kopieVon.name}“ als eigene Vorlage kopieren` : "Neue Vorlage (eigenes Schreiben)"}
      beschreibung={vorlage ? undefined : kopieVon
        ? `Die neue Vorlage startet mit Text und Aufbau der Fassung ${kopieVon.aktiv.version} von „${kopieVon.name}“ und steht in der Akte unter „Schreiben und E-Mail“ › „Eigene Vorlagen“. Das Original bleibt unverändert.${kopieVon.art === "reisebescheinigung" ? " Das ADAC-Attest hängt nur an der Reisebescheinigung selbst an." : ""}`
        : "Startet mit einem Brief an den Patienten (Briefkopf, Anrede, Text, Gruß) und einem E-Mail-Text. Danach wie jede Vorlage bearbeiten und freigeben."}
      fuss={<>
        <Knopf onClick={() => onOffen(false)}>Abbrechen</Knopf>
        <Knopf variante="pri" laedt={speichern.isPending} disabled={!name.trim()} onClick={() => speichern.mutate()}>
          {vorlage ? "Speichern" : kopieVon ? "Kopie anlegen" : "Anlegen"}</Knopf>
      </>}>
      <div className="flex flex-col gap-3">
        <Feld label="Name" fehler={f.name} pflicht>
          {(p) => <Eingabe {...p} value={name} maxLength={100} placeholder="z. B. Bitte um Laborwerte an den Hausarzt"
            onChange={(e) => setName(e.target.value)} />}
        </Feld>
        <Feld label="Beschreibung" fehler={f.beschreibung} hinweis="erscheint in der Akte bei der Auswahl des Schreibens">
          {(p) => <Eingabe {...p} value={beschreibung} maxLength={300} onChange={(e) => setBeschreibung(e.target.value)} />}
        </Feld>
        <label className="flex items-center gap-2 text-[0.8438rem]">
          <input type="checkbox" checked={mitTermin} onChange={(e) => setMitTermin(e.target.checked)} />
          Beim Erzeugen einen Termin wählen (Datenfelder Termin.Datum, Termin.Uhrzeit …)
        </label>
        {vorlage ? (
          <label className="flex items-center gap-2 text-[0.8438rem]">
            <input type="checkbox" checked={aktiv} onChange={(e) => setAktiv(e.target.checked)} />
            Aktiv (in der Akte wählbar)
          </label>
        ) : null}
        {speichern.error && !Object.keys(f).length ? <Meldung art="fehler">{speichern.error.message}</Meldung> : null}
      </div>
    </Dialog>
  );
}
