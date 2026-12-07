/**
 * Administration › KI › Grenzen › Übersetzung (07.12.2026): Übersetzen mit der lokalen KI je Bereich ein- und ausschalten
 * und die Zielsprachen eingrenzen (z. B. nur Englisch). Gilt nur in der RGC (Firma mit Sprachschalter).
 * Abgeschaltet: kein Knopf, keine automatische Übersetzung, Dokumente entstehen deutsch – gespeicherte Übersetzungen
 * bleiben und gelten wieder, sobald man einschaltet.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { nur } from "@/lib/ki";
import type { KiEinstellungen } from "@/lib/ki";
import { Fehleranzeige, Karte, KartenKopf, Knopf, Laden } from "@/components/ui/basis";
import { useHinweis } from "@/components/ui/hinweise";

type Schalter = "uebersetzung_vorlagen" | "uebersetzung_eintraege" | "uebersetzung_hilfe" | "uebersetzung_en" | "uebersetzung_lv";
const BEREICHE: { name: Schalter; text: string }[] = [
  { name: "uebersetzung_vorlagen", text: "Dokumente aus Vorlagen in der Sprache des Falls (Briefe, Formulare, Aufklärungen)" },
  { name: "uebersetzung_eintraege", text: "Einträge in den Akten (Notizen, Kontakte, Befunde, Briefe, Dokumente)" },
  { name: "uebersetzung_hilfe", text: "Hilfeseiten" },
];
const SPRACHEN: { name: Schalter; text: string }[] = [
  { name: "uebersetzung_en", text: "Englisch" },
  { name: "uebersetzung_lv", text: "Lettisch" },
];
const FELDER: Schalter[] = [...BEREICHE, ...SPRACHEN].map((x) => x.name);

export function KiUebersetzungEinstellung() {
  const qc = useQueryClient();
  const melden = useHinweis();
  const { neuLaden } = useAuth();
  const q = useQuery({ queryKey: ["ki", "einstellungen"], queryFn: () => api<KiEinstellungen>("ki/einstellungen/") });
  const [werte, setWerte] = useState<Partial<KiEinstellungen>>({});
  const [geaendert, setGeaendert] = useState(false);
  useEffect(() => { if (q.data && !geaendert) setWerte(q.data); }, [q.data, geaendert]);
  const speichern = useMutation({
    mutationFn: () => api<KiEinstellungen>("ki/einstellungen/", { method: "PUT", body: nur(werte, FELDER) }),
    onSuccess: () => {
      setGeaendert(false);
      void qc.invalidateQueries({ queryKey: ["ki"] });
      void neuLaden();
      melden("Gespeichert.");
    },
  });
  if (!q.data) return q.isLoading ? <Laden /> : <Fehleranzeige fehler={q.error} />;
  const setz = (k: Schalter, v: boolean) => { setWerte({ ...werte, [k]: v }); setGeaendert(true); };
  const kasten = (x: { name: Schalter; text: string }) => (
    <label key={x.name} className="flex items-start gap-2">
      <input type="checkbox" className="mt-1" checked={!!werte[x.name]} onChange={(e) => setz(x.name, e.target.checked)} />
      <span>{x.text}</span>
    </label>);
  const keineSprache = !werte.uebersetzung_en && !werte.uebersetzung_lv;
  return (
    <Karte className="flex flex-col gap-4" data-testid="ki-uebersetzung-einstellung">
      <KartenKopf titel="Übersetzung" unter="Übersetzen mit der lokalen KI – nur in der Regeneration Clinic; Patientendaten verlassen den Server nicht" />
      <div className="grid gap-4 sm:grid-cols-2 text-sm">
        <div className="flex flex-col gap-2"><strong>Was wird übersetzt?</strong>{BEREICHE.map(kasten)}</div>
        <div className="flex flex-col gap-2"><strong>In welche Sprachen?</strong>{SPRACHEN.map(kasten)}
          <span className="text-[0.75rem] gedaempft">Ins Deutsche wird bei Einträgen und Hilfe immer übersetzt, solange der Bereich eingeschaltet ist.</span>
        </div>
      </div>
      {keineSprache ? <p className="m-0 text-sm text-warn">Ohne Englisch und Lettisch entstehen alle Dokumente deutsch.</p> : null}
      <p className="m-0 text-[0.75rem] gedaempft">
        Ausgeschaltet gibt es dort keinen Knopf „Übersetzen (KI)“ und keine automatische Übersetzung mehr; Dokumente entstehen
        deutsch. Schon gespeicherte Übersetzungen bleiben erhalten und gelten wieder, sobald eingeschaltet wird.
      </p>
      <div className="flex gap-2"><Knopf variante="pri" laedt={speichern.isPending} onClick={() => speichern.mutate()}>Speichern</Knopf></div>
      <Fehleranzeige fehler={speichern.error} />
    </Karte>
  );
}
