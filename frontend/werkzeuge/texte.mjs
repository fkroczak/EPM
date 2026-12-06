/**
 * Sammelt alle sichtbaren deutschen Texte der Oberfläche aus dem Quellcode (Dreisprachigkeit der RGC) und prüft, ob das
 * Wörterbuch (src/lib/uebersetzungen.ts) für jeden einen englischen und lettischen Eintrag hat.
 *
 *   node werkzeuge/texte.mjs            → prüfen; Exitcode 1, wenn etwas fehlt (läuft in „npm run build“)
 *   node werkzeuge/texte.mjs --liste    → fehlende Texte als JSON auf stdout (zum Ergänzen)
 *   node werkzeuge/texte.mjs --alle     → alle gefundenen Texte als JSON
 *
 * Gesammelt werden JSX-Texte, Texte in Attributen (placeholder, title, aria-label, label …) und Zeichenketten, die wie
 * Sätze oder Beschriftungen aussehen. Template-Strings mit ``${…}`` werden zu Mustern mit ``{0}``, ``{1}`` … – so steht
 * es auch im Wörterbuch. Was kein Oberflächentext ist (Klassen, Pfade, Schlüssel), filtern die Regeln unten; einzelne
 * Ausnahmen stehen in AUSNAHMEN. Eine Zeile mit „// i18n-ignore“ wird übersprungen.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const WURZEL = new URL("..", import.meta.url).pathname;
const SRC = join(WURZEL, "src");

// Dateien ohne Oberflächentexte
const OHNE = [/\/lib\/uebersetzungen\.ts$/, /\/lib\/typen\.ts$/, /\.d\.ts$/, /\/lib\/sprache\.tsx$/, /\/lib\/uebersetzer\.ts$/, /\/lib\/labor\.ts$/];

// Aufrufe, deren Argumente keine Oberflächentexte sind
const KEINE_TEXTE_IN = new Set(["api", "fetch", "cx", "clsx", "require", "import", "querySelector", "querySelectorAll",
  "getAttribute", "setAttribute", "addEventListener", "removeEventListener", "toLocaleDateString", "toLocaleTimeString",
  "toLocaleString", "Intl.DateTimeFormat", "Intl.NumberFormat", "localStorage.getItem", "localStorage.setItem",
  "sessionStorage.getItem", "sessionStorage.setItem", "console.log", "console.warn", "console.error", "navigate",
  "startsWith", "endsWith", "includes", "split", "replace", "replaceAll", "match", "test", "indexOf", "RegExp", "get",
  "set", "has", "delete", "append", "createElement", "matchMedia", "useQuery", "invalidateQueries", "getElementById",
  "closest", "matches", "postMessage", "open", "encodeURIComponent", "useSuchParam", "searchParams.get", "Error"]);

// Attribute, deren Wert nie Text ist
const KEINE_TEXT_ATTRIBUTE = new Set(["className", "class", "id", "key", "type", "name", "href", "to", "src", "role",
  "data-testid", "variante", "groesse", "icon", "autoComplete", "inputMode", "accept", "method", "target", "rel",
  "htmlFor", "form", "pattern", "lang", "dir", "style", "value", "defaultValue", "step", "min", "max", "ausrichtung",
  "farbe", "ton", "breite", "wert", "feld", "pfad", "schluessel", "art", "modus", "sprache", "enterKeyHint", "capture",
  "viewBox", "d", "fill", "stroke", "xmlns", "transform", "points", "preserveAspectRatio", "fillRule", "clipRule",
  "strokeLinecap", "strokeLinejoin", "strokeWidth", "loading", "decoding", "download", "spellCheck", "autoCapitalize",
  "seite", "bereich", "kennung", "ziel", "anker", "ansicht", "reiter", "sortierung", "richtung"]);

const AUSNAHMEN = new Set(["EPM", "DSKM", "RGC", "PDF", "CSV", "JSON", "OK", "ID", "IBAN", "BIC", "E-Mail", "PIN", "OCR",
  "Regeneration Clinic", "…", "—", "–", "·", "/", "+", "-", "×", "✓", "?", "!", ":", "%",
  // Suchwörter, die nur intern zum Filtern dienen
  "präparat medikament vitamine lipide glucose aminosäuren spurenelemente katheterblock",
  "Teduglutid SMOFKabiven Port-Katheter", "zur_pruefung,teilweise"]);

function dateien(ordner) {
  const aus = [];
  for (const n of readdirSync(ordner)) {
    const p = join(ordner, n);
    if (statSync(p).isDirectory()) aus.push(...dateien(p));
    else if (/\.(tsx?|mjs)$/.test(n) && !OHNE.some((r) => r.test(p))) aus.push(p);
  }
  return aus;
}

export const normal = (s) => s.replace(/\s+/g, " ").trim();

/** Sieht die Zeichenkette wie ein Text für Menschen aus (kein Code)? */
function istText(s, imJsx) {
  const t = normal(s);
  if (!t || AUSNAHMEN.has(t)) return false;
  if (!/[A-Za-zÄÖÜäöüß]/.test(t)) return false;
  if (/^[a-z0-9_.:/#?&=@\-[\]{}()*+]+$/.test(t) && !/^[a-zäöüß]+$/.test(t)) return false; // Pfade, Schlüssel, Selektoren
  if (/^\.[a-z0-9]+,/.test(t) || /^[a-z]+\/[a-z*+.-]+(,|$)/.test(t)) return false; // accept-Listen, MIME-Typen
  if (/^(https?:|mailto:|tel:|\/|\.\/|#|data:|blob:)/.test(t)) return false;
  if (/^[\w-]+\/[\w./-]*$/.test(t)) return false; // api/pfad/
  if (/^[A-Z0-9_]+$/.test(t) && t.length <= 6) return false; // Kürzel
  if (/^\{\d+\}([ .,:/\-–·]*\{\d+\})*$/.test(t)) return false; // nur Platzhalter
  if (/^[a-z][a-zA-Z0-9_]*$/.test(t) && imJsx !== "jsx") return false; // Bezeichner, Schlüssel
  if (/[āēīūķļņšžčģ]/i.test(t)) return false; // schon lettisch
  if (/^[MLHVCZ{}\d,.\s]+$/.test(t)) return false; // SVG-Pfade
  if (/^[a-z][a-z0-9-]*(\s+[a-z0-9:[\]\/._%#()-]+)+$/.test(t) && /[-:[\]]/.test(t)) return false; // Tailwind-Klassen
  if (/^[a-z0-9_-]+(\s[a-z0-9_-]+)*$/.test(t) && !imJsx && !/[äöüß]/.test(t)) return false; // kleine Wortlisten/Klassen
  if (/^\d[\d.,:\s-]*[a-zA-Z%]{0,3}$/.test(t)) return false; // Zahlen, Maße
  if (/^(@\/|<|epm\.|sudo |chgrp |chmod |werkzeuge\/|grid |M0 0 )/.test(t)) return false; // Importe, HTML, Speicher-Schlüssel, Befehle
  if (t.includes("{{") || /^(Absender|Patient|Schreiben)\.[\wÄÖÜäöüß]+$/.test(t)) return false; // Platzhalter der Vorlagen
  if (/\/:\w/.test(t) && !/\s/.test(t)) return false; // Routen
  if (/^[A-Z][A-Z0-9_]+$/.test(t)) return false; // Umgebungsvariablen, Kennwörter
  if (/^\((min|max)-|^(hsl|calc|minmax)\(|;(codecs|charset)=|^[\w-]+(;[\w-]+){3,}$|^\w+:\d+[KMG]$/.test(t)) return false; // CSS, MIME, CSV-Kopf
  if (/^[\wÄÖÜäöüß{}-]+\.(pdf|csv|eml|txt|zip)$/.test(t)) return false; // Dateinamen zum Herunterladen
  if (/^(\{\d+\}\s*)?[A-Za-z]{1,3}$/.test(t) && !/^(Ja|Nein|Neu|Von|Bis|Am|Um|Tag|Uhr|und|oder)$/.test(t)) return false;
  return true;
}

function aufrufName(n) {
  const e = n.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) {
    const links = ts.isIdentifier(e.expression) ? e.expression.text + "." : "";
    return [links + e.name.text, e.name.text];
  }
  return "";
}

function imVerbotenemAufruf(n) {
  for (let p = n.parent; p; p = p.parent) {
    if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
      const namen = [].concat(aufrufName(p));
      if (namen.some((x) => KEINE_TEXTE_IN.has(x))) return true;
      return false; // nur der direkte Aufruf zählt
    }
    if (ts.isJsxAttribute(p) || ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isReturnStatement(p)
        || ts.isBlock(p) || ts.isArrowFunction(p)) return false;
  }
  return false;
}

function attributName(n) {
  for (let p = n.parent; p; p = p.parent) {
    if (ts.isJsxAttribute(p)) return p.name.getText();
    if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p) || ts.isBlock(p)) return null;
  }
  return null;
}

function istVergleichOderSchluessel(n) {
  const p = n.parent;
  if (!p) return false;
  if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(p.operatorToken.kind)) return true;
  if (ts.isPropertyAssignment(p) && p.name === n) return true;
  if (ts.isElementAccessExpression(p) && p.argumentExpression === n) return true;
  if (ts.isCaseClause(p)) return true;
  if (ts.isArrayLiteralExpression(p) && ts.isPropertyAssignment(p.parent)
    && ["queryKey", "mutationKey"].includes(p.parent.name.getText())) return true;
  if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p)) return true;
  if (ts.isLiteralTypeNode(p)) return true;
  if (ts.isPropertyAssignment(p) && ["queryKey", "pfad", "url", "key", "className", "feld", "variante", "art", "wert",
    "typ", "id", "schluessel", "farbe", "ton", "icon", "methode", "method"].includes(p.name.getText?.() ?? "")) return true;
  return false;
}

function vorlageZuMuster(n) {
  // `a ${x} b ${y}` → "a {0} b {1}"
  let s = n.head.text;
  n.templateSpans.forEach((sp, i) => { s += `{${i}}` + sp.literal.text; });
  return s;
}

export function sammeln() {
  const funde = new Map(); // Text → [Fundstellen]
  const merke = (text, datei, quelle, imJsx) => {
    const t = normal(text);
    if (!istText(t, imJsx)) return;
    const zeile = quelle.getLineAndCharacterOfPosition(0);
    void zeile;
    if (!funde.has(t)) funde.set(t, []);
    funde.get(t).push(datei);
  };
  for (const datei of dateien(SRC)) {
    const code = readFileSync(datei, "utf8");
    const zeilen = code.split("\n");
    const quelle = ts.createSourceFile(datei, code, ts.ScriptTarget.Latest, true,
      datei.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const rel = relative(WURZEL, datei);
    const ignoriert = (n) => {
      const z = quelle.getLineAndCharacterOfPosition(n.getStart()).line;
      return /i18n-ignore/.test(zeilen[z] ?? "") || /i18n-ignore-next/.test(zeilen[z - 1] ?? "");
    };
    const besuch = (n) => {
      if (ts.isJsxText(n)) {
        if (!ignoriert(n)) merke(n.text, rel, quelle, "jsx");
      } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n)) {
        if (ignoriert(n) || istVergleichOderSchluessel(n) || imVerbotenemAufruf(n)) return;
        const attr = attributName(n);
        if (attr && KEINE_TEXT_ATTRIBUTE.has(attr)) return;
        if (ts.isJsxAttribute(n.parent) && attr && !KEINE_TEXT_ATTRIBUTE.has(attr)) {
          // direkt als Attributwert: placeholder="…", title="…", label="…"
          merke(n.text, rel, quelle, true);
          return;
        }
        const text = ts.isTemplateExpression(n) ? vorlageZuMuster(n) : n.text;
        merke(text, rel, quelle, false);
        if (ts.isTemplateExpression(n)) ts.forEachChild(n, besuch);
        return;
      }
      ts.forEachChild(n, besuch);
    };
    besuch(quelle);
  }
  return funde;
}

export async function woerterbuch() {
  const code = readFileSync(join(SRC, "lib/uebersetzungen.ts"), "utf8");
  const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
  return mod.UEBERSETZUNGEN;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const funde = sammeln();
  const wb = await woerterbuch();
  // wie im Browser (lib/uebersetzer.ts): Satzzeichen und Anführungszeichen am Rand zählen nicht
  const kern = (t) => { const m = /^([(„"“»–—,;:.·…\s]*)(.*?)([):.…,;»"“!?–—·\s]*)$/s.exec(t); return m && m[2] ? m[2] : t; };
  const da = (t) => (wb[t]?.en && wb[t]?.lv) || (wb[kern(t)]?.en && wb[kern(t)]?.lv);
  const fehlend = [...funde.keys()].filter((t) => !da(t)).sort();
  if (process.argv.includes("--alle")) {
    console.log(JSON.stringify(Object.fromEntries([...funde].map(([t, d]) => [t, [...new Set(d)]])), null, 1));
  } else if (process.argv.includes("--liste")) {
    console.log(JSON.stringify(Object.fromEntries(fehlend.map((t) => [t, [...new Set(funde.get(t))].join(", ")])), null, 1));
  } else if (fehlend.length) {
    console.error(`${fehlend.length} Oberflächentexte ohne Übersetzung (Englisch/Lettisch) in src/lib/uebersetzungen.ts:`);
    for (const t of fehlend.slice(0, 40)) console.error(`  „${t}“  (${[...new Set(funde.get(t))].join(", ")})`);
    if (fehlend.length > 40) console.error(`  … und ${fehlend.length - 40} weitere (node werkzeuge/texte.mjs --liste)`);
    process.exit(1);
  } else {
    console.log(`Übersetzungen vollständig: ${funde.size} Oberflächentexte in Deutsch, Englisch und Lettisch.`);
  }
}
