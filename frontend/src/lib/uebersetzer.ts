/**
 * Übersetzt die ganze Oberfläche in die gewählte Sprache (Dreisprachigkeit der RGC, 06.12.2026). Statt jeden Text im
 * Code durch ``t()`` zu schicken, liest ein MutationObserver jeden angezeigten Text (und placeholder, title,
 * aria-label, alt) und ersetzt ihn, wenn das Wörterbuch (lib/uebersetzungen.ts) einen Eintrag hat. Der deutsche Text
 * bleibt gemerkt – zurück auf Deutsch wird er wiederhergestellt, und setzt React einen neuen Text, wird dieser übersetzt.
 *
 * Einträge mit Platzhaltern („{0} Scans hochgeladen“) gelten als Muster; der eingesetzte Teil wird, wenn möglich, selbst
 * übersetzt. Datumsangaben mit deutschen Monats- und Tagesnamen werden umgestellt.
 *
 * **Patientendaten werden nicht angefasst:** Eingabefelder, Editoren (contenteditable), Freitext-Blöcke
 * (``whitespace-pre-wrap``/``-line``) und alles unter ``translate="no"`` bzw. ``.notranslate`` bleiben, wie sie sind.
 * Übersetzt wird nur, was wörtlich (bzw. als Muster) im Wörterbuch der Oberfläche steht.
 */
import { UEBERSETZUNGEN } from "@/lib/uebersetzungen";

export type Ziel = "en" | "lv";
type Eintrag = { en: string; lv: string };

const normal = (s: string) => s.replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------- Wörterbuch vorbereiten
const WOERTER = new Map<string, Eintrag>();
type Muster = { re: RegExp; kern: string; eintrag: Eintrag; laenge: number };
const MUSTER: Muster[] = [];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

for (const [de, e] of Object.entries(UEBERSETZUNGEN)) {
  const k = normal(de);
  if (/\{\d+\}/.test(k)) {
    const teile = k.split(/\{\d+\}/);
    const nummern = [...k.matchAll(/\{(\d+)\}/g)].map((m) => m[1]);
    let quelle = "^";
    teile.forEach((t, i) => {
      quelle += escape(t);
      if (i < nummern.length) quelle += `(?<p${nummern[i]}>.+?)`;
    });
    quelle += "$";
    const kern = teile.reduce((a, b) => (b.trim().length > a.trim().length ? b : a), "").trim();
    MUSTER.push({ re: new RegExp(quelle, "s"), kern, eintrag: e, laenge: teile.join("").length });
  } else {
    WOERTER.set(k, e);
  }
}
// längere Muster zuerst – das spezifischere gewinnt
MUSTER.sort((a, b) => b.laenge - a.laenge);

// ---------------------------------------------------------------- Datum
const MONATE: Record<string, [string, string]> = {
  Januar: ["January", "janvāris"], Februar: ["February", "februāris"], März: ["March", "marts"],
  April: ["April", "aprīlis"], Mai: ["May", "maijs"], Juni: ["June", "jūnijs"], Juli: ["July", "jūlijs"],
  August: ["August", "augusts"], September: ["September", "septembris"], Oktober: ["October", "oktobris"],
  November: ["November", "novembris"], Dezember: ["December", "decembris"],
  "Jan.": ["Jan", "janv."], "Feb.": ["Feb", "febr."], "Mär.": ["Mar", "marts"], "Apr.": ["Apr", "apr."],
  "Jun.": ["Jun", "jūn."], "Jul.": ["Jul", "jūl."], "Aug.": ["Aug", "aug."], "Sept.": ["Sep", "sept."],
  "Sep.": ["Sep", "sept."], "Okt.": ["Oct", "okt."], "Nov.": ["Nov", "nov."], "Dez.": ["Dec", "dec."],
};
const TAGE: Record<string, [string, string]> = {
  Montag: ["Monday", "pirmdiena"], Dienstag: ["Tuesday", "otrdiena"], Mittwoch: ["Wednesday", "trešdiena"],
  Donnerstag: ["Thursday", "ceturtdiena"], Freitag: ["Friday", "piektdiena"], Samstag: ["Saturday", "sestdiena"],
  Sonntag: ["Sunday", "svētdiena"],
  "Mo.": ["Mon", "P"], "Di.": ["Tue", "O"], "Mi.": ["Wed", "T"], "Do.": ["Thu", "C"], "Fr.": ["Fri", "Pk"],
  "Sa.": ["Sat", "S"], "So.": ["Sun", "Sv"],
  Mo: ["Mon", "P"], Di: ["Tue", "O"], Mi: ["Wed", "T"], Do: ["Thu", "C"], Fr: ["Fri", "Pk"], Sa: ["Sat", "S"], So: ["Sun", "Sv"],
};
const DATUMSWORT = new RegExp(`(${[...Object.keys(MONATE), ...Object.keys(TAGE)].sort((a, b) => b.length - a.length)
  .map(escape).join("|")})(?![\\wäöü])`, "g");
const NUR_DATUM = new RegExp(`^(?:[\\d.,:/–\\-\\s]|Uhr|${[...Object.keys(MONATE), ...Object.keys(TAGE)].map(escape).join("|")})+$`);

function datum(text: string, z: Ziel): string | null {
  if (!NUR_DATUM.test(text)) return null;
  const i = z === "en" ? 0 : 1;
  const aus = text.replace(DATUMSWORT, (w) => (MONATE[w] ?? TAGE[w])[i])
    .replace(/\s*Uhr\b/g, "").trim();
  return aus === text || !aus ? null : aus;
}

// ---------------------------------------------------------------- Übersetzen
export function uebersetzeText(roh: string, z: Ziel, tiefe = 0): string | null {
  const text = normal(roh);
  if (!text || !/[A-Za-zÄÖÜäöüß]/.test(text)) return null;
  const e = WOERTER.get(text);
  if (e) return e[z];
  for (const m of MUSTER) {
    if (m.kern && !text.includes(m.kern)) continue;
    const treffer = m.re.exec(text);
    if (!treffer) continue;
    const g = treffer.groups ?? {};
    // Sehr allgemeine Muster („von {0}“, „{0} am {1}“) nur, wenn ein Wert eine Zahl enthält oder alle Werte selbst
    // übersetzbar sind – sonst würde Freitext („Zustand nach OP am Knie“) halb übersetzt
    if (m.laenge < 7) {
      const werte = Object.values(g);
      if (!werte.some((w) => /\d/.test(w))
          && !werte.every((w) => !/[A-Za-zÄÖÜäöüß]/.test(w) || (tiefe < 2 && uebersetzeText(w, z, tiefe + 1) != null))) continue;
    }
    return m.eintrag[z].replace(/\{(\d+)\}/g, (_, n) => {
      const wert = g[`p${n}`] ?? "";
      // GROSS geschriebene Werte sind Kennwörter (z. B. ein Bestätigungswort zum Eintippen) – bleiben, wie sie sind
      if (tiefe >= 2 || !/[a-zäöü]/.test(wert)) return wert;
      return uebersetzeText(wert, z, tiefe + 1) ?? wert;
    });
  }
  const d = datum(text, z);
  if (d) return d;
  // „Text:“ / „Text …“ / „(Text)“ – Satzzeichen am Rand abtrennen
  const rand = /^([(„"“»–—,;:.·…\s]*)(.*?)([):.…,;»"“!?–—·\s]*)$/s.exec(text);
  if (rand && (rand[1] || rand[3]) && rand[2] && tiefe < 2) {
    const kern = uebersetzeText(rand[2], z, tiefe + 1);
    if (kern) return rand[1] + kern + rand[3];
  }
  return null;
}

/** Übersetzung mit dem Leerraum am Rand des Originals */
function mitRand(orig: string, z: Ziel | null): string {
  if (!z) return orig;
  const u = uebersetzeText(orig, z);
  if (u == null) return orig;
  const vorne = /^\s*/.exec(orig)![0];
  const hinten = /\s*$/.exec(orig)![0];
  return vorne + u + hinten;
}

// ---------------------------------------------------------------- DOM
const ATTRIBUTE = ["placeholder", "title", "aria-label", "alt", "aria-description", "data-tip"];
const AUSGENOMMEN = "[contenteditable=''],[contenteditable='true'],textarea,script,style,code,pre,[translate='no'],"
  + ".notranslate,[data-keine-uebersetzung],.whitespace-pre-wrap,.whitespace-pre-line,.ProseMirror,.richtext";

type Stand = { orig: string; gezeigt: string };
const texte = new WeakMap<Text, Stand>();
const attribute = new WeakMap<Element, Map<string, Stand>>();
let ziel: Ziel | null = null;
let beobachter: MutationObserver | null = null;

function ausgenommen(el: Element | null): boolean {
  return !el || !!el.closest(AUSGENOMMEN);
}

function textKnoten(n: Text) {
  const wert = n.nodeValue ?? "";
  let s = texte.get(n);
  if (s && wert === s.gezeigt) {
    // unverändert – nur neu rechnen, wenn die Sprache gewechselt hat (dann ruft alles() mit erzwingen)
  } else {
    s = { orig: wert, gezeigt: wert };
    texte.set(n, s);
  }
  if (ausgenommen(n.parentElement)) {
    if (s.gezeigt !== s.orig) { n.nodeValue = s.orig; s.gezeigt = s.orig; }
    return;
  }
  const neu = mitRand(s.orig, ziel);
  if (neu !== s.gezeigt || neu !== wert) { s.gezeigt = neu; if (n.nodeValue !== neu) n.nodeValue = neu; }
}

function attributeVon(el: Element) {
  let karte = attribute.get(el);
  for (const a of ATTRIBUTE) {
    const wert = el.getAttribute(a);
    if (wert == null) continue;
    if (!karte) { karte = new Map(); attribute.set(el, karte); }
    let s = karte.get(a);
    if (!s || wert !== s.gezeigt) { s = { orig: wert, gezeigt: wert }; karte.set(a, s); }
    const neu = el.closest("[translate='no'],.notranslate,[data-keine-uebersetzung]") ? s.orig : mitRand(s.orig, ziel);
    if (neu !== wert) { s.gezeigt = neu; el.setAttribute(a, neu); } else s.gezeigt = neu;
  }
}

function baum(wurzel: Node) {
  if (wurzel.nodeType === Node.TEXT_NODE) { textKnoten(wurzel as Text); return; }
  if (wurzel.nodeType !== Node.ELEMENT_NODE && wurzel.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  if (wurzel.nodeType === Node.ELEMENT_NODE) attributeVon(wurzel as Element);
  const gang = document.createTreeWalker(wurzel, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = gang.nextNode(); n; n = gang.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) textKnoten(n as Text);
    else attributeVon(n as Element);
  }
}

function alles() {
  baum(document.body);
  const titel = document.querySelector("title");
  if (titel) baum(titel);
}

/** Einträge aus der Datenbank ergänzen (Auswahllisten, 06.12.2026): ``{"Telefon (angerufen)": {en, lv}}``. Gepflegte
 *  Übersetzungen gehen dem mitgelieferten Wörterbuch vor; fehlt eine Sprache, gilt dort der Eintrag des Wörterbuchs
 *  bzw. der deutsche Text. */
const ERGAENZT = new Map<string, Eintrag | undefined>();
export function ergaenzeWoerter(eintraege: Record<string, { en?: string; lv?: string }>) {
  let geaendert = false;
  for (const [de, e] of Object.entries(eintraege)) {
    const k = normal(de);
    if (!k) continue;
    if (!ERGAENZT.has(k)) ERGAENZT.set(k, WOERTER.get(k));  // mitgelieferten Eintrag merken
    const basis = ERGAENZT.get(k);
    const neu = { en: e.en || basis?.en || de, lv: e.lv || basis?.lv || de };
    const alt = WOERTER.get(k);
    if (alt?.en === neu.en && alt?.lv === neu.lv) continue;
    WOERTER.set(k, neu);
    geaendert = true;
  }
  if (geaendert && ziel && typeof document !== "undefined") alles();
}

/** Sprache der Oberfläche setzen; ``null`` = Deutsch (Original wiederherstellen) */
export function setzeSprache(z: Ziel | null) {
  if (z === ziel && beobachter) return;
  ziel = z;
  if (typeof document === "undefined") return;
  if (!beobachter) {
    beobachter = new MutationObserver((liste) => {
      if (!ziel && !liste.length) return;
      for (const m of liste) {
        if (m.type === "characterData") textKnoten(m.target as Text);
        else if (m.type === "attributes") attributeVon(m.target as Element);
        else m.addedNodes.forEach(baum);
      }
    });
    beobachter.observe(document.documentElement, {
      subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTE,
    });
    patcheDialoge();
  }
  alles();
}

/** window.confirm/alert/prompt zeigen den Text ebenfalls in der Sprache */
function patcheDialoge() {
  const w = window as unknown as Record<string, (text?: string, ...r: unknown[]) => unknown>;
  for (const name of ["confirm", "alert", "prompt"]) {
    const alt = w[name].bind(window);
    w[name] = (text?: string, ...r: unknown[]) => alt(text && ziel ? mitRand(String(text), ziel) : text, ...r);
  }
}
