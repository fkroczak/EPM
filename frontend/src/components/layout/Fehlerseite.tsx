/**
 * Eigene Fehlerseite des Routers (errorElement) statt der Entwicklermeldung von React Router („Unexpected Application
 * Error! 💿 Hey developer“, 08.12.2026 beim Neustart des Servers gesehen).
 *
 * Häufigster Fall: Eine Seite wird beim ersten Aufruf nachgeladen (App.tsx, seite()), und genau dann startet der Server
 * neu oder es kam ein Update mit neuen Dateinamen. Dann zeigt die Seite einen Wartungshinweis, fragt alle 5 s beim
 * Server nach und lädt neu, sobald er wieder antwortet. Gegen eine Neuladeschleife höchstens 3 automatische Versuche in
 * 2 Minuten (sessionStorage); danach nur noch der Knopf.
 */
import { useEffect, useState } from "react";
import { isRouteErrorResponse, Link, useRouteError } from "react-router";

const NACHLADEFEHLER = /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk|Unable to preload CSS|MIME type/i;
const SCHLUESSEL = "epm-fehlerseite-neuladen";

function nachladefehler(fehler: unknown) {
  const text = fehler instanceof Error ? `${fehler.name} ${fehler.message}` : String(fehler ?? "");
  return NACHLADEFEHLER.test(text);
}

/** true, solange in den letzten 2 Minuten weniger als 3 automatische Neuladeversuche waren */
function darfAutomatischNeuladen() {
  try {
    const jetzt = Date.now();
    const versuche = (JSON.parse(sessionStorage.getItem(SCHLUESSEL) ?? "[]") as number[]).filter((t) => jetzt - t < 120_000);
    if (versuche.length >= 3) return false;
    sessionStorage.setItem(SCHLUESSEL, JSON.stringify([...versuche, jetzt]));
    return true;
  } catch {
    return true;
  }
}

/** Antwortet der Server wieder mit der Anwendung (nicht mit der Wartungsseite von Nginx)? */
async function serverErreichbar() {
  try {
    const antwort = await fetch("/", { cache: "no-store", headers: { Accept: "text/html" } });
    return antwort.ok;
  } catch {
    return false;
  }
}

function Rahmen({ titel, punkt, children }: { titel: string; punkt: string; children: React.ReactNode }) {
  useEffect(() => {
    document.title = `${titel} · EPM`;
  }, [titel]);
  return (
    <div className="grow min-w-0 flex items-center justify-center min-h-screen p-4" role="alert" data-testid="fehlerseite">
      <section className="card max-w-[32rem] w-full p-6 flex flex-col gap-3">
        <h1 className="m-0 text-xl font-semibold flex items-center gap-2">
          <span aria-hidden="true" className="inline-block w-2.5 h-2.5 rounded-full shrink-0" style={{ background: punkt }} />
          {titel}
        </h1>
        {children}
      </section>
    </div>
  );
}

function Wartung() {
  const [versuche, setVersuche] = useState(0);
  const [automatisch] = useState(darfAutomatischNeuladen);
  useEffect(() => {
    if (!automatisch) return;
    let aus = false;
    const pruefen = async () => {
      if (aus) return;
      if (await serverErreichbar()) window.location.reload();
      else setVersuche((n) => n + 1);
    };
    pruefen();
    const uhr = window.setInterval(pruefen, 5000);
    return () => {
      aus = true;
      window.clearInterval(uhr);
    };
  }, [automatisch]);
  return (
    <Rahmen titel="EPM startet gerade neu" punkt="#d98a00">
      <p className="m-0 text-sm leading-relaxed">
        Diese Seite konnte nicht geladen werden – der Server startet gerade neu oder EPM wurde aktualisiert.
        {automatisch ? " Sobald EPM wieder erreichbar ist, lädt die Seite von selbst neu." : " Bitte gleich noch einmal laden."}
      </p>
      <p className="m-0 text-sm leading-relaxed">Eingaben, die noch nicht gespeichert waren, bitte danach noch einmal erfassen.</p>
      {automatisch && versuche > 0 && (
        <p className="m-0 text-xs text-gedaempft" aria-live="polite">Noch nicht erreichbar – nächster Versuch in 5 Sekunden …</p>
      )}
      <p className="m-0 text-xs text-gedaempft">
        Bleibt dieser Hinweis länger als 10 Minuten stehen: die Administration verständigen.
      </p>
      <div className="flex gap-2 flex-wrap">
        <button type="button" className="btn pri" onClick={() => window.location.reload()}>Jetzt neu laden</button>
        <a className="btn sec" href="/">Zur Startseite</a>
      </div>
    </Rahmen>
  );
}

export function Fehlerseite() {
  const fehler = useRouteError();
  if (nachladefehler(fehler)) return <Wartung />;
  if (isRouteErrorResponse(fehler) && fehler.status === 404) {
    return (
      <Rahmen titel="Seite nicht gefunden" punkt="#566573">
        <p className="m-0 text-sm">Diese Adresse gibt es im EPM nicht. <Link to="/">Zur Startseite</Link></p>
      </Rahmen>
    );
  }
  const details = isRouteErrorResponse(fehler) ? `${fehler.status} ${fehler.statusText}`
    : fehler instanceof Error ? `${fehler.name}: ${fehler.message}` : String(fehler);
  return (
    <Rahmen titel="Etwas ist schiefgelaufen" punkt="#c0392b">
      <p className="m-0 text-sm leading-relaxed">
        Diese Seite konnte wegen eines unerwarteten Fehlers nicht angezeigt werden. Bitte neu laden; tritt der Fehler
        wieder auf, die Administration mit den Angaben unten verständigen.
      </p>
      <details className="text-xs">
        <summary className="cursor-pointer">Technische Angaben</summary>
        <pre className="whitespace-pre-wrap break-words mt-2 mb-0">{details}{"\n"}{window.location.pathname}</pre>
      </details>
      <div className="flex gap-2 flex-wrap">
        <button type="button" className="btn pri" onClick={() => window.location.reload()}>Neu laden</button>
        <a className="btn sec" href="/">Zur Startseite</a>
      </div>
    </Rahmen>
  );
}
