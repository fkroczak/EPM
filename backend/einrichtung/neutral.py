"""Neutrale Startvorlagen für neue Installationen (Plan „EPM neutral“, Stufe 2).

Die mitgelieferten Startvorlagen (``vorlagen.bloecke.STARTVORLAGEN``) stammen aus der Stiftung: Namen, Anschriften,
Sprechstunde in Münster, Unterschriften. Für eine neue Installation werden daraus neutrale Fassungen: Namen werden zu
Platzhaltern (``{{Absender.Name}}``) oder zu Lücken in [eckigen Klammern] – wie bei allen Startvorlagen, die vor dem
Gebrauch geprüft und ergänzt werden. Der Bestand (DSKM/RGC) ist davon nicht berührt.
"""
import re

# Reihenfolge zählt: längere Wendungen zuerst
ERSETZUNGEN = [
    ("Prof. Dr. Markus Masin\nKonsiliarius, Vorstand Deutsche Stiftung\nKrankheitsbedingte Mangelernährung",
     "[Name, Titel]\n[Funktion]\n{{Absender.Name}}"),
    ("Prof. Dr. Markus Masin\nDeutsche Stiftung Krankheitsbedingte Mangelernährung · Vorstand\n",
     "[Name, Titel]\n{{Absender.Name}}\n"),
    ("Ihr Team der Deutschen Stiftung Krankheitsbedingte Mangelernährung", "Ihr Praxisteam"),
    ("Ich werde sowohl von der Deutschen Stiftung Krankheitsbedingte Mangelernährung (DSKM) als auch von der ",
     "Ich werde sowohl von [Einrichtung 1] als auch von der "),
    ("Einwilligung in den Austausch meiner Daten zwischen DSKM und Regeneration Clinic",
     "Einwilligung in den Austausch meiner Daten zwischen den Einrichtungen"),
    ("Prof. Dr. Masin und sein Team stehen", "Unser Praxisteam steht"),
    ("Deutschen Stiftung Krankheitsbedingte Mangelernährung", "{{Absender.Name}}"),
    ("Deutsche Stiftung Krankheitsbedingte Mangelernährung", "{{Absender.Name}}"),
    ("Regeneration Clinic", "[Einrichtung 2]"),
    ("in unserer ernährungsmedizinischen Sprechstunde in Münster", "in unserer Sprechstunde"),
    ("ernährungsmedizinischen Sprechstunde", "Sprechstunde"),
    ("ernährungsmedizinische Sprechstunde", "Sprechstunde"),
    ("ernährungsmedizinische", ""),
    ("von Prof. Dr. Markus Masin", "von [Name der Ärztin / des Arztes]"),
    ("Prof. Dr. Markus Masin", "[Name der Ärztin / des Arztes]"),
    ("Prof. Masin", "[die Ärztin / der Arzt]"),
    ("Frau Hessel", "unser Praxisteam"),
    ("Dr. med. Martin Holtmeier · Hamannplatz 23 · 48157 Münster", "[Praxis · Straße · PLZ Ort]"),
    ("Dr. med. Martin Holtmeier\nFacharzt für Allgemeinmedizin\nChirotherapie & Sportmedizin\n"
     "Akademische Lehrpraxis der Westfälischen Wilhelms-Universität Münster", "[Praxis]\n[Fachrichtung]"),
    ("Hamannplatz 23\n48157 Münster\nTel.: 0251 249999\nFax: 0251 246182", "[Straße]\n[PLZ Ort]\nTel.: [Telefon]"),
    ("Praxis Dr. med. Martin Holtmeier\nHamannplatz 23\n48157 Münster", "[Praxis]\n[Straße]\n[PLZ Ort]"),
    ("Praxis Dr. med. Martin Holtmeier, Hamannplatz 23, 48157 Münster", "{{Absender.Name}}, {{Absender.Straße}}, {{Absender.PLZ_Ort}}"),
    ("Dr. Martin Holtmeier\nFacharzt für Allgemeinmedizin\nund Chirotherapie", "[Name, Titel]\n[Fachrichtung]"),
    ("Sehr geehrter Dr. Holtmeier, liebes Praxisteam", "Sehr geehrte Damen und Herren, liebes Praxisteam"),
    ("Briefkopf Dr. Holtmeier", "Briefkopf der Praxis"),
    ("Unterschrift Dr. Holtmeier", "Unterschrift Ärztin / Arzt"),
    ("Unterschrift Prof. Masin", "Unterschrift"),
    ("Münster, {{Heute}}", "{{Heute}}"),
    ("sind von der Stiftung auszufüllen", "sind von der Praxis auszufüllen"),
    ("Die Stiftung unterliegt", "Wir unterliegen"),
    ("der Stiftung", "der Praxis"),
    ("die Stiftung", "die Praxis"),
    ("Die Stiftung", "Die Praxis"),
]
# Spuren, die nach dem Ersetzen nicht mehr vorkommen dürfen (Test)
SPUREN = re.compile(r"Stiftung|DSKM|Masin|Holtmeier|Hessel|Münster|Mangelernährung|Regeneration")


def text(wert: str) -> str:
    for alt, neu in ERSETZUNGEN:
        wert = wert.replace(alt, neu)
    return wert


def bloecke(wert):
    """Neutrale Fassung beliebig verschachtelter Blöcke (Listen, Objekte, Texte)."""
    if isinstance(wert, str):
        return text(wert)
    if isinstance(wert, list):
        return [bloecke(v) for v in wert]
    if isinstance(wert, dict):
        return {k: bloecke(v) for k, v in wert.items()}
    return wert


def ist_neutral() -> bool:
    """Wurde diese Installation neutral eingerichtet? (Bestand: nein)"""
    from .models import Installation

    return Installation.aktuell().neutral
