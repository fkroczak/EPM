/**
 * Verlauf der Aufträge an den Server – gemeinsam für Administration › System (Reiter „Verlauf“) und Backup (Reiter
 * „Tätigkeiten“): Zeit, Tätigkeit, Person, Status mit Fortschritt, Ergebnis; wartende Aufträge lassen sich
 * zurückziehen, die Ausgabe des Servers aufklappen.
 */
import { Fragment, useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { relativ } from "@/lib/format";
import { AuftragFortschritt } from "@/components/AuftragFortschritt";
import type { AuftragZeit } from "@/components/AuftragFortschritt";
import { Chip, Karte, KartenKopf, Knopf, Leer, cx } from "@/components/ui/basis";
import { useHinweis } from "@/components/ui/hinweise";
import { Icon } from "@/components/ui/icon";

/** was beide Arten von Aufträgen (System, Backup) gemeinsam haben */
export type AuftragZeile = AuftragZeit & {
  kennung: string; name: string; status: "wartet" | "laeuft" | "erledigt" | "fehler" | "abgebrochen"; status_name: string;
  angefordert_von_name: string | null; ergebnis: string; ausgabe: string; probelauf: boolean;
};

/** Status als Chip; „(Probelauf)“ nur, wo der Probelauf etwas bedeutet (System – im Backup ist Sicherung immer echt) */
export function AuftragStatus({ a, probelauf = false }: { a: AuftragZeile; probelauf?: boolean }) {
  const art = a.status === "erledigt" ? "ok" : a.status === "fehler" ? "fehler" : a.status === "abgebrochen" ? undefined : "warn";
  return <Chip art={art}>{a.status === "laeuft" || a.status === "wartet" ? <Icon name="sanduhr" groesse={12} /> : null}{a.status_name}
    {probelauf && a.probelauf ? " (Probelauf)" : ""}</Chip>;
}

export function AuftragsTabelle<A extends AuftragZeile>({ liste, bereich, titel, unter, zusatz, probelauf, className }: {
  liste: A[];
  /** API-Bereich für „Zurückziehen“ (``…/auftraege/<kennung>/abbrechen/``) und der Abfrage, die danach neu lädt */
  bereich: "system" | "backup";
  titel: string; unter: string;
  /** Angaben hinter dem Namen der Tätigkeit */
  zusatz?: (a: A) => ReactNode;
  probelauf?: boolean; className?: string;
}) {
  const qc = useQueryClient();
  const melden = useHinweis();
  const [auf, setAuf] = useState<number | null>(null);
  const zurueck = useMutation({
    mutationFn: (a: A) => api<A>(`${bereich}/auftraege/${a.kennung}/abbrechen/`, { method: "POST" }),
    onSuccess: (a) => { void qc.invalidateQueries({ queryKey: [bereich] }); void qc.invalidateQueries({ queryKey: ["systemhinweis"] }); melden(`${a.name} zurückgezogen.`); },
    onError: (e) => melden(e.message, "fehler"),
  });
  return (
    <Karte className={cx("px-5 py-4 flex flex-col gap-2", className)} data-testid="auftraege">
      <KartenKopf titel={titel} unter={unter} />
      {liste.length === 0 ? <Leer>Noch keine Tätigkeiten.</Leer> : (
        <table className="tabelle">
          <thead><tr><th className="th">Zeit</th><th className="th">Tätigkeit</th><th className="th">von</th><th className="th">Status</th><th className="th">Ergebnis</th><th className="th" /></tr></thead>
          <tbody>
            {liste.map((a) => (
              <Fragment key={a.id}>
                <tr data-testid="auftrag">
                  <td className="td text-[0.8125rem] whitespace-nowrap">{relativ(a.angefordert_am, true)}</td>
                  <td className="td"><span className="font-medium">{a.name}</span>{zusatz?.(a)}
                    {a.parameter.minuten ? <span className="text-xs gedaempft"> · Beginn nach {a.parameter.minuten} Min.</span> : null}</td>
                  <td className="td text-[0.8125rem]">{a.angefordert_von_name ?? "—"}</td>
                  <td className="td"><AuftragStatus a={a} probelauf={probelauf} /><AuftragFortschritt a={a} liste={liste} className="mt-1.5" /></td>
                  <td className="td text-[0.8125rem] max-w-[26.25rem]">{a.ergebnis || (a.status === "wartet" ? "wartet, bis der Server den Auftrag abholt" : "—")}</td>
                  <td className="td text-right whitespace-nowrap">
                    {a.status === "wartet" ? <Knopf klein laedt={zurueck.isPending} onClick={() => zurueck.mutate(a)}>Zurückziehen</Knopf> : null}
                    {a.ausgabe ? <Knopf klein variante="geist" onClick={() => setAuf(auf === a.id ? null : a.id)} aria-expanded={auf === a.id}>
                      {auf === a.id ? "Ausgabe zu" : "Ausgabe"}</Knopf> : null}
                  </td>
                </tr>
                {auf === a.id ? (
                  <tr>
                    <td colSpan={6} className="td">
                      <pre className="m-0 max-h-[22.5rem] overflow-auto text-[0.75rem] leading-snug bg-grund rounded-lg p-3 whitespace-pre-wrap" data-testid="auftrag-ausgabe">{a.ausgabe}</pre>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
    </Karte>
  );
}
