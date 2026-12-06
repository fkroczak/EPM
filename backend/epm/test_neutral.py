"""Code-Wächter (Plan „EPM neutral“, 06.12.2026, Stufe 1): Kein Programmteil darf an den Kürzeln „dskm“ oder „rg“
hängen. Was eine Firma kann und wie sie aussieht, steht in ``Firma`` (hauptfirma, funktionen, sprachen, darstellung,
logo_mitgeliefert) – sonst wäre eine neue Installation (z. B. eine Privatpraxis) nicht neutral.

Erlaubt sind nur Migrationen (Bestand), Tests, Testdaten, Kommentare/Docstrings und die Ausnahmen unten.
"""
import re
from pathlib import Path

from django.test import SimpleTestCase

WURZEL = Path(__file__).resolve().parents[2]
KUERZEL = re.compile(r"""["'](dskm|rg)["']""")
# Datei → Begründung. Jede Ausnahme ist ein offener Punkt des Plans und verschwindet mit ihm.
AUSNAHMEN = {
    # Vorlagenpaket der Regeneration Clinic (Stufe 2: wird zu einem einspielbaren Paket)
    "backend/vorlagen/rgc.py": "Vorlagenpaket RGC",
    "backend/faelle/startvorlagen.py": "Vorlagenpaket RGC (Fall-Dokumente)",
    # Auswahl des Briefkopfs „stiftung/gug/rg“ (Stufe 2: Briefkopf direkt an der Firma)
    "backend/stammdaten/models.py": "Einstellungen.Absender",
}


def _ist_kommentar(zeile: str) -> bool:
    z = zeile.strip()
    return z.startswith(("#", "//", "/*", "*", '"""', "'''")) or "``" in z or z.endswith('"""')


def fundstellen() -> list[str]:
    dateien = [*WURZEL.glob("backend/**/*.py"), *WURZEL.glob("frontend/src/**/*.ts"),
               *WURZEL.glob("frontend/src/**/*.tsx")]
    funde = []
    for pfad in dateien:
        rel = pfad.relative_to(WURZEL).as_posix()
        name = pfad.name
        if ("/migrations/" in rel or "node_modules" in rel or name in ("tests.py", "testdaten.py", "pruefhilfen.py")
                or name.startswith("test_") or rel in AUSNAHMEN):
            continue
        im_docstring = False
        for nr, zeile in enumerate(pfad.read_text(encoding="utf-8").splitlines(), 1):
            if zeile.count('"""') % 2 == 1:
                im_docstring = not im_docstring
                continue
            if im_docstring or _ist_kommentar(zeile):
                continue
            if KUERZEL.search(zeile):
                funde.append(f"{rel}:{nr}: {zeile.strip()}")
    return funde


class KeineFirmenkuerzel(SimpleTestCase):
    def test_kein_kuerzel_im_code(self):
        funde = fundstellen()
        self.assertFalse(funde, "Firmenkürzel im Code – bitte nach Firma-Eigenschaften fragen (hauptfirma, "
                                "funktionen, sprachen, darstellung):\n" + "\n".join(funde))

    def test_waechter_findet_kuerzel(self):
        self.assertTrue(KUERZEL.search('if firma.kuerzel == "rg":'))
        self.assertTrue(KUERZEL.search("ich.firma === 'dskm'"))
        self.assertFalse(KUERZEL.search('"rgc-labor-01"'))
