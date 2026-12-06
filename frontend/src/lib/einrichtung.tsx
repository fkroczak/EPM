/** Stand des Einrichtungsassistenten (Plan „EPM neutral“, Stufe 3): Abfrage, Weiche zur Startseite, Hinweisleiste. */
import { useState } from "react";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate } from "react-router";
import { api } from "./api";
import { useAuth } from "./auth";
import { Icon } from "@/components/ui/icon";

export type Eintrag = { id: string; titel: string };
export type EinrichtungStatus = {
  offen: boolean; neutral?: boolean; erledigt?: string[]; schritte?: Eintrag[];
  code_ok?: boolean; admin_angelegt?: boolean; angemeldet?: boolean;
};
export const STATUS = ["einrichtung-status"];

/** Läuft der Assistent? Fragt nur einmal je Seitenaufruf (bei abgeschlossener Einrichtung: {offen: false}). */
export function useEinrichtung() {
  return useQuery({
    queryKey: STATUS,
    queryFn: () => api<EinrichtungStatus>("einrichtung/status/", { ohneAbmeldeSignal: true, still: true })
      .catch(() => ({ offen: false }) as EinrichtungStatus),
    staleTime: Infinity,
  });
}

/** Startseite für Admins, solange die Einrichtung offen ist */
export function EinrichtungWeiche({ children }: { children: ReactNode }) {
  const { data } = useEinrichtung();
  const { ich } = useAuth();
  const [gesehen] = useState(() => sessionStorage.getItem("epm-einrichtung-gesehen") === "1");
  if (data?.offen && ich?.rolle === "admin" && !gesehen) return <Navigate to="/einrichtung" replace />;
  return <>{children}</>;
}

/** Leiste über jeder Seite, solange die Einrichtung offen ist (nur Admins) */
export function EinrichtungHinweis() {
  const { data } = useEinrichtung();
  const { ich } = useAuth();
  if (!data?.offen || ich?.rolle !== "admin") return null;
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm bg-akzent-weich border-b border-rand nicht-drucken"
      data-testid="einrichtung-hinweis">
      <Icon name="info" groesse={16} />
      <span className="grow">Die Einrichtung ist noch nicht abgeschlossen.</span>
      <Link to="/einrichtung" className="font-medium">Weiter zur Einrichtung</Link>
    </div>
  );
}

