/**
 * Einrichtungsassistent einer neuen Installation (Plan „EPM neutral“, Stufe 3).
 *
 * Vor der ersten Anmeldung: Einrichtungscode (steht auf der Server-Konsole) → ersten Admin anlegen → normal anmelden.
 * Danach als Admin unter /einrichtung: Firmierung, Adresse, Logo und Farben, Dokumentvorlagen, Funktionen,
 * Praxisregeln, Server (Sicherung, Updates, KI), Benutzer → „Einrichtung abschließen“. Die Oberfläche zeigt jede
 * Änderung sofort (Name, Logo, Farben in der Seitenleiste). Bestehende Server (DSKM/RGC) sehen den Assistenten nie.
 */
import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate } from "react-router";
import { ApiFehler, api } from "@/lib/api";
import type { Feldfehler } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Auswahl, Eingabe, Feld, Karte, Knopf, KnopfLink, Laden, Meldung, Seitenkopf, Textfeld, cx } from "@/components/ui/basis";
import { Icon } from "@/components/ui/icon";
import { Seite } from "@/components/layout/Shell";
import { Rahmen } from "./Anmeldung";
import { STATUS } from "@/lib/einrichtung";
import type { EinrichtungStatus } from "@/lib/einrichtung";

type Eintrag = { id: string; titel: string };
type Daten = EinrichtungStatus & {
  firma: { kuerzel: string; name: string; kurzname: string } | null;
  adresse: Record<string, string>;
  design: { farben: { akzent?: string; hintergrund?: string } };
  funktionen: { an: string[]; aus: string[]; sprachen: string[]; zuschaltbar: Eintrag[]; abschaltbar: Eintrag[];
    alle_sprachen: Eintrag[] };
  regeln: Record<string, string | number>;
  bundeslaender: Eintrag[];
};

function fehlerVon(e: unknown): { text: string; felder: Feldfehler } {
  if (e instanceof ApiFehler) return { text: Object.keys(e.felder).length ? "" : e.message, felder: e.felder };
  return { text: "Keine Verbindung zum Server.", felder: {} };
}

/* ---------------------------------------------------------------- vor der Anmeldung: Code und erster Admin */

export function ErsterAdmin({ status }: { status: EinrichtungStatus }) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [f, setF] = useState({ benutzername: "", titel: "", vorname: "", nachname: "", kennwort: "", wiederholung: "" });
  const [fehler, setFehler] = useState<{ text: string; felder: Feldfehler }>({ text: "", felder: {} });
  const [laedt, setLaedt] = useState(false);
  const neu = () => qc.invalidateQueries({ queryKey: STATUS });

  const codeSenden = async (e: FormEvent) => {
    e.preventDefault();
    setLaedt(true);
    try {
      await api("einrichtung/code/", { body: { code }, ohneAbmeldeSignal: true });
      setFehler({ text: "", felder: {} });
      await neu();
    } catch (err) {
      setFehler(fehlerVon(err));
    } finally {
      setLaedt(false);
    }
  };
  const adminSenden = async (e: FormEvent) => {
    e.preventDefault();
    if (f.kennwort !== f.wiederholung) {
      setFehler({ text: "", felder: { wiederholung: "Die beiden Passwörter stimmen nicht überein." } });
      return;
    }
    setLaedt(true);
    try {
      const { wiederholung: _, ...daten } = f;
      await api("einrichtung/admin/", { body: daten, ohneAbmeldeSignal: true });
      await neu();
    } catch (err) {
      setFehler(fehlerVon(err));
    } finally {
      setLaedt(false);
    }
  };
  const feld = (name: keyof typeof f, label: string, extra: Record<string, unknown> = {}) => (
    <Feld label={label} fehler={fehler.felder[name]} pflicht={name !== "titel"}>
      {(p) => <Eingabe {...p} {...extra} value={f[name]} onChange={(e) => setF({ ...f, [name]: e.target.value })} />}
    </Feld>
  );

  return (
    <Rahmen>
      {!status.code_ok ? (
        <form className="flex flex-col gap-4" onSubmit={codeSenden} noValidate data-testid="einrichtung-code">
          <h1 className="m-0 text-[1.375rem] font-semibold">EPM einrichten</h1>
          <p className="m-0 text-sm leading-normal text-text2">
            Willkommen! Bitte den <b>Einrichtungscode</b> eingeben. Er stand am Ende der Installation auf dem Server;
            einen neuen gibt es dort mit <code>sudo epm-einrichtung code</code>.
          </p>
          <Feld label="Einrichtungscode" fehler={fehler.felder.code}>
            {(p) => <Eingabe {...p} inputMode="numeric" autoComplete="one-time-code" placeholder="0000-0000-0000"
              value={code} onChange={(e) => setCode(e.target.value)} autoFocus />}
          </Feld>
          {fehler.text ? <Meldung art="fehler">{fehler.text}</Meldung> : null}
          <Knopf type="submit" variante="pri" className="w-full" laedt={laedt} disabled={code.replace(/\D/g, "").length !== 12}>
            Weiter
          </Knopf>
        </form>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={adminSenden} noValidate data-testid="einrichtung-admin">
          <h1 className="m-0 text-[1.375rem] font-semibold">Ersten Admin anlegen</h1>
          <p className="m-0 text-sm leading-normal text-text2">
            Mit diesem Zugang richtest du EPM ein und legst danach alle weiteren Benutzer an.
          </p>
          {feld("benutzername", "Benutzername", { autoComplete: "username", autoFocus: true })}
          <div className="grid grid-cols-[6rem_1fr] gap-3">
            {feld("titel", "Titel")}
            {feld("vorname", "Vorname")}
          </div>
          {feld("nachname", "Nachname")}
          {feld("kennwort", "Passwort", { type: "password", autoComplete: "new-password" })}
          {feld("wiederholung", "Passwort wiederholen", { type: "password", autoComplete: "new-password" })}
          {fehler.text ? <Meldung art="fehler">{fehler.text}</Meldung> : null}
          <Knopf type="submit" variante="pri" className="w-full" laedt={laedt}>Admin anlegen</Knopf>
        </form>
      )}
    </Rahmen>
  );
}

/* ---------------------------------------------------------------- angemeldet: die Schritte */

export function Einrichtung() {
  const qc = useQueryClient();
  const { neuLaden, ich } = useAuth();
  const daten = useQuery({ queryKey: ["einrichtung-daten"], queryFn: () => api<Daten>("einrichtung/daten/") });
  const [schritt, setSchritt] = useState<string>("");
  useEffect(() => sessionStorage.setItem("epm-einrichtung-gesehen", "1"), []);
  const d = daten.data;
  useEffect(() => {
    if (d && !schritt) setSchritt(d.schritte?.find((s) => !d.erledigt?.includes(s.id))?.id ?? "abschluss");
  }, [d, schritt]);

  if (ich?.rolle !== "admin") return <Navigate to="/" replace />;
  if (daten.error instanceof ApiFehler && daten.error.status === 403) return <Navigate to="/" replace />;
  if (!d) return <Seite pfad={[{ text: "Einrichtung" }]}><Laden /></Seite>;

  const schritte = (d.schritte ?? []).filter((s) => s.id !== "admin");
  const erledigt = new Set(d.erledigt ?? []);
  const weiter = async (neu: Daten) => {
    qc.setQueryData(["einrichtung-daten"], neu);
    await qc.invalidateQueries({ queryKey: STATUS });
    await neuLaden();   // Name, Farben, Funktionen sofort in der Oberfläche
    const i = schritte.findIndex((s) => s.id === schritt);
    setSchritt(schritte[i + 1]?.id ?? "abschluss");
  };
  const props = { d, weiter };

  return (
    <Seite pfad={[{ text: "Einrichtung" }]}>
      <Seitenkopf titel="EPM einrichten" unter="Schritt für Schritt – alles lässt sich später unter Administration ändern." />
      <div className="grid gap-5 md:grid-cols-[15rem_1fr] items-start">
        <nav aria-label="Schritte" className="flex flex-col gap-1" data-testid="einrichtung-schritte">
          {[...schritte, { id: "abschluss", titel: "Abschließen" }].map((s, i) => (
            <button key={s.id} type="button" onClick={() => setSchritt(s.id)}
              aria-current={s.id === schritt ? "step" : undefined}
              className={cx("btn geist justify-start text-left", s.id === schritt && "bg-akzent-weich font-semibold")}>
              <span className={cx("inline-flex w-5 h-5 shrink-0 items-center justify-center rounded-full text-xs border",
                erledigt.has(s.id) ? "bg-akzent text-white border-transparent" : "border-rand")}>
                {erledigt.has(s.id) ? <Icon name="haken" groesse={12} /> : i + 1}
              </span>
              {s.titel}
            </button>
          ))}
        </nav>
        <Karte className="px-5 py-[1.125rem] flex flex-col gap-4" data-testid={`einrichtung-${schritt}`}>
          {schritt === "firma" ? <SchrittFirma {...props} />
            : schritt === "adresse" ? <SchrittAdresse {...props} />
            : schritt === "design" ? <SchrittDesign {...props} />
            : schritt === "vorlagen" ? <SchrittVerweis {...props} id="vorlagen" titel="Dokumentvorlagen"
                text={<>Die mitgelieferten Vorlagen (Briefe, Aufnahmebogen, Einwilligungen …) sind neutral und stehen im
                  <b> Entwurfsmodus</b>: Lücken in [eckigen Klammern] bitte ergänzen und jede Vorlage veröffentlichen.
                  Absender und Anschrift kommen aus dem Briefkopf.</>}
                links={[["Dokumentvorlagen öffnen", "/admin/vorlagen/dokumente"], ["Briefkopf und Logo", "/admin/vorlagen"]]} />
            : schritt === "funktionen" ? <SchrittFunktionen {...props} />
            : schritt === "regeln" ? <SchrittRegeln {...props} />
            : schritt === "server" ? <SchrittVerweis {...props} id="server" titel="Server, Sicherung, Updates, KI"
                text={<>Bitte die <b>Sicherung</b> einrichten (Ziel, Zeitplan, Wiederherstellung testen) und unter System
                  den Zugang, den Update-Kanal und die Zeit für Wartungen prüfen. Die KI ist optional und läuft nur auf
                  diesem Server.</>}
                links={[["Backup", "/admin/backup"], ["System", "/admin/system"], ["KI", "/admin/ki"]]} />
            : schritt === "benutzer" ? <SchrittVerweis {...props} id="benutzer" titel="Benutzer"
                text={<>Weitere Benutzer anlegen: Jede Person bekommt ein Einmal-Passwort und legt bei der ersten
                  Anmeldung ihr eigenes fest. Rollen bestimmen, was jemand sehen und tun darf.</>}
                links={[["Benutzer verwalten", "/admin/benutzer"]]} />
            : <SchrittAbschluss d={d} schritte={schritte} />}
        </Karte>
      </div>
    </Seite>
  );
}

type SchrittProps = { d: Daten; weiter: (neu: Daten) => Promise<void> };

function useSenden(pfad: string, weiter: SchrittProps["weiter"]) {
  const [fehler, setFehler] = useState<{ text: string; felder: Feldfehler }>({ text: "", felder: {} });
  const [laedt, setLaedt] = useState(false);
  const senden = async (body: unknown) => {
    setLaedt(true);
    try {
      const neu = await api<Daten>(`einrichtung/${pfad}/`, { body });
      setFehler({ text: "", felder: {} });
      await weiter(neu);
    } catch (err) {
      setFehler(fehlerVon(err));
    } finally {
      setLaedt(false);
    }
  };
  return { fehler, laedt, senden };
}

function Kopf({ titel, children }: { titel: string; children?: ReactNode }) {
  return (
    <>
      <h2 className="m-0 text-lg font-semibold">{titel}</h2>
      {children ? <p className="m-0 text-sm leading-normal text-text2">{children}</p> : null}
    </>
  );
}

function Fuss({ laedt, fehler, text = "Speichern und weiter" }: { laedt: boolean; fehler: string; text?: string }) {
  return (
    <>
      {fehler ? <Meldung art="fehler">{fehler}</Meldung> : null}
      <div><Knopf type="submit" variante="pri" laedt={laedt}>{text}</Knopf></div>
    </>
  );
}

function SchrittFirma({ d, weiter }: SchrittProps) {
  const { fehler, laedt, senden } = useSenden("firma", weiter);
  const [f, setF] = useState({ name: d.firma?.name ?? "", kurzname: d.firma?.kurzname ?? "" });
  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); void senden(f); }}>
      <Kopf titel="Firmierung">Name der Praxis bzw. Firma, wie er in EPM und auf Dokumenten erscheint.</Kopf>
      <Feld label="Name" pflicht fehler={fehler.felder.name} hinweis="z. B. „Privatpraxis Dr. med. Anna Muster“">
        {(p) => <Eingabe {...p} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />}
      </Feld>
      <Feld label="Kurzname" pflicht fehler={fehler.felder.kurzname} hinweis="für die Seitenleiste, z. B. „Praxis Muster“">
        {(p) => <Eingabe {...p} maxLength={40} value={f.kurzname} onChange={(e) => setF({ ...f, kurzname: e.target.value })} />}
      </Feld>
      <Fuss laedt={laedt} fehler={fehler.text} />
    </form>
  );
}

const ADRESSE: [string, string, boolean?][] = [
  ["name", "Absender (Name)", true], ["strasse", "Straße und Hausnummer", true], ["plz", "PLZ", true], ["ort", "Ort", true],
  ["telefon", "Telefon"], ["fax", "Fax"], ["email", "E-Mail"], ["internet", "Internet"],
  ["vorstand", "Inhaber bzw. Praxisinhaber"], ["bankverbindung", "Bankverbindung"], ["fusszeile", "Fußzeile"],
];

function SchrittAdresse({ d, weiter }: SchrittProps) {
  const { fehler, laedt, senden } = useSenden("adresse", weiter);
  const [f, setF] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(ADRESSE.map(([k]) => [k, d.adresse[k] ?? ""])),
    name: d.adresse.name || d.firma?.name || "",
  }));
  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); void senden(f); }}>
      <Kopf titel="Adresse und Kontakt">Der Briefkopf auf Briefen, Rechnungen und Formularen.</Kopf>
      <div className="grid gap-3 sm:grid-cols-2">
        {ADRESSE.map(([k, label, pflicht]) => (
          <Feld key={k} label={label} pflicht={pflicht} fehler={fehler.felder[k]}
            className={["name", "fusszeile", "bankverbindung"].includes(k) ? "sm:col-span-2" : undefined}>
            {(p) => k === "fusszeile" || k === "bankverbindung"
              ? <Textfeld {...p} rows={2} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
              : <Eingabe {...p} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}
          </Feld>
        ))}
      </div>
      <Fuss laedt={laedt} fehler={fehler.text} />
    </form>
  );
}

function SchrittDesign({ d, weiter }: SchrittProps) {
  const { fehler, laedt, senden } = useSenden("design", weiter);
  const [akzent, setAkzent] = useState(d.design.farben.akzent ?? "");
  const [hintergrund, setHintergrund] = useState(d.design.farben.hintergrund ?? "");
  const [logo, setLogo] = useState<{ text: string; art: "ok" | "fehler" } | null>(null);
  const hochladen = async (datei: File | undefined) => {
    if (!datei) return;
    const form = new FormData();
    form.append("datei", datei);
    try {
      await api("briefkopf/logo/", { form });
      setLogo({ text: "Logo gespeichert.", art: "ok" });
    } catch (err) {
      setLogo({ text: fehlerVon(err).text || "Das Logo ließ sich nicht speichern.", art: "fehler" });
    }
  };
  const farbe = (label: string, wert: string, setzen: (w: string) => void, hinweis: string) => (
    <Feld label={label} hinweis={hinweis}>
      {(p) => (
        <div className="flex items-center gap-2">
          <input type="color" aria-label={`${label} wählen`} value={wert || "#24535C"} onChange={(e) => setzen(e.target.value)}
            className="h-9 w-12 rounded border border-rand bg-transparent" />
          <Eingabe {...p} className="w-32" placeholder="Standard" value={wert} onChange={(e) => setzen(e.target.value)} />
          {wert ? <Knopf klein variante="geist" onClick={() => setzen("")}>Standard</Knopf> : null}
        </div>
      )}
    </Feld>
  );
  return (
    <form className="flex flex-col gap-4" noValidate
      onSubmit={(e) => { e.preventDefault(); void senden({ farben: { akzent, hintergrund } }); }}>
      <Kopf titel="Logo und Farben">Das Logo erscheint in der Seitenleiste und auf Dokumenten; die Farben gelten für
        alle, die in „Mein Konto“ das Farbschema „Standard“ nutzen.</Kopf>
      <Feld label="Logo" hinweis="PNG, JPG oder SVG – am besten mit transparentem Hintergrund">
        {(p) => <input {...p} type="file" accept="image/png,image/jpeg,image/svg+xml" onChange={(e) => void hochladen(e.target.files?.[0])} />}
      </Feld>
      {logo ? <Meldung art={logo.art}>{logo.text}</Meldung> : null}
      {farbe("Akzentfarbe", akzent, setAkzent, "Knöpfe, Links und Markierungen")}
      {farbe("Hintergrund", hintergrund, setHintergrund, "Grundfläche der Seiten (hell wählen)")}
      <Fuss laedt={laedt} fehler={fehler.text} />
    </form>
  );
}

function SchrittFunktionen({ d, weiter }: SchrittProps) {
  const { fehler, laedt, senden } = useSenden("funktionen", weiter);
  const [an, setAn] = useState(new Set(d.funktionen.an));
  const [aus, setAus] = useState(new Set(d.funktionen.aus));
  const [sprachen, setSprachen] = useState(new Set(d.funktionen.sprachen.length ? d.funktionen.sprachen : ["de"]));
  const umschalten = (menge: Set<string>, setzen: (m: Set<string>) => void, id: string) => {
    const neu = new Set(menge);
    if (neu.has(id)) neu.delete(id); else neu.add(id);
    setzen(neu);
  };
  const box = (id: string, titel: string, an: boolean, aendern: () => void, aus = false) => (
    <label key={id} className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-[0.1875rem]" checked={an} onChange={aendern} disabled={aus} />
      <span>{titel}</span>
    </label>
  );
  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault();
      void senden({ an: [...an], aus: [...aus], sprachen: [...sprachen] }); }}>
      <Kopf titel="Funktionen">Was in EPM zu sehen ist. Ausgeschaltete Bereiche verschwinden aus Menü und Akte; die
        Daten bleiben erhalten, wenn ein Bereich später wieder eingeschaltet wird.</Kopf>
      <fieldset className="flex flex-col gap-2 border-0 p-0 m-0">
        <legend className="text-sm font-semibold mb-1">Bereiche</legend>
        {d.funktionen.abschaltbar.map((b) => box(b.id, b.titel, !aus.has(b.id), () => umschalten(aus, setAus, b.id)))}
      </fieldset>
      <fieldset className="flex flex-col gap-2 border-0 p-0 m-0">
        <legend className="text-sm font-semibold mb-1">Zusätzliche Funktionen</legend>
        {d.funktionen.zuschaltbar.map((b) => box(b.id, b.titel, an.has(b.id), () => umschalten(an, setAn, b.id)))}
      </fieldset>
      <fieldset className="flex flex-col gap-2 border-0 p-0 m-0">
        <legend className="text-sm font-semibold mb-1">Sprachen der Oberfläche</legend>
        {d.funktionen.alle_sprachen.map((s) => box(s.id, s.titel, sprachen.has(s.id),
          () => umschalten(sprachen, setSprachen, s.id), s.id === "de"))}
      </fieldset>
      <Fuss laedt={laedt} fehler={fehler.text} />
    </form>
  );
}

const ZAHLEN: [string, string, string][] = [
  ["aufbewahrung_jahre", "Aufbewahrung nach Abschluss der Akte", "Jahre (gesetzlich mindestens 10)"],
  ["wiedervorlage_tage", "Wiedervorlage nach", "Tagen"],
  ["kontakt_bald_monate", "Kontakt bald fällig nach", "Monaten"],
  ["kontakt_ueberfaellig_monate", "Kontakt überfällig nach", "Monaten"],
];

function SchrittRegeln({ d, weiter }: SchrittProps) {
  const { fehler, laedt, senden } = useSenden("regeln", weiter);
  const [f, setF] = useState<Record<string, string | number>>({ ...d.regeln });
  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); void senden(f); }}>
      <Kopf titel="Praxisregeln">Feiertage im Kalender, Aufbewahrung und Fristen.</Kopf>
      <Feld label="Feiertage nach Bundesland" fehler={fehler.felder.feiertage_land}>
        {(p) => (
          <Auswahl {...p} value={String(f.feiertage_land)} onChange={(e) => setF({ ...f, feiertage_land: e.target.value })}>
            {d.bundeslaender.map((b) => <option key={b.id} value={b.id}>{b.titel}</option>)}
          </Auswahl>
        )}
      </Feld>
      <div className="grid gap-3 sm:grid-cols-2">
        {ZAHLEN.map(([k, label, einheit]) => (
          <Feld key={k} label={label} hinweis={einheit} fehler={fehler.felder[k]}>
            {(p) => <Eingabe {...p} type="number" min={1} className="w-28" value={f[k]}
              onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })} />}
          </Feld>
        ))}
      </div>
      <Fuss laedt={laedt} fehler={fehler.text} />
    </form>
  );
}

function SchrittVerweis({ id, titel, text, links, d, weiter }: SchrittProps & {
  id: string; titel: string; text: ReactNode; links: [string, string][];
}) {
  const { fehler, laedt, senden } = useSenden("erledigt", weiter);
  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); void senden({ schritt: id }); }}>
      <Kopf titel={titel} />
      <p className="m-0 text-sm leading-normal">{text}</p>
      <div className="flex flex-wrap gap-2">
        {links.map(([t, zu]) => <KnopfLink key={zu} to={zu} icon="zahnrad">{t}</KnopfLink>)}
      </div>
      <p className="m-0 text-[0.8125rem] gedaempft">Über die Leiste oben kommst du jederzeit hierher zurück.</p>
      <Fuss laedt={laedt} fehler={fehler.text}
        text={(d.erledigt ?? []).includes(id) ? "Weiter" : "Erledigt – weiter"} />
    </form>
  );
}

function SchrittAbschluss({ d, schritte }: { d: Daten; schritte: Eintrag[] }) {
  const qc = useQueryClient();
  const [fehler, setFehler] = useState("");
  const [laedt, setLaedt] = useState(false);
  const [fertig, setFertig] = useState(false);
  const offen = schritte.filter((s) => !(d.erledigt ?? []).includes(s.id));
  const abschliessen = async () => {
    setLaedt(true);
    try {
      await api("einrichtung/abschliessen/", { method: "POST" });
      await qc.invalidateQueries({ queryKey: STATUS });
      setFertig(true);
    } catch (err) {
      setFehler(fehlerVon(err).text || "Das hat nicht geklappt.");
    } finally {
      setLaedt(false);
    }
  };
  if (fertig) return <Navigate to="/" replace />;
  return (
    <>
      <Kopf titel="Einrichtung abschließen">Danach ist der Assistent gesperrt; alle Einstellungen bleiben unter
        Administration änderbar.</Kopf>
      {offen.length ? (
        <Meldung art="warn">Noch offen: {offen.map((s) => s.titel).join(", ")}. Firmierung und Adresse sind Pflicht,
          der Rest geht auch später.</Meldung>
      ) : <Meldung art="ok">Alle Schritte sind erledigt.</Meldung>}
      {fehler ? <Meldung art="fehler">{fehler}</Meldung> : null}
      <div><Knopf variante="pri" laedt={laedt} onClick={() => void abschliessen()} data-testid="einrichtung-abschliessen">
        Einrichtung abschließen</Knopf></div>
    </>
  );
}
