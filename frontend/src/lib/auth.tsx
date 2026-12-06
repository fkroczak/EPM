/** Anmeldestatus und eigener Benutzer; wendet die Darstellung der Person an. */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ABGEMELDET, ApiFehler, RECHTE_GEAENDERT, STATUS_PRUEFEN, api } from "./api";
import { darstellungAnwenden, firmaAnwenden } from "./darstellung";
import type { Ich, Recht, Status } from "./typen";

type AuthWert = {
  status: Status | null;
  ich: Ich | null;
  laedt: boolean;
  setStatus: (s: Status) => void;
  setIch: (ich: Ich) => void;
  neuLaden: () => Promise<void>;
  abmelden: () => Promise<void>;
  darf: (recht: Recht) => boolean;
  /** Recht für diesen Patienten: Admins schreiben Patientendaten nur bei Testpatienten */
  darfBei: (recht: Recht, patient: { ist_test: boolean }) => boolean;
};

/** Rechte, die Patientendaten verändern (siehe backend/accounts/rechte.py) */
const PATIENTENDATEN: Recht[] = ["eintraege_erfassen", "akten_bearbeiten", "plaene_anlegen", "plaene_freigeben",
  "plaene_abschliessen", "datenschutz_bearbeiten", "datenschutz_entscheiden", "schreiben_freigeben", "dokumente_finalisieren"];
// Auch bei echten Akten dürfen Admins (Festlegungen 02.10.2026): endgültig löschen (dokumente_loeschen, akten_loeschen),
// Dokumente einem anderen Patienten zuordnen (dokumente_umhaengen) und Akten abschließen (akten_abschliessen)

const AuthKontext = createContext<AuthWert | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatusRoh] = useState<Status | null>(null);
  const [laedt, setLaedt] = useState(true);
  const rechteRef = useRef<unknown>(null);
  const queryClient = useQueryClient();

  const setStatus = useCallback((s: Status) => {
    setStatusRoh(s);
    firmaAnwenden(s.schritt === "fertig" ? s.benutzer?.firma : null, s.benutzer?.firma_darstellung?.thema, s.benutzer?.firma_darstellung?.farben);
    darstellungAnwenden(s.schritt === "fertig" ? s.benutzer?.darstellung : null);
  }, []);

  const neuLaden = useCallback(async () => {
    // Serverfehler oder kein Netz sind keine Abmeldung (Prüfung 11.10.2026: ein einzelner 500er zeigte die
    // Anmeldung, obwohl die Sitzung galt) – erst nach drei Versuchen die Anmeldung zeigen
    for (let versuch = 1; ; versuch++) {
      try {
        setStatus(await api<Status>("auth/status/", { ohneAbmeldeSignal: true }));
        break;
      } catch (e) {
        const voruebergehend = !(e instanceof ApiFehler) || e.status === 0 || e.status >= 500;
        if (!voruebergehend || versuch >= 3) {
          setStatusRoh({ schritt: "anmelden" });
          break;
        }
        await new Promise((weiter) => window.setTimeout(weiter, 1500 * versuch));
      }
    }
    setLaedt(false);
  }, [setStatus]);

  useEffect(() => {
    void neuLaden();
    const abgemeldet = () => {
      queryClient.clear();
      void neuLaden();
    };
    // 401/403 ohne eindeutige Meldung: abmelden, wenn die Sitzung nicht mehr gilt; sonst Rechte aktualisieren
    const pruefen = async (): Promise<Status | null> => {
      try {
        const s = await api<Status>("auth/status/", { ohneAbmeldeSignal: true });
        if (s.schritt !== "fertig") queryClient.clear();
        setStatus(s);
        return s;
      } catch {
        return null; /* Netzwerkfehler: Zustand beibehalten */
      }
    };
    // Rechte geändert (Administration): neu laden; nur wenn sie sich wirklich geändert haben, alle Daten neu holen
    // (sonst könnte eine abgelehnte Anfrage eine Schleife aus Neuladen und Ablehnung auslösen)
    let laeuft = false;
    const rechteNeu = async () => {
      if (laeuft) return;
      laeuft = true;
      try {
        const vorher = JSON.stringify(rechteRef.current);
        const s = await pruefen();
        const b = s?.schritt === "fertig" ? s.benutzer : null;
        if (b && JSON.stringify([b.rechte, b.schreibt_nur_testpatienten, b.ist_test, b.rolle, b.firma]) !== vorher) void queryClient.invalidateQueries();
      } finally {
        laeuft = false;
      }
    };
    window.addEventListener(ABGEMELDET, abgemeldet);
    const statusPruefen = () => void pruefen();
    window.addEventListener(STATUS_PRUEFEN, statusPruefen);
    window.addEventListener(RECHTE_GEAENDERT, rechteNeu);
    return () => {
      window.removeEventListener(ABGEMELDET, abgemeldet);
      window.removeEventListener(STATUS_PRUEFEN, statusPruefen);
      window.removeEventListener(RECHTE_GEAENDERT, rechteNeu);
    };
  }, [neuLaden, queryClient, setStatus]);

  const abmelden = useCallback(async () => {
    try {
      await api("auth/abmelden/", { method: "POST", ohneAbmeldeSignal: true });
    } finally {
      queryClient.clear();
      await neuLaden();
    }
  }, [neuLaden, queryClient]);

  const ich = status?.schritt === "fertig" ? status.benutzer ?? null : null;
  rechteRef.current = ich ? [ich.rechte, ich.schreibt_nur_testpatienten, ich.ist_test, ich.rolle, ich.firma] : null;
  const setIch = useCallback((neu: Ich) => {
    setStatusRoh((s) => (s ? { ...s, benutzer: neu } : s));
    firmaAnwenden(neu.firma, neu.firma_darstellung?.thema, neu.firma_darstellung?.farben);
    darstellungAnwenden(neu.darstellung);
  }, []);
  const darf = useCallback((recht: Recht) => !!ich?.rechte.includes(recht), [ich]);
  const darfBei = useCallback((recht: Recht, patient: { ist_test: boolean }) =>
    darf(recht) && (patient.ist_test || !ich?.schreibt_nur_testpatienten || !PATIENTENDATEN.includes(recht)), [darf, ich]);

  return (
    <AuthKontext.Provider value={{ status, ich, laedt, setStatus, setIch, neuLaden, abmelden, darf, darfBei }}>
      {children}
    </AuthKontext.Provider>
  );
}

export function useAuth(): AuthWert {
  const wert = useContext(AuthKontext);
  if (!wert) throw new Error("AuthProvider fehlt");
  return wert;
}

/** Eigener Benutzer (nur innerhalb der angemeldeten Anwendung verwenden) */
export function useIch(): Ich {
  const { ich } = useAuth();
  if (!ich) throw new Error("Nicht angemeldet");
  return ich;
}

/**
 * Für Fenster, die nur mit einem Recht eingeblendet werden: Fällt das Recht weg, während das Fenster offen ist, wird
 * es ausgeblendet und sein Zustand zurückgesetzt – sonst ginge es von selbst wieder auf, sobald das Recht zurückkommt.
 */
export function useOhneRechtSchliessen(erlaubt: boolean, schliessen: () => void) {
  useEffect(() => {
    if (!erlaubt) schliessen();
  }, [erlaubt]); // eslint-disable-line react-hooks/exhaustive-deps
}
