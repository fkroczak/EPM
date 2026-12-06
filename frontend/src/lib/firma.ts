/** Eigenschaften der Firma statt fester Kürzel (Plan „EPM neutral“, 06.12.2026, Stufe 1): Menü, Reiter, Sprachen
 *  und Aussehen richten sich nach dem, was die Firma eingeschaltet hat – nicht danach, ob sie „dskm“ oder „rg“ heißt. */
import type { Funktion, Ich } from "@/lib/typen";

/** Ist die zuschaltbare Funktion in der aktiven Firma eingeschaltet? */
export function hatFunktion(ich: Pick<Ich, "funktionen"> | null | undefined, funktion: Funktion): boolean {
  return !!ich?.funktionen?.includes(funktion);
}

/** Kürzel der Hauptfirma: ihre Rolle ist ``rolle`` des Kontos, die der weiteren Firmen ``firmenrollen`` */
export function hauptKuerzel(firmen: { kuerzel: string; hauptfirma?: boolean }[] | null | undefined): string {
  return firmen?.find((f) => f.hauptfirma)?.kuerzel ?? "";
}
