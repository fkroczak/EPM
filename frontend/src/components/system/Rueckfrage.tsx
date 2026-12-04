/**
 * Einfache Rückfrage für Aufträge der Sicherung (Jetzt sichern, Jetzt übertragen) – gemeinsam für Backup, System und
 * die Kachel „Datensicherung“ der Startseite.
 */
import { useEffect } from "react";
import type { ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Auftrag } from "@/lib/backup";
import { Fehleranzeige, Knopf } from "@/components/ui/basis";
import { Dialog } from "@/components/ui/dialog";
import { useHinweis } from "@/components/ui/hinweise";

/** Auftrag der Sicherung an den Server (POST); lädt danach den Stand der Sicherung und den Hinweis an alle neu */
export function useAuftrag(pfad: string, onFertig?: (a: Auftrag) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown> = {}) => api<Auftrag>(pfad, { method: "POST", body }),
    onSuccess: (a) => {
      void qc.invalidateQueries({ queryKey: ["backup"] });
      void qc.invalidateQueries({ queryKey: ["systemhinweis"] });
      onFertig?.(a);
    },
  });
}

export function Rueckfrage({ offen, titel, text, knopf, pfad, onZu }: { offen: boolean; titel: string; text: ReactNode; knopf: string;
  pfad: string; onZu: () => void }) {
  const melden = useHinweis();
  const los = useAuftrag(pfad, (a) => { melden(`${a.name}: Auftrag an den Server übergeben.`); onZu(); });
  useEffect(() => { if (offen) los.reset(); }, [offen]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog offen={offen} onOffen={(o) => { if (!o) onZu(); }} titel={titel}
      fuss={<><Knopf onClick={onZu}>Abbrechen</Knopf><Knopf variante="pri" laedt={los.isPending} onClick={() => los.mutate({})}>{knopf}</Knopf></>}>
      <div className="flex flex-col gap-3 text-sm">
        {text}
        <Fehleranzeige fehler={los.error} />
      </div>
    </Dialog>
  );
}
