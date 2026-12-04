/**
 * Dokumentvorlagen – Auswahlen für die Eigenschaften eines Blocks (aus Dokumentvorlagen.tsx, 04.12.2026, unverändert):
 * Lage im Raster, Kopfband, Farbe, Form, Fußzeile, Absender, Angaben aus der Akte einfügen.
 */
import { useRef, useState } from "react";
import { useBriefkopf } from "@/lib/daten";
import { Auswahl, Eingabe, Feld, Karte, Segmente, cx } from "@/components/ui/basis";
import { Erklaerung } from "@/components/ui/erklaerung";
import { BANDFARBEN, FORMEN, SPALTEN, bandPfad, imRaster, setzeRaster, vonBis } from "../vorlagenRaster";
import type { Bandform } from "../vorlagenRaster";
import { FeldText, useEinsetzen } from "./gemeinsam";
import type { Block, Datenfeld, Fokus } from "./gemeinsam";

/** Lage im 6-Spalten-Raster: Vorgaben zum Antippen, von/bis Spalte, in derselben Zeile wie der Block davor */
export function RasterWahl({ b, vorher, aendere }: { b: Block; vorher?: Block; aendere: (n: Partial<Block>) => void }) {
  const [von, bis] = vonBis(b);
  const neben = b.optionen?.neben_vorherigem === "raster";
  const vorBis = vorher && imRaster(vorher) ? vonBis(vorher)[1] : SPALTEN;
  const min = neben ? vorBis + 1 : 1;
  const setzeLage = (v: number, bi: number, n = neben) => aendere({ optionen: setzeRaster(b, { raster_von: v, raster_bis: bi, neben_vorherigem: n ? "raster" : undefined }).optionen });
  const vorgaben: { text: string; v: number; b: number }[] = [
    { text: "Ganz", v: 1, b: 6 }, { text: "½ links", v: 1, b: 3 }, { text: "½ rechts", v: 4, b: 6 }, { text: "⅓ links", v: 1, b: 2 },
    { text: "⅓ Mitte", v: 3, b: 4 }, { text: "⅓ rechts", v: 5, b: 6 }, { text: "⅔ links", v: 1, b: 4 }, { text: "⅔ rechts", v: 3, b: 6 },
  ];
  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Lage im Raster" data-testid="raster-wahl">
      <span className="text-sm font-medium">Lage im Raster ({SPALTEN} Spalten)</span>
      <div className="flex gap-[3px]" aria-hidden>
        {Array.from({ length: SPALTEN }, (_, n) => n + 1).map((n) => (
          <button key={n} type="button" tabIndex={-1} onClick={() => (n < von ? setzeLage(Math.max(min, n), bis) : setzeLage(von, n))}
            title={`Spalte ${n}`} className={cx("flex-1 h-5 rounded-sm border-0 cursor-pointer", n >= von && n <= bis ? "bg-akzent" : n < min ? "bg-fein opacity-50" : "bg-fein")} />
        ))}
      </div>
      <div className="flex flex-wrap gap-1">
        {vorgaben.map((x) => (
          <button key={x.text} type="button" disabled={x.v < min} onClick={() => setzeLage(x.v, x.b)} aria-pressed={x.v === von && x.b === bis}
            className={cx("px-2 py-0.5 rounded-md border text-[0.75rem] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed",
              x.v === von && x.b === bis ? "border-akzent bg-akzent-weich text-akzent-text" : "border-rand bg-flaeche")}>{x.text}</button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Feld label="Von Spalte">{(p) => <Auswahl {...p} value={von} onChange={(e) => setzeLage(Number(e.target.value), Math.max(bis, Number(e.target.value)))}>
          {Array.from({ length: SPALTEN }, (_, n) => n + 1).map((n) => <option key={n} value={n} disabled={n < min}>{n}</option>)}</Auswahl>}</Feld>
        <Feld label="Bis Spalte">{(p) => <Auswahl {...p} value={bis} onChange={(e) => setzeLage(Math.min(von, Number(e.target.value)), Number(e.target.value))}>
          {Array.from({ length: SPALTEN }, (_, n) => n + 1).map((n) => <option key={n} value={n} disabled={n < min}>{n}</option>)}</Auswahl>}</Feld>
      </div>
      <label className="flex items-center gap-2 text-[0.8438rem]">
        <input type="checkbox" checked={neben} disabled={!neben && (!vorher || !imRaster(vorher) || vorBis >= SPALTEN)}
          onChange={(e) => {
            if (!e.target.checked) return setzeLage(von, bis, false);
            const v = Math.max(von, vorBis + 1);
            setzeLage(v, Math.max(bis, v), true);
          }} />In derselben Zeile wie der Block davor</label>
    </div>
  );
}

/** Angaben aus der Akte per Klick einfügen (F180): verständliche Namen nach Gruppen, mit Suche; der Platzhalter
 *  ({{Patient.Briefanrede}}) steht nur im Tooltip und in der Bezeichnung des Knopfs für Tastatur und Vorlesen. */
export function Feldeinfueger({ felder, onWahl }: { felder: Datenfeld[]; onWahl: (name: string) => void }) {
  const [suche, setSuche] = useState("");
  const s = suche.trim().toLocaleLowerCase("de");
  const passend = felder.filter((f) => !s || `${f.bezeichnung ?? ""} ${f.beschreibung} ${f.name}`.toLocaleLowerCase("de").includes(s));
  const gruppen: [string, Datenfeld[]][] = [];
  for (const f of passend) {
    const g = f.gruppe ?? "Angaben";
    const vorhanden = gruppen.find(([n]) => n === g);
    if (vorhanden) vorhanden[1].push(f);
    else gruppen.push([g, [f]]);
  }
  return (
    <Karte className="p-4 flex flex-col gap-2.5" data-testid="datenfelder">
      <span className="lbl flex items-center gap-1.5">Angabe aus der Akte einfügen
        <Erklaerung titel="Angaben aus der Akte">Erst in ein Textfeld des Abschnitts klicken, dann hier eine Angabe wählen. Sie erscheint im Text
          als <span className="feldchip">Briefanrede</span> und wird beim Erstellen durch die Daten des Patienten ersetzt, z. B.
          „Sehr geehrte Frau Muster“. Nur diese Angaben sind möglich – Tippfehler sind damit ausgeschlossen.</Erklaerung></span>
      {felder.length > 12 ? (
        <Eingabe type="search" aria-label="Angabe suchen" placeholder="Angabe suchen, z. B. Anrede, Termin …" value={suche}
          onChange={(e) => setSuche(e.target.value)} />
      ) : null}
      <div className="flex flex-col gap-2.5 max-h-[26rem] overflow-y-auto pr-1">
        {gruppen.map(([gruppe, liste]) => (
          <div key={gruppe} className="flex flex-col gap-1" role="group" aria-label={gruppe}>
            <span className="text-[0.75rem] font-medium gedaempft">{gruppe}</span>
            <div className="flex flex-wrap gap-1">
              {liste.map((f) => (
                <button key={f.name} type="button" title={`{{${f.name}}} · ${f.beschreibung}`} aria-label={`${f.bezeichnung ?? f.name} einfügen`}
                  onMouseDown={(e) => e.preventDefault()} onClick={() => onWahl(f.name)}
                  className="px-2 py-1 rounded-md bg-fein border border-transparent text-[0.7812rem] text-text2 cursor-pointer hover:bg-akzent-weich hover:border-akzent max-w-full text-left [overflow-wrap:anywhere]">
                  + {f.bezeichnung ?? f.name}</button>
              ))}
            </div>
          </div>
        ))}
        {!passend.length ? <span className="text-[0.8125rem] gedaempft">Keine Angabe passt zu „{suche.trim()}“.</span> : null}
      </div>
    </Karte>
  );
}

/** Kopfband frei gestalten: Form, Farben, Höhe, Seiten, Logo rechts, Fußband */
/** Absendertext im Briefkopf je Vorlage (18.11.2026): leer = Angaben aus „Briefkopf und Logo“ */
export function AbsenderText({ b, aendere, fokus }: { b: Block; aendere: (n: Partial<Block>) => void; fokus: Fokus }) {
  const briefkopf = useBriefkopf();
  const a = briefkopf.data ? briefkopf.data.absender[briefkopf.data.aktiv] : null;
  const eigen = b.rechts !== undefined;
  return (
    <div className="flex flex-col gap-2" data-testid="briefkopf-text">
      <label className="flex items-center gap-2 text-[0.8438rem]">
        <input type="checkbox" checked={eigen} onChange={(e) => aendere({
          rechts: e.target.checked ? (a ? `${a.strasse} · ${a.plz} ${a.ort}\nTel. ${a.telefon}\n${a.email}` : "{{Absender.Straße}}") : undefined,
        })} />Eigener Text rechts im Briefkopf</label>
      {eigen ? <FeldText label="Text rechts (bis 8 Zeilen)" wert={b.rechts ?? ""} onWert={(w) => aendere({ rechts: w })} fokus={fokus} mehrzeilig />
        : <span className="text-[0.75rem] gedaempft">Sonst stehen hier die Angaben aus Vorlagen › Briefkopf und Logo.</span>}
    </div>
  );
}

export function KopfbandWahl({ b, aendere }: { b: Block; aendere: (n: Partial<Block>) => void }) {
  const hoehe = b.bandhoehe_mm ?? 38;
  return (
    <div className="flex flex-col gap-2.5" data-testid="kopfband-wahl">
      <FormWahl wert={b.kopfband ?? ""} farbe={b.bandfarbe ?? "#BDC9C2"} onWert={(w) => aendere({ kopfband: w })} />
      <FarbWahl label="Farbe des Bands" wert={b.bandfarbe ?? "#BDC9C2"} onWert={(w) => aendere({ bandfarbe: w })} vorschlaege={BANDFARBEN} />
      <FarbWahl label="Schriftfarbe" wert={b.textfarbe ?? "#23272C"} onWert={(w) => aendere({ textfarbe: w })} vorschlaege={["#23272C", "#FFFFFF", "#251F53"]} />
      <label className="flex flex-col gap-1 text-[0.8125rem]">Höhe: {hoehe} mm
        <input type="range" min={20} max={80} step={1} value={hoehe} aria-label="Höhe des Bands" onChange={(e) => aendere({ bandhoehe_mm: Number(e.target.value) })} />
      </label>
      <Segmente label="Band auf" wert={b.band_seiten ?? "alle"} onWahl={(w) => aendere({ band_seiten: w })} className="self-start"
        werte={[{ wert: "alle", text: "jeder Seite" }, { wert: "erste", text: "nur der ersten Seite" }]} />
      <label className="flex items-center gap-2 text-[0.8438rem]"><input type="checkbox" checked={!!b.logo_rechts} onChange={(e) => aendere({ logo_rechts: e.target.checked })} />Logo rechts, Absender links</label>
      {b.fussband ? <label className="flex items-center gap-2 text-[0.8438rem]"><input type="checkbox" checked onChange={() => aendere({ fussband: false })} />Fußband in derselben Farbe</label>
        : <span className="text-[0.75rem] gedaempft">Ein Band unten gestalten Sie beim Abschnitt „Fußzeile“.</span>}
    </div>
  );
}

/** Farbe aus Vorschlägen oder frei wählen */
function FarbWahl({ label, wert, onWert, vorschlaege }: { label: string; wert: string; onWert: (w: string) => void; vorschlaege: string[] }) {
  return (
    <div className="flex flex-col gap-1" role="group" aria-label={label}>
      <span className="text-[0.8125rem]">{label}</span>
      <div className="flex items-center gap-1.5 flex-wrap">
        {vorschlaege.map((f) => (
          <button key={f} type="button" aria-label={`${label} ${f}`} aria-pressed={wert.toUpperCase() === f} onClick={() => onWert(f)} title={f}
            className={cx("w-6 h-6 rounded-full border cursor-pointer p-0", wert.toUpperCase() === f ? "outline outline-2 outline-offset-1 outline-akzent border-transparent" : "border-rand")}
            style={{ background: f }} />
        ))}
        <input type="color" aria-label={`${label} wählen`} value={wert.toLowerCase()} onChange={(e) => onWert(e.target.value.toUpperCase())} />
      </div>
    </div>
  );
}

/** Form der Kante eines Bands (oben beim Fußband gespiegelt) */
function FormWahl({ wert, farbe, onWert, fuss }: { wert: string; farbe: string; onWert: (w: Bandform) => void; fuss?: boolean }) {
  return (
    <div className="flex flex-col gap-1" role="group" aria-label="Form des Bands">
      <span className="text-[0.8125rem]">{fuss ? "Form der Oberkante" : "Form der Unterkante"}</span>
      <div className="grid grid-cols-4 gap-1">
        {FORMEN.map((f) => (
          <button key={f.wert} type="button" aria-pressed={wert === f.wert} onClick={() => onWert(f.wert)}
            className={cx("flex flex-col items-center gap-0.5 p-1 rounded-md border text-[0.7188rem] cursor-pointer",
              wert === f.wert ? "border-akzent bg-akzent-weich text-akzent-text" : "border-rand bg-flaeche")}>
            <svg viewBox="0 0 210 50" className="w-full h-5" preserveAspectRatio="none" aria-hidden>
              <path fill={farbe} d={bandPfad(f.wert, 210, 40, 10)} transform={fuss ? "translate(0 50) scale(1 -1)" : undefined} /></svg>
            {f.text}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Fußzeile frei gestalten wie die Kopfzeile: eigenes Band, Farben, Zeilen für Vorstand und Bankverbindung */
export function FusszeileWahl({ b, aendere, felder }: { b: Block; aendere: (n: Partial<Block>) => void; felder: Datenfeld[] }) {
  const text = b.text ?? "";
  const zeile = (feld: string, label: string) => {
    if (!felder.some((f) => f.name === feld)) return null;
    const muster = new RegExp(`\\{\\{\\s*${feld.replace(".", "\\.")}\\s*\\}\\}`);
    const an = muster.test(text);
    return (
      <label key={feld} className="flex items-center gap-2 text-[0.8438rem]">
        <input type="checkbox" checked={an} disabled={!an && text.split("\n").length >= 8}
          onChange={(e) => aendere({ text: e.target.checked ? `${text}${text ? "\n" : ""}${label}: {{${feld}}}`
            : text.split("\n").filter((z) => !muster.test(z)).join("\n") })} />Zeile „{label}“</label>
    );
  };
  return (
    <div className="flex flex-col gap-2.5" data-testid="fusszeile-wahl">
      <div className="flex flex-col gap-1.5">
        {zeile("Absender.Vorstand", "Vorstand")}
        {zeile("Absender.Bankverbindung", "Spendenkonto")}
        <span className="text-[0.75rem] gedaempft">Vorstand und Bankverbindung pflegen Sie zentral unter Vorlagen › Briefkopf und Logo.</span>
      </div>
      <Segmente label="Gestaltung der Fußzeile" wert={b.band ? "band" : "text"} className="self-start"
        onWahl={(w) => aendere(w === "band" ? { band: "welle", bandfarbe: b.bandfarbe ?? "#BDC9C2", textfarbe: b.textfarbe ?? "#23272C" } : { band: "" })}
        werte={[{ wert: "text", text: "Nur Text" }, { wert: "band", text: "Farbiges Band" }]} />
      {b.band ? <>
        <FormWahl wert={b.band} farbe={b.bandfarbe ?? "#BDC9C2"} onWert={(w) => aendere({ band: w })} fuss />
        <FarbWahl label="Farbe des Bands" wert={b.bandfarbe ?? "#BDC9C2"} onWert={(w) => aendere({ bandfarbe: w })} vorschlaege={BANDFARBEN} />
        <FarbWahl label="Schriftfarbe" wert={b.textfarbe ?? "#23272C"} onWert={(w) => aendere({ textfarbe: w })} vorschlaege={["#23272C", "#FFFFFF", "#251F53"]} />
      </> : null}
    </div>
  );
}

export function FeldWert({ wert, onWert, fokus, nummer }: { wert: string; onWert: (w: string) => void; fokus: Fokus; nummer: number }) {
  const ref = useRef<HTMLInputElement>(null);
  const einsetzen = useEinsetzen(ref, wert, onWert, fokus);
  return (
    <Eingabe ref={ref} aria-label={`Wert ${nummer}`} value={wert} className="font-mono text-[0.7812rem]" onChange={(e) => onWert(e.target.value)}
      onFocus={einsetzen.onFocus} title={wert.includes("{{") ? wert : undefined} />
  );
}
