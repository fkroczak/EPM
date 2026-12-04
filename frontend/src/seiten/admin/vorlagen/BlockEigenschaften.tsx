/**
 * Dokumentvorlagen – Eigenschaften des markierten Blocks und E-Mail der Schreiben (aus Dokumentvorlagen.tsx,
 * 04.12.2026, unverändert).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ComponentType } from "react";
import { Auswahl, Chip, Eingabe, Feld, Karte, Knopf, Laden, Ladekreis, Segmente, cx } from "@/components/ui/basis";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { useSortierbar, verschiebe } from "@/components/ui/sortierbar";
import { imRaster } from "../vorlagenRaster";
import type { AngabenZiel, Beschriftung, TextMitAngabenProps } from "@/components/TextMitAngaben";
import { FeldText, HINWEIS, TYPNAME } from "./gemeinsam";
import type { Art, Aufbau, Ausrichtung, Block, Datenfeld, Eintrag, Fokus, Optionen } from "./gemeinsam";
import { AbsenderText, FeldWert, Feldeinfueger, FusszeileWahl, KopfbandWahl, RasterWahl } from "./Wahlen";
import { EmailVorschau } from "./Vorschau";

export function BlockEigenschaften({ b, vorher, aufbau, aendere, aendereOptionen, fokus }: {
  b: Block; vorher?: Block; aufbau: Aufbau; aendere: (n: Partial<Block>) => void; aendereOptionen: (n: Partial<Optionen>) => void;
  fokus: Fokus;
}) {
  const o = b.optionen ?? {};
  const eintraege = b.felder ?? [];
  const setzeEintrag = (i: number, neu: Partial<Eintrag>) => aendere({ felder: eintraege.map((e, j) => (j === i ? { ...e, ...neu } : e)) });
  // Reihenfolge der Felder: Ziehen am Griff, Pfeiltasten am Griff oder ▲ ▼
  const feldSort = useSortierbar(eintraege, (neu) => aendere({ felder: neu }));
  const textartig = !["briefkopf", "trennlinie", "leerraum", "seitenumbruch", "email", "anschriftfeld"].includes(b.typ);
  return (
    <Karte className="p-4 flex flex-col gap-3" data-testid="block-eigenschaften">
      <div className="flex justify-between items-center"><span className="lbl">Abschnitt</span><Chip art="akzent">{TYPNAME[b.typ]}</Chip></div>
      <Feld label="Bezeichnung">{(p) => <Eingabe {...p} value={b.bezeichnung ?? ""} onChange={(e) => aendere({ bezeichnung: e.target.value })} />}</Feld>
      <span className="text-[0.7812rem] gedaempft leading-normal">{HINWEIS[b.typ]}</span>

      {b.typ === "titel" ? <>
        <FeldText label="Text" wert={b.text ?? ""} onWert={(w) => aendere({ text: w })} fokus={fokus} />
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-2">
          <Feld label="Zusatz">{(p) => <Eingabe {...p} value={b.zusatz_label ?? ""} onChange={(e) => aendere({ zusatz_label: e.target.value })} />}</Feld>
          <FeldText label="Wert" wert={b.zusatz ?? ""} onWert={(w) => aendere({ zusatz: w })} fokus={fokus} />
        </div>
        <label className="flex items-center gap-2 text-[0.8438rem]"><input type="checkbox" checked={!!b.neben_logo} onChange={(e) => aendere({ neben_logo: e.target.checked })} />Rechts neben dem Logo</label>
      </> : null}
      {b.typ === "text" || b.typ === "fusszeile" ? <FeldText label="Text" wert={b.text ?? ""} onWert={(w) => aendere({ text: w })} fokus={fokus} mehrzeilig /> : null}
      {b.typ === "email" ? <>
        <span className="text-[0.75rem] gedaempft">Bequemer: „E-Mail bearbeiten“ über der Seite oder Doppelklick auf die E-Mail öffnet ein großes Fenster.</span>
        <FeldText label="Betreff" wert={b.betreff ?? ""} onWert={(w) => aendere({ betreff: w })} fokus={fokus} />
        <FeldText label="Text" wert={b.text ?? ""} onWert={(w) => aendere({ text: w })} fokus={fokus} mehrzeilig />
      </> : null}
      {b.typ === "fusszeile" ? <>
        <FeldText label="Rechts" wert={b.rechts ?? ""} onWert={(w) => aendere({ rechts: w })} fokus={fokus} />
        <FusszeileWahl b={b} aendere={aendere} felder={aufbau.felder} />
      </> : null}
      {b.typ === "zweispaltig" ? <>
        <FeldText label="Links" wert={b.links ?? ""} onWert={(w) => aendere({ links: w })} fokus={fokus} mehrzeilig />
        <FeldText label="Rechts" wert={b.rechts ?? ""} onWert={(w) => aendere({ rechts: w })} fokus={fokus} mehrzeilig />
        <label className="flex items-center gap-2 text-[0.8438rem]"><input type="checkbox" checked={!!b.rechts_klein} onChange={(e) => aendere({ rechts_klein: e.target.checked })} />Rechte Spalte kleiner</label>
      </> : null}
      {b.typ === "briefkopf" ? <>
        <label className="flex items-center gap-2 text-[0.8438rem]"><input type="checkbox" checked={!!b.briefpapier} onChange={(e) => aendere(e.target.checked ? { briefpapier: "rgc", kopfband: "" } : { briefpapier: "" })} />Briefpapier der Regeneration Clinic (wie gedruckt, Bänder oben und unten auf jeder Seite)</label>
        <label className="flex items-center gap-2 text-[0.8438rem]"><input type="checkbox" checked={b.absender !== false} onChange={(e) => aendere({ absender: e.target.checked })} />{b.briefpapier ? "Absenderzeile, Kontakt und Datum auf der ersten Seite" : "Absender neben dem Logo"}</label>
      </> : null}
      {b.typ === "briefkopf" && !b.briefpapier ? <>
        <Segmente label="Gestaltung des Kopfs" wert={b.kopfband ? "band" : "linie"} className="self-start"
          onWahl={(w) => aendere(w === "band" ? { kopfband: "welle", bandfarbe: b.bandfarbe ?? "#BDC9C2", textfarbe: b.textfarbe ?? "#23272C", bandhoehe_mm: b.bandhoehe_mm ?? 38 } : { kopfband: "" })}
          werte={[{ wert: "linie", text: "Logo mit Linie" }, { wert: "band", text: "Farbiges Band" }]} />
        {b.absender !== false ? <AbsenderText b={b} aendere={aendere} fokus={fokus} /> : null}
        {b.kopfband ? <KopfbandWahl b={b} aendere={aendere} /> : <>
          <label className="flex items-center gap-2 text-[0.8438rem]"><input type="checkbox" checked={b.mit_linie !== false} onChange={(e) => aendere({ mit_linie: e.target.checked })} />Linie unter dem Logo</label>
          {b.mit_linie !== false ? <label className="flex items-center gap-2 text-[0.8438rem]">Linienfarbe
            <input type="color" aria-label="Linienfarbe" value={(b.linienfarbe ?? "#251F53").toLowerCase()} onChange={(e) => aendere({ linienfarbe: e.target.value.toUpperCase() })} /></label> : null}
        </>}
        <label className="flex items-center gap-2 text-[0.8438rem]"><input type="checkbox" checked={!!b.falzmarken} onChange={(e) => aendere({ falzmarken: e.target.checked })} />Falzmarken am linken Rand</label>
      </> : null}
      {b.typ === "anschriftfeld" ? <>
        <Segmente label="Form nach DIN 5008" wert={b.form ?? "B"} onWahl={(w) => aendere({ form: w })} className="self-start"
          werte={[{ wert: "B", text: "Form B (45 mm)" }, { wert: "A", text: "Form A (27 mm)" }]} />
        <FeldText label="Rücksendeangabe (eine Zeile)" wert={b.ruecksendung ?? ""} onWert={(w) => aendere({ ruecksendung: w })} fokus={fokus} />
        <FeldText label="Anschrift (bis 6 Zeilen)" wert={b.text ?? ""} onWert={(w) => aendere({ text: w })} fokus={fokus} mehrzeilig />
        <FeldText label="Informationsblock rechts" wert={b.rechts ?? ""} onWert={(w) => aendere({ rechts: w })} fokus={fokus} mehrzeilig />
        <label className="flex items-center gap-2 text-[0.8438rem]"><input type="checkbox" checked={b.falzmarken !== false} onChange={(e) => aendere({ falzmarken: e.target.checked })} />Falzmarken und Lochmarke</label>
      </> : null}
      {b.typ === "kopfkarte" ? <>
        <FeldText label="Name (groß)" wert={b.text ?? ""} onWert={(w) => aendere({ text: w })} fokus={fokus} />
        <FeldText label="Zeilen darunter" wert={b.untertitel ?? ""} onWert={(w) => aendere({ untertitel: w })} fokus={fokus} mehrzeilig />
        <FeldText label="Rechts (klein)" wert={b.rechts ?? ""} onWert={(w) => aendere({ rechts: w })} fokus={fokus} mehrzeilig />
      </> : null}
      {b.typ === "datenfelder" ? <>
        <Feld label="Darstellung">{(p) => <Auswahl {...p} value={b.darstellung ?? "paare"} onChange={(e) => aendere({ darstellung: e.target.value as Block["darstellung"] })}>
          <option value="paare">Bezeichnung und Wert, auch nebeneinander</option>
          <option value="befund">Wie Laborbefund (Menge rechtsbündig, Einheit eigene Spalte)</option></Auswahl>}</Feld>
        {b.darstellung === "befund"
          ? <label className="flex items-center gap-2 text-[0.8438rem]"><input type="checkbox" checked={!!b.spaltenkoepfe} onChange={(e) => aendere({ spaltenkoepfe: e.target.checked })} />Spaltenköpfe (Bestandteil, Menge, Einheit)</label>
          : <Feld label="Spalten">{(p) => <Auswahl {...p} value={b.spalten ?? 1} onChange={(e) => aendere({ spalten: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</Auswahl>}</Feld>}
      </> : null}
      {b.typ === "datenfelder" || b.typ === "unterschrift" || b.typ === "kopfkarte" ? (
        <div className="flex flex-col gap-2" role="group" aria-label="Felder">
          <span className="text-sm font-medium">{b.typ === "kopfkarte" ? "Kennzahlen" : "Felder"}</span>
          {eintraege.map((e, i) => (
            <div key={i} {...feldSort.zeile(i)} draggable={false} data-testid="feldzeile"
              className={cx("grid grid-cols-[auto_minmax(0,0.8fr)_minmax(0,1.2fr)_auto_auto] gap-1 items-center rounded-md", feldSort.ueber === i && "outline outline-2 outline-akzent")}>
              {/* nur der Griff zieht, damit Text in den Eingabefeldern markierbar bleibt */}
              <span tabIndex={0} draggable {...feldSort.griff(i, e.label || `Feld ${i + 1}`, `felder-${b.id}`)} className="cursor-grab gedaempft px-0.5"><Icon name="griff" /></span>
              <Eingabe aria-label={`Bezeichnung ${i + 1}`} value={e.label} onChange={(ev) => setzeEintrag(i, { label: ev.target.value })} />
              <FeldWert wert={e.wert} onWert={(w) => setzeEintrag(i, { wert: w })} fokus={fokus} nummer={i + 1} />
              <span className="flex flex-col">
                <button type="button" aria-label={`Feld ${i + 1} nach oben`} disabled={i === 0} onClick={() => aendere({ felder: verschiebe(eintraege, i, i - 1) })}
                  className="h-[0.9375rem] w-5 p-0 border-0 bg-transparent text-[0.6875rem] leading-none cursor-pointer gedaempft disabled:opacity-30 disabled:cursor-default">▲</button>
                <button type="button" aria-label={`Feld ${i + 1} nach unten`} disabled={i === eintraege.length - 1} onClick={() => aendere({ felder: verschiebe(eintraege, i, i + 1) })}
                  className="h-[0.9375rem] w-5 p-0 border-0 bg-transparent text-[0.6875rem] leading-none cursor-pointer gedaempft disabled:opacity-30 disabled:cursor-default">▼</button>
              </span>
              <Knopf klein variante="geist" icon="x" aria-label={`Feld ${i + 1} entfernen`} onClick={() => aendere({ felder: eintraege.filter((_, j) => j !== i) })} />
            </div>
          ))}
          <Knopf klein icon="plus" onClick={() => aendere({ felder: [...eintraege, { label: "", wert: "" }] })}>Feld hinzufügen</Knopf>
        </div>
      ) : null}
      {b.typ === "unterschrift" ? <Feld label="Text unter der Linie">{(p) => <Eingabe {...p} value={b.linie ?? ""} onChange={(e) => aendere({ linie: e.target.value })} />}</Feld> : null}
      {b.typ === "tabelle" ? (
        <Feld label="Tabelle">{(p) => <Auswahl {...p} value={b.quelle ?? ""} onChange={(e) => aendere({ quelle: e.target.value })}>
          {aufbau.tabellen.map((t) => <option key={t.quelle} value={t.quelle}>{t.name}</option>)}</Auswahl>}</Feld>
      ) : null}
      {b.typ === "leerraum" ? (
        <Feld label="Höhe (mm)">{(p) => <Eingabe {...p} inputMode="numeric" value={b.hoehe_mm ?? 6} onChange={(e) => aendere({ hoehe_mm: Number(e.target.value) || 1 })} />}</Feld>
      ) : null}

      {textartig ? <>
        <div className="flex flex-col gap-2"><span className="text-sm font-medium">Schrift</span>
          <div className="flex gap-1.5">
            <Auswahl aria-label="Schriftgröße" value={o.schrift ?? "normal"} onChange={(e) => aendereOptionen({ schrift: e.target.value as Optionen["schrift"] })}>
              <option value="klein">Klein</option><option value="normal">Normal</option><option value="gross">Groß</option>
            </Auswahl>
            <Knopf aria-label="Fett" aria-pressed={!!o.fett} className={cx("w-[2.125rem] px-0 justify-center font-bold", o.fett && "bg-akzent-weich")} onClick={() => aendereOptionen({ fett: !o.fett })}>B</Knopf>
            <Knopf aria-label="Kursiv" aria-pressed={!!o.kursiv} className={cx("w-[2.125rem] px-0 justify-center italic", o.kursiv && "bg-akzent-weich")} onClick={() => aendereOptionen({ kursiv: !o.kursiv })}>I</Knopf>
          </div>
        </div>
        {b.typ === "titel" && b.neben_logo
          ? <span className="text-[0.7812rem] gedaempft">Ausrichtung: steht rechts neben dem Logo.</span>
          : <div className="flex flex-col gap-2"><span className="text-sm font-medium">Ausrichtung</span>
            <Segmente label="Ausrichtung" wert={o.ausrichtung ?? "links"} onWahl={(w) => aendereOptionen({ ausrichtung: w })}
              werte={[{ wert: "links", text: "Links" }, { wert: "mitte", text: "Mitte" }, { wert: "rechts", text: "Rechts" }]} />
          </div>}
      </> : null}
      {textartig && b.typ !== "fusszeile" && b.typ !== "titel" ? <label className="flex items-center gap-2 text-[0.8438rem]"><input type="checkbox" checked={!!o.ueberschrift} onChange={(e) => aendereOptionen({ ueberschrift: e.target.checked })} />Bezeichnung als Überschrift drucken</label> : null}
      {["text", "datenfelder", "tabelle"].includes(b.typ) ? <label className="flex items-center gap-2 text-[0.8438rem]"><input type="checkbox" checked={!!o.ausblenden_wenn_leer} onChange={(e) => aendereOptionen({ ausblenden_wenn_leer: e.target.checked })} />Ausblenden, wenn leer</label> : null}
      {!["fusszeile", "seitenumbruch", "email", "anschriftfeld"].includes(b.typ) ? <label className="flex items-center gap-2 text-[0.8438rem]"><input type="checkbox" checked={!!o.nicht_teilen} onChange={(e) => aendereOptionen({ nicht_teilen: e.target.checked })} />Nicht über Seitenumbruch teilen</label> : null}
      {textartig && b.typ !== "fusszeile" ? <label className="flex items-center gap-2 text-[0.8438rem]"><input type="checkbox" checked={!!o.linie_oben} onChange={(e) => aendereOptionen({ linie_oben: e.target.checked })} />Linie darüber</label> : null}
      {b.typ === "text" ? (
        <Segmente label="Spalten" wert={String(o.spalten ?? 1)} onWahl={(w) => aendereOptionen({ spalten: w === "1" ? undefined : Number(w) as 2 | 3 })}
          werte={[{ wert: "1", text: "1" }, { wert: "2", text: "2" }, { wert: "3", text: "3" }]} />
      ) : null}
      {imRaster(b) ? <RasterWahl b={b} vorher={vorher} aendere={aendere} /> : null}
    </Karte>
  );
}

/** TextMitAngaben (TipTap) erst laden, wenn das Fenster aufgeht – wie components/Editor.tsx ohne Suspense */
let textMitAngaben: ComponentType<TextMitAngabenProps> | null = null;
let textMitAngabenLaden: Promise<ComponentType<TextMitAngabenProps>> | null = null;
function useTextMitAngaben() {
  const [k, setK] = useState(() => textMitAngaben);
  useEffect(() => {
    if (k) return;
    textMitAngabenLaden ??= import("@/components/TextMitAngaben").then((m) => (textMitAngaben = m.default));
    void textMitAngabenLaden.then((x) => setK(() => x));
  }, [k]);
  return k;
}

/** E-Mail der Schreiben bearbeiten wie in Word: Betreff und Text mit Angaben als Chips, Vorschau mit Testpatient */
export function EmailFenster({ art, bloecke, ausrichtung, felder, onZu, onUebernehmen }: {
  art: Art; bloecke: Block[]; ausrichtung: Ausrichtung; felder: Datenfeld[]; onZu: () => void;
  onUebernehmen: (neu: { betreff: string; text: string }) => void;
}) {
  const block = bloecke.find((b) => b.typ === "email")!;
  const [betreff, setBetreff] = useState(block.betreff ?? "");
  const [text, setText] = useState(block.text ?? "");
  const [ansicht, setAnsicht] = useState<"schreiben" | "vorschau">("schreiben");
  const ziel = useRef<AngabenZiel | null>(null);
  const Feld_ = useTextMitAngaben();
  const nachName = useMemo(() => new Map(felder.map((f) => [f.name, f])), [felder]);
  const beschrifte = (name: string): Beschriftung => {
    const f = nachName.get(name);
    return f ? { text: f.bezeichnung ?? name, titel: `{{${name}}} · ${f.beschreibung}`, unbekannt: false }
      : { text: `${name}?`, titel: `Unbekannte Angabe {{${name}}} – bitte aus der Liste einfügen`, unbekannt: true };
  };
  const geaendert = betreff !== (block.betreff ?? "") || text !== (block.text ?? "");
  const vorschauBloecke = useMemo(() => bloecke.map((b) => (b.id === block.id ? { ...b, betreff, text } : b)), [bloecke, block.id, betreff, text]);
  return (
    <Dialog offen onOffen={(o) => { if (!o) onZu(); }} titel="E-Mail bearbeiten" breite={1080}
      beschreibung="So kommt die E-Mail beim Patienten an, die PDF des Schreibens hängt an. Angaben aus der Akte rechts anklicken – sie werden beim Erstellen eingesetzt. Im Dialog „Schreiben und E-Mail“ lässt sich der Text vor dem Versand noch anpassen."
      fuss={<><Knopf onClick={onZu}>Abbrechen</Knopf>
        <Knopf variante="pri" icon="haken" disabled={!geaendert} onClick={() => onUebernehmen({ betreff, text })}>Übernehmen</Knopf></>}>
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_17rem] gap-4" data-testid="email-fenster">
        <div className="flex flex-col gap-2 min-w-0">
          <Segmente label="Ansicht der E-Mail" wert={ansicht} onWahl={setAnsicht} className="self-start"
            werte={[{ wert: "schreiben", text: "Schreiben" }, { wert: "vorschau", text: "Vorschau mit Testpatient" }]} />
          {ansicht === "schreiben" ? (
            <div className="border border-rand rounded-lg bg-white text-[#1a1a1a] shadow-sm overflow-hidden">
              <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center border-b border-rand text-[0.875rem]">
                <span className="px-3 py-2 gedaempft">An</span>
                <span className="px-3 py-2 gedaempft italic">E-Mail-Adresse aus der Akte</span>
              </div>
              <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center border-b border-rand text-[0.875rem]">
                <span className="px-3 py-2 gedaempft">Betreff</span>
                {Feld_ ? <Feld_ label="Betreff" wert={betreff} onWert={setBetreff} beschrifte={beschrifte} einzeilig className="px-3 py-2 font-medium"
                  onFokus={(z) => { ziel.current = z; }} /> : <span className="px-3 py-2"><Ladekreis groesse={12} /></span>}
              </div>
              <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center border-b border-rand text-[0.8125rem]">
                <span className="px-3 py-1.5 gedaempft">Anlage</span>
                <span className="px-3 py-1.5 flex items-center gap-1.5"><Icon name="dokument" /> PDF des Schreibens</span>
              </div>
              {/* der Text scrollt im Fenster, damit „Übernehmen“ sichtbar bleibt */}
              <div className="max-h-[48vh] overflow-y-auto">
                {Feld_ ? <Feld_ label="Text der E-Mail" wert={text} onWert={setText} beschrifte={beschrifte} autofokus minHoehe={280}
                  className="px-5 py-4 text-[0.9375rem] font-[inherit] [&_.ProseMirror]:outline-none" onFokus={(z) => { ziel.current = z; }} /> : <Laden />}
              </div>
            </div>
          ) : <EmailVorschau art={art} bloecke={vorschauBloecke} ausrichtung={ausrichtung} />}
          <span className="text-[0.75rem] gedaempft">Die E-Mail geht als reiner Text – ohne Fett oder Farben –, damit sie in jedem Postfach gleich aussieht.
            Leerzeilen und Absätze bleiben erhalten.</span>
        </div>
        <Feldeinfueger felder={felder} onWahl={(name) => { setAnsicht("schreiben"); ziel.current?.einfuegen(name); }} />
      </div>
    </Dialog>
  );
}
