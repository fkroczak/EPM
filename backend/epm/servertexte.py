"""Texte, die das Backend selbst in die Oberfläche schickt (Dreisprachigkeit der RGC, 06.12.2026): Fehlermeldungen,
Bezeichnungen der Auswahlen (``TextChoices``) und Angaben wie ``{"fehler": …}``, ``{"titel": …}``.

Die Oberfläche übersetzt alles, was sie anzeigt, über ihr Wörterbuch (``frontend/src/lib/uebersetzungen.ts``) – also
auch diese Texte. ``epm.test_servertexte`` prüft, dass jeder hier gefundene Text dort Englisch und Lettisch hat.
f-Strings werden zu Mustern mit ``{0}``, ``{1}`` … wie im Wörterbuch.

    python manage.py shell -c "from epm.servertexte import fehlend; print(*fehlend(), sep='\\n')"

Nicht gesammelt: Inhalte von Vorlagen (übersetzt ``vorlagen.sprachen``), Hilfetexte (lokale KI), Befehle für die
Konsole, Tests und Migrationen; eine Zeile mit ``# i18n-ignore`` wird übersprungen.
"""
import ast
import json
import re
from pathlib import Path

WURZEL = Path(__file__).resolve().parent.parent
WOERTERBUCH = WURZEL.parent / "frontend" / "src" / "lib" / "uebersetzungen.ts"
FEHLER = {"ValidationError", "PermissionDenied", "NotFound", "ParseError", "APIException", "AuthenticationFailed",
          "Http404", "ValueError", "Fehler", "ImportFehler", "FallFehler"}
SCHLUESSEL = {"detail", "fehler", "meldung", "hinweis", "titel", "label", "bezeichnung", "text", "nachricht", "grund",
              "warnung", "beschreibung", "name"}
# Dateien mit Inhalten statt Oberflächentexten
OHNE = {"vorlagen/bloecke.py", "vorlagen/fassung1.py", "vorlagen/rgc.py", "vorlagen/portal.py", "faelle/startvorlagen.py",
        "faelle/formulare.py", "faelle/pakete.py", "epm/servertexte.py", "epm/pruefhilfen.py", "patienten/testdaten.py",
        "stammdaten/auswahl_uebersetzung.py"}


def _text(n) -> str | None:
    if isinstance(n, ast.Constant) and isinstance(n.value, str):
        return n.value
    if isinstance(n, ast.JoinedStr):
        teile, i = [], 0
        for v in n.values:
            if isinstance(v, ast.Constant):
                teile.append(str(v.value))
            else:
                teile.append(f"{{{i}}}")
                i += 1
        return "".join(teile)
    if isinstance(n, ast.BinOp) and isinstance(n.op, ast.Add):
        a, b = _text(n.left), _text(n.right)
        return a + b if a is not None and b is not None else None
    return None


def ist_text(t: str) -> bool:
    if len(t) < 2 or not re.search(r"[A-Za-zÄÖÜäöüß]{2}", t):
        return False
    if "{{" in t or "<" in t or re.fullmatch(r"[a-z0-9_.:/\-]+", t) or re.fullmatch(r"[A-Z0-9_]+", t):
        return False
    if re.search(r"[āēīūķļņģ]", t):  # schon lettisch
        return False
    return not re.fullmatch(r"[\w.-]+(/[\w.-]*)+", t)


def sammeln() -> dict[str, set[str]]:
    funde: dict[str, set[str]] = {}

    def merke(t, datei, zeilen, knoten):
        if t is None:
            return
        if "i18n-ignore" in zeilen[knoten.lineno - 1]:
            return
        t = " ".join(t.split())
        if ist_text(t):
            funde.setdefault(t, set()).add(datei)

    for pfad in sorted(WURZEL.rglob("*.py")):
        datei = str(pfad.relative_to(WURZEL))
        if "/migrations/" in f"/{datei}" or pfad.name.startswith("test") or "/management/" in f"/{datei}" \
                or datei in OHNE or datei.startswith(("altimport/", "werkzeuge/")):
            continue
        quelle = pfad.read_text(encoding="utf-8")
        zeilen = quelle.split("\n")
        if datei == "epm/fehlertexte.py":  # Eingabefehler von DRF: alle Texte, „{max_length}“ → „{0}“
            for n in ast.walk(ast.parse(quelle)):
                if isinstance(n, ast.Constant) and isinstance(n.value, str) and " " in n.value and "``" not in n.value:
                    namen = []
                    t = re.sub(r"\{(\w+)\}", lambda m: f"{{{namen.append(m.group(1)) or len(namen) - 1}}}", n.value)
                    merke(t, datei, zeilen, n)
            continue
        for n in ast.walk(ast.parse(quelle)):
            if isinstance(n, ast.Call):
                f = n.func
                name = f.attr if isinstance(f, ast.Attribute) else getattr(f, "id", "")
                if name in FEHLER:
                    for a in n.args[:1]:
                        merke(_text(a), datei, zeilen, a)
                        if isinstance(a, ast.Dict):
                            for v in a.values:
                                merke(_text(v), datei, zeilen, v)
                    for k in n.keywords:
                        if k.arg in ("detail", "message"):
                            merke(_text(k.value), datei, zeilen, k.value)
            elif isinstance(n, ast.Dict):
                for k, v in zip(n.keys, n.values):
                    if isinstance(k, ast.Constant) and k.value in SCHLUESSEL:
                        merke(_text(v), datei, zeilen, v)
            elif isinstance(n, ast.ClassDef) and any(getattr(b, "attr", getattr(b, "id", "")) in ("TextChoices", "IntegerChoices")
                                                     for b in n.bases):
                for st in n.body:
                    if isinstance(st, ast.Assign) and isinstance(st.value, ast.Tuple) and len(st.value.elts) >= 2:
                        merke(_text(st.value.elts[-1]), datei, zeilen, st.value)
    return funde


def woerterbuch() -> set[str]:
    """Deutsche Schlüssel mit englischem und lettischem Eintrag (``"…": { en: "…", lv: "…" }``)."""
    code = WOERTERBUCH.read_text(encoding="utf-8")
    return {json.loads(f'"{m.group(1)}"') for m in
            re.finditer(r'^\s*"((?:[^"\\]|\\.)*)":\s*\{\s*en:\s*"(?:[^"\\]|\\.)+",\s*lv:\s*"(?:[^"\\]|\\.)+"', code, re.M)}


def kern(t: str) -> str:
    """Wie im Browser (lib/uebersetzer.ts): Satzzeichen und Anführungszeichen am Rand zählen nicht."""
    m = re.fullmatch(r"([(„\"“»–—,;:.·…\s]*)(.*?)([):.…,;»\"“!?–—·\s]*)", t, re.S)
    return m.group(2) if m and m.group(2) else t


def fehlend() -> list[str]:
    wb = woerterbuch()
    return sorted(t for t in sammeln() if t not in wb and kern(t) not in wb)
