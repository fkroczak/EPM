/**
 * Freitext mit der lokalen KI übersetzen (Dreisprachigkeit der RGC, 06.12.2026). Unter Notizen, Kontakten, Befunden und
 * Briefen erscheint – nur in der RGC und nur, wenn der Text nicht schon in der gewählten Sprache ist – ein kleiner Knopf
 * „Übersetzen (KI)“. Übersetzt wird ausschließlich vom KI-Modell auf dem eigenen Server (``/api/ki/uebersetzungen/``),
 * nie von einem Dienst außerhalb. Das Original bleibt stehen und ist maßgeblich; die Übersetzung steht darunter mit dem
 * Hinweis „maschinell übersetzt“. Schon vorhandene Übersetzungen werden beim Anzeigen gesammelt nachgeschaut (eine
 * Anfrage für alle Texte einer Seite) und gleich gezeigt.
 *
 * **Automatisch** (Ziel: die Sprachbarriere entfällt, 06.12.2026): Ist ein Freitext erkennbar Deutsch, Englisch oder
 * Lettisch, aber nicht in der Sprache der Person, und nicht länger als ``AUTOMATISCH_BIS`` Zeichen, wird er ohne Klick
 * übersetzt – einmal je Text und Sprache, danach sehen ihn alle sofort. Lange Scans bleiben beim Knopf (sie belegen
 * die KI auf der CPU minutenlang).
 *
 * Ausgangssprache (auch Polnisch, Tschechisch …): erkennt das Modell; daneben steht sie mit einer Auswahl zum Ändern –
 * eine andere Wahl übersetzt neu mit dieser Vorgabe. Bei Dokumenten (``sprachwahl``) lässt sie sich schon vorher wählen.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { MEHRSPRACHIGE_FIRMA } from "@/lib/sprache";
import type { Sprache } from "@/lib/sprache";
import { cx } from "@/components/ui/basis";

type Ergebnis = {
  text: string;
  status: "keine" | "wartet" | "laeuft" | "fertig" | "fehler";
  quelle?: string;
  erkannt?: string;
  schritt?: string;
  uebersetzung?: string;
  pruefung?: { neue_werte?: string[]; offene_stellen?: number };
  fehler?: string;
};

/** Grobe Spracherkennung: lettische Sonderzeichen, deutsche Umlaute bzw. häufige Wörter */
export function spracheVon(text: string): Sprache | null {
  // nur die Längenstriche und ķ ļ ņ ģ sind eindeutig lettisch – š ž č hat auch Tschechisch, Slowakisch, Litauisch …
  if (/[āēīūķļņģ]/i.test(text)) return "lv";
  if (/[ąęłńśźżćőűřůěťďĺľŕ]/i.test(text) || /[а-яё]/i.test(text)) return null;
  const w = ` ${text.toLowerCase().replace(/[^a-zäöüß]+/g, " ")} `;
  const zaehle = (liste: string[]) => liste.reduce((n, x) => n + (w.includes(` ${x} `) ? 1 : 0), 0);
  const de = (/[äöüß]/i.test(text) ? 2 : 0) + zaehle(["und", "der", "die", "das", "nicht", "mit", "ist", "bei", "seit", "ein", "eine", "wird", "auf", "zu"]);
  const en = zaehle(["the", "and", "with", "is", "of", "not", "since", "was", "for", "on", "to", "a"]);
  if (de === 0 && en === 0) return null;
  return de >= en ? "de" : "en";
}

/** Text aus gespeichertem HTML – Absätze und Zeilenumbrüche bleiben erhalten */
export function textAusHtml(html: string): string {
  const roh = html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|li|h\d|div|tr)>/gi, "\n");
  const d = new DOMParser().parseFromString(roh, "text/html");
  return (d.body.textContent ?? "").split("\n").map((z) => z.replace(/[ \t ]+/g, " ").trim()).join("\n")
    .replace(/\n{3,}/g, "\n\n").trim();
}

// ------------------------------------------------------------------ gesammelt nachschauen (eine Anfrage je Seite)
/** Ausgangssprachen wie im Backend (ki.uebersetzung.QUELLEN); Namen zeigt der Browser in der Sprache der Oberfläche */
const QUELLEN = ["de", "en", "lv", "lt", "et", "pl", "cs", "sk", "ru", "uk", "be", "fr", "it", "es", "pt", "nl", "da", "sv",
  "no", "fi", "hu", "ro", "bg", "hr", "sr", "sl", "el", "tr", "ar", "fa", "he", "zh", "ja", "ko", "hi", "vi", "la"];

function sprachname(code: string, ui: Sprache): string {
  try {
    const n = new Intl.DisplayNames([ui], { type: "language" }).of(code);
    return n ? n[0].toUpperCase() + n.slice(1) : code;
  } catch {
    return code;
  }
}

const AUTOMATISCH_BIS = 4000;

type Wartend = { text: string; aufloesen: (e: Ergebnis) => void; ablehnen: (f: unknown) => void };
const sammlung = new Map<string, Wartend[]>();
let zeitgeber: ReturnType<typeof setTimeout> | null = null;

function abschicken() {
  zeitgeber = null;
  for (const [art, liste] of sammlung) {
    sammlung.delete(art);
    const [ziel, quelle, auto, bereich] = art.split("|");
    for (let i = 0; i < liste.length; i += 50) {
      const teil = liste.slice(i, i + 50);
      api<{ ergebnisse: Ergebnis[] }>("ki/uebersetzungen/", { body: { ziel, quelle, automatisch: auto === "1", bereich, texte: teil.map((w) => w.text) } })
        .then((r) => teil.forEach((w, j) => w.aufloesen(r.ergebnisse[j] ?? { text: w.text, status: "keine" })))
        .catch((f) => teil.forEach((w) => w.ablehnen(f)));
    }
  }
}

function nachschauen(text: string, ziel: Sprache, quelle: string, automatisch: boolean, bereich: string): Promise<Ergebnis> {
  return new Promise((aufloesen, ablehnen) => {
    const art = `${ziel}|${quelle}|${automatisch ? "1" : ""}|${bereich}`;
    const liste = sammlung.get(art) ?? [];
    liste.push({ text, aufloesen, ablehnen });
    sammlung.set(art, liste);
    zeitgeber ??= setTimeout(abschicken, 40);
  });
}

// i18n-ignore-next – Name der Zielsprache in ihr selbst
const ZIELNAME: Record<Sprache, string> = { de: "Deutsch", en: "English", lv: "Latviešu" };

/** Knopf und Übersetzung unter einem Freitext. ``text`` ist Klartext (aus HTML: ``textAusHtml``). */
export function KiUebersetzung({ text, className, sprachwahl = false, bereich = "eintraege" }: {
  text: string; className?: string; sprachwahl?: boolean; bereich?: "eintraege" | "hilfe";
}) {
  const { ich } = useAuth();
  const qc = useQueryClient();
  const ziel: Sprache = ich?.sprache === "en" || ich?.sprache === "lv" ? ich.sprache : "de";
  const inhalt = text.trim().slice(0, 200000);
  const vermutet = inhalt ? spracheVon(inhalt) : null;
  // abschaltbar je Bereich und Zielsprache (Administration › KI › Übersetzung, 07.12.2026); ohne Angabe: an
  const erlaubt = ich?.uebersetzung ? ich.uebersetzung[bereich].includes(ziel) : true;
  const aktiv = ich?.firma === MEHRSPRACHIGE_FIRMA && erlaubt && inhalt.length >= 3 && vermutet !== ziel;
  const automatisch = !sprachwahl && vermutet !== null && inhalt.length <= AUTOMATISCH_BIS;
  const [quelle, setQuelle] = useState("");  // leer = vom Modell erkennen lassen
  const [laedt, setLaedt] = useState(false);
  const [fehler, setFehler] = useState("");
  const schluessel = ["ki-uebersetzung", ziel, quelle, inhalt];
  const q = useQuery({
    queryKey: schluessel,
    queryFn: () => nachschauen(inhalt, ziel, quelle, automatisch && !quelle, bereich),
    enabled: aktiv,
    staleTime: Infinity,
    retry: false,
    refetchInterval: (abfrage) => (["wartet", "laeuft"].includes(abfrage.state.data?.status ?? "") ? 3000 : false),
  });
  if (!aktiv) return null;
  const e = q.data;
  const anfordern = async (mitQuelle = quelle) => {
    setLaedt(true);
    setFehler("");
    try {
      const r = await api<{ ergebnisse: Ergebnis[] }>("ki/uebersetzungen/",
        { body: { ziel, quelle: mitQuelle, texte: [inhalt], neu: true, bereich } });
      qc.setQueryData(["ki-uebersetzung", ziel, mitQuelle, inhalt], r.ergebnisse[0]);
    } catch (f) {
      setFehler(f instanceof Error ? f.message : "Übersetzen nicht möglich.");
    } finally {
      setLaedt(false);
    }
  };
  const knopf = "inline-flex items-center gap-1 p-0 border-0 bg-transparent text-xs text-akzent cursor-pointer hover:underline disabled:opacity-60";
  // Beschriftungen auf Deutsch – das Wörterbuch der Oberfläche übersetzt sie; nur die Übersetzung selbst und die
  // Sprachnamen (vom Browser schon in der Sprache der Oberfläche) sind davon ausgenommen
  const wahl = (
    <select aria-label="Ausgangssprache" value={quelle} disabled={laedt}
      className="text-[0.6875rem] border border-rand rounded bg-transparent px-1 py-0 max-w-[11rem]"
      onChange={(ev) => {
        setQuelle(ev.target.value);
        if (e?.status === "fertig" || e?.status === "fehler") void anfordern(ev.target.value);
      }}>
      <option value="">{e?.erkannt ? `${sprachname(e.erkannt, ziel)} (erkannt)` : "automatisch erkennen"}</option>
      {QUELLEN.filter((c) => c !== ziel).map((c) => <option key={c} value={c}>{sprachname(c, ziel)}</option>)}
    </select>
  );
  const aus = <><span>·</span><span>Ausgangssprache</span>{wahl}</>;
  return (
    <div className={cx("mt-1", className)} data-testid="ki-uebersetzung">
      {e?.status === "fertig" ? (
        <div className="rounded-md border border-dashed border-rand bg-grund px-2.5 py-1.5">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[0.6875rem] gedaempft mb-0.5">
            <span aria-hidden="true">🌐</span><span>Maschinell übersetzt (lokale KI) – maßgeblich ist das Original</span>
            {aus}
            {e.pruefung?.neue_werte?.length ? (
              <span className="text-warn"><span>Bitte prüfen, nicht im Original:</span>{" "}
                <span data-keine-uebersetzung="">{e.pruefung.neue_werte.join(", ")}</span></span>
            ) : null}
          </div>
          <div className="text-sm whitespace-pre-line break-words" lang={ziel} data-keine-uebersetzung="">{e.uebersetzung}</div>
        </div>
      ) : e?.status === "wartet" || e?.status === "laeuft" ? (
        <span className="inline-flex gap-1.5 text-xs gedaempft">
          <span aria-hidden="true">🌐</span><span>Wird von der lokalen KI übersetzt …</span>
          {e.schritt ? <span>{e.schritt}</span> : null}
        </span>
      ) : (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <button type="button" className={knopf} disabled={laedt || q.isLoading} onClick={() => void anfordern()}
            title="Mit dem KI-Modell auf dem eigenen Server übersetzen – die Daten verlassen den Server nicht">
            <span aria-hidden="true">🌐</span><span>Übersetzen (KI)</span><span aria-hidden="true">→</span>
            <span data-keine-uebersetzung="">{ZIELNAME[ziel]}</span>
          </button>
          {sprachwahl || quelle || e?.status === "fehler" ? <span className="inline-flex items-center gap-1.5 text-[0.6875rem] gedaempft">{aus}</span> : null}
        </span>
      )}
      {e?.status === "fehler" ? <span className="block text-xs text-fehler">{e.fehler}</span> : null}
      {fehler ? <span className="block text-xs text-fehler">{fehler}</span> : null}
    </div>
  );
}
