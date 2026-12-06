/**
 * Sprache der Oberfläche (Dreisprachigkeit der RGC, 18.11.2026): Deutsch, Englisch, Lettisch. Gewählt wird mit den
 * Flaggen in der Kopfzeile, gespeichert im Benutzerkonto (``ich.sprache``). Gilt nur in der Firma Regeneration Clinic
 * („rg“); in der DSKM bleibt alles deutsch. Schlüssel der Übersetzung ist der deutsche Text (lib/uebersetzungen.ts).
 * Die ganze Oberfläche übersetzt lib/uebersetzer.ts im Browser; ``t()`` braucht es nur noch für Texte, die nicht im DOM
 * landen. Vollständigkeit prüft ``node werkzeuge/texte.mjs`` (Teil von ``npm run build``).
 */
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ergaenzeWoerter, setzeSprache, uebersetzeText } from "@/lib/uebersetzer";
import type { Auswahlwert } from "@/lib/typen";

export type Sprache = "de" | "en" | "lv";

export const SPRACHEN: { wert: Sprache; name: string }[] = [
  { wert: "de", name: "Deutsch" },
  { wert: "en", name: "English" },
  { wert: "lv", name: "Latviešu" },
];

/** Firma, in der die Sprache umschaltbar ist */
export const MEHRSPRACHIGE_FIRMA = "rg";

/** Deutscher Text → Text in der Sprache (ohne Eintrag: deutsch) */
export function uebersetze(text: string, sprache: Sprache): string {
  if (sprache === "de" || !text) return text;
  return uebersetzeText(text, sprache) ?? text;
}

/** Wirksame Sprache: gespeicherte Wahl nur in der RGC, sonst Deutsch */
export function useSprache(): Sprache {
  const { ich } = useAuth();
  const s = ich?.firma === MEHRSPRACHIGE_FIRMA ? ich.sprache : undefined;
  return s === "en" || s === "lv" ? s : "de";
}

/** ``const t = useT(); t("Patienten")`` → „Pacienti“ bei Lettisch */
export function useT(): (text: string) => string {
  const sprache = useSprache();
  return useCallback((text: string) => uebersetze(text, sprache), [sprache]);
}

/** Setzt ``<html lang>`` und übersetzt die ganze Oberfläche (lib/uebersetzer.ts) – einmal an der Wurzel (main.tsx) */
export function useSpracheImDokument(): void {
  const sprache = useSprache();
  useEffect(() => {
    document.documentElement.lang = sprache;
    setzeSprache(sprache === "de" ? null : sprache);
  }, [sprache]);
}

export function SpracheImDokument(): null {
  useSpracheImDokument();
  useAuswahllistenUebersetzen();
  return null;
}

/** Auswahllisten (Kontaktart, Dokumenttyp, Katheter …) in der Sprache der Person: ihre gepflegten Übersetzungen gehen
 *  ins Wörterbuch der Oberfläche – damit erscheinen die Werte überall übersetzt (Auswahlfelder, Listen, Akte) */
function useAuswahllistenUebersetzen() {
  const sprache = useSprache();
  const q = useQuery({
    queryKey: ["auswahlwerte", "alle-uebersetzungen"],
    queryFn: () => api<Auswahlwert[]>("auswahlwerte/"),
    enabled: sprache !== "de",
    staleTime: 5 * 60_000,
  });
  useEffect(() => {
    if (!q.data) return;
    const eintraege: Record<string, { en?: string; lv?: string }> = {};
    for (const a of q.data) if (a.wert_en || a.wert_lv) eintraege[a.wert] = { en: a.wert_en, lv: a.wert_lv };
    ergaenzeWoerter(eintraege);
  }, [q.data]);
}
