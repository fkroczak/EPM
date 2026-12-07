/**
 * Übersetzungen einer Vorlage (Dreisprachigkeit der RGC, 06.12.2026): Dokumente eines Behandlungsfalls in Englisch
 * oder Lettisch entstehen aus der deutschen Vorlage, ihre festen Texte aus den hier gespeicherten Übersetzungen
 * (``/api/vorlagen/{art}/uebersetzungen/``). Vorgeschlagen werden sie von der lokalen KI; hier lassen sie sich prüfen
 * und korrigieren. Fehlt eine, steht im Dokument der deutsche Text.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { MEHRSPRACHIGE_FIRMA } from "@/lib/sprache";
import { Chip, Fehleranzeige, Karte, Knopf, Laden, Meldung, Textfeld } from "@/components/ui/basis";
import { Dialog } from "@/components/ui/dialog";
import { Erklaerung } from "@/components/ui/erklaerung";
import type { Art } from "./gemeinsam";

type Eintrag = { status: "keine" | "wartet" | "laeuft" | "fertig" | "fehler" | "zweisprachig"; uebersetzung?: string;
  von_hand?: boolean; fehler?: string };
type Stand = { zweisprachig: boolean; stand: Record<"en" | "lv", { gesamt: number; fertig: number }>;
  texte: ({ text: string } & Record<"en" | "lv", Eintrag>)[]; aktiv?: string[] };
const SPRACHEN = [["en", "Englisch"], ["lv", "Lettisch"]] as const;

function StatusChip({ e }: { e: Eintrag }) {
  if (e.status === "fertig") return <Chip art="ok">{e.von_hand ? "von Hand" : "KI"}</Chip>;
  if (e.status === "fehler") return <Chip art="fehler" title={e.fehler}>Fehler</Chip>;
  if (e.status === "wartet" || e.status === "laeuft") return <Chip art="neutral">KI übersetzt …</Chip>;
  return <Chip art="warn">fehlt</Chip>;
}

function Zeile({ art, z, sprache }: { art: Art; z: Stand["texte"][number]; sprache: "en" | "lv" }) {
  const qc = useQueryClient();
  const e = z[sprache];
  const [wert, setWert] = useState(e.uebersetzung ?? "");
  const speichern = useMutation({
    mutationFn: (uebersetzung: string) => api<Stand>(`vorlagen/${art}/uebersetzungen/`, { body: { text: z.text, sprache, uebersetzung } }),
    onSuccess: (d) => qc.setQueryData(["vorlagen", art, "uebersetzungen"], d),
  });
  if (e.status === "zweisprachig") return <span className="text-xs gedaempft">Vorlage ist schon Deutsch/Lettisch</span>;
  const geaendert = wert.trim() !== (e.uebersetzung ?? "");
  return (
    <div className="flex flex-col gap-1">
      <Textfeld lang={sprache} rows={Math.min(6, Math.max(1, Math.ceil(z.text.length / 60)))} value={wert}
        aria-label={sprache === "en" ? "Englisch" : "Lettisch"} onChange={(ev) => setWert(ev.target.value)} />
      <span className="flex items-center gap-2 flex-wrap">
        <StatusChip e={e} />
        {geaendert ? <Knopf klein laedt={speichern.isPending} onClick={() => speichern.mutate(wert)}>Speichern</Knopf> : null}
        {e.von_hand ? (
          <button type="button" className="text-xs underline bg-transparent border-0 cursor-pointer text-akzent-text p-0"
            onClick={() => { setWert(""); speichern.mutate(""); }}>neu von der KI</button>
        ) : null}
      </span>
      <Fehleranzeige fehler={speichern.error} />
    </div>
  );
}

/** Karte im Editor (nur in der Regeneration Clinic): Stand je Sprache, „Prüfen und korrigieren“ */
export function VorlagenUebersetzungen({ art }: { art: Art }) {
  const { ich } = useAuth();
  const qc = useQueryClient();
  const [offen, setOffen] = useState(false);
  const rgc = ich?.firma === MEHRSPRACHIGE_FIRMA;
  const q = useQuery({
    queryKey: ["vorlagen", art, "uebersetzungen"],
    queryFn: () => api<Stand>(`vorlagen/${art}/uebersetzungen/`),
    enabled: rgc,
    refetchInterval: (a) => (a.state.data?.texte.some((z) => ["wartet", "laeuft"].includes(z.en.status) || ["wartet", "laeuft"].includes(z.lv.status)) && offen ? 10000 : false),
  });
  const anfordern = useMutation({
    mutationFn: () => api<Stand>(`vorlagen/${art}/uebersetzungen/`, { body: { anfordern: true } }),
    onSuccess: (d) => qc.setQueryData(["vorlagen", art, "uebersetzungen"], d),
  });
  if (!rgc) return null;
  const d = q.data;
  return (
    <Karte className="p-3.5 flex flex-col gap-1.5" data-testid="vorlage-uebersetzungen">
      <span className="lbl flex items-center gap-1.5">Übersetzungen
        <Erklaerung titel="Übersetzungen">Dokumente eines Falls in Englisch oder Lettisch entstehen aus dieser Vorlage: Die festen Texte
          kommen aus den Übersetzungen, die eingesetzten Daten bleiben, wie sie sind. Vorgeschlagen werden die Übersetzungen
          von der KI auf dem eigenen Server – bitte prüfen. Fehlt eine, steht im Dokument der deutsche Text.</Erklaerung></span>
      {d ? (
        <ul className="m-0 p-0 list-none text-[0.8125rem] flex flex-col gap-0.5">
          {SPRACHEN.map(([s, name]) => (
            <li key={s}>{name}: {d.aktiv && !d.aktiv.includes(s) ? <span className="gedaempft">ausgeschaltet – Dokumente entstehen deutsch</span>
              : s === "lv" && d.zweisprachig ? <span className="gedaempft">Vorlage ist schon Deutsch/Lettisch</span>
              : <span>{`${d.stand[s].fertig} von ${d.stand[s].gesamt} Texten`}</span>}</li>
          ))}
        </ul>
      ) : q.isLoading ? <Laden zeilen={1} /> : <Fehleranzeige fehler={q.error} />}
      <button type="button" className="self-start text-xs underline bg-transparent border-0 cursor-pointer text-akzent-text p-0"
        onClick={() => setOffen(true)} disabled={!d}>Prüfen und korrigieren</button>
      <Dialog offen={offen} onOffen={setOffen} titel="Übersetzungen der Vorlage" breite={1100}
        beschreibung="Gespeichert wird jede Änderung sofort; sie gilt für alle Vorlagen mit demselben Text."
        fuss={<>
          <Knopf variante="sec" laedt={anfordern.isPending} onClick={() => anfordern.mutate()} disabled={!d?.aktiv?.length}
            title="Fehlende und fehlgeschlagene Texte von der KI auf dem eigenen Server übersetzen lassen">Fehlende von der KI übersetzen lassen</Knopf>
          <Knopf onClick={() => setOffen(false)}>Schließen</Knopf>
        </>}>
        <Fehleranzeige fehler={anfordern.error} />
        {d && !d.texte.length ? <Meldung>Diese Vorlage hat keine festen Texte.</Meldung> : null}
        {d?.texte.length ? (
          <table className="w-full text-[0.8125rem] border-collapse" data-testid="uebersetzungen-tabelle">
            <thead><tr><th className="th w-1/3">Deutsch</th><th className="th">Englisch</th><th className="th">Lettisch</th></tr></thead>
            <tbody>
              {d.texte.map((z) => (
                <tr key={z.text} className="align-top">
                  <td className="td whitespace-pre-wrap" data-keine-uebersetzung="" lang="de">{z.text}</td>
                  {SPRACHEN.map(([s]) => <td key={s} className="td"><Zeile art={art} z={z} sprache={s} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Dialog>
    </Karte>
  );
}
