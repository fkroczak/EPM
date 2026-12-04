/** Entwürfe 7 und 8 · Infusionsplan anlegen, Plausibilität, freigeben, Vorbelegung, Vergleich, Verwerfen. */
import { expect, test } from "@playwright/test";
import { apiAls, eindeutig, merken, zustand } from "./hilfen";

test.use({ storageState: zustand("mediziner") });

test("Erster Plan, Freigabe, Folgeplan mit markierten Änderungen, Verwerfen", async ({ page }) => {
  const api = await apiAls("mediziner");
  const patient = await api.post("patienten/", { nachname: eindeutig("Plan"), vorname: "Paul", geburtsdatum: "1970-02-02" });
  await api.post("gewichte/", { patient: patient.id, gewicht_kg: "60.0", quelle: "telefonisch" });

  await page.goto(`/patienten/${patient.id}/plaene`);
  await expect(page.getByText("Noch kein Infusionsplan.")).toBeVisible();
  await page.getByTestId("aktenkopf").getByRole("button", { name: "Neuer Plan" }).click();
  const editor = page.getByTestId("plan-editor");
  await expect(editor).toContainText("Erster Plan dieses Patienten.");
  // erster Plan je kg Körpergewicht vorbelegt wie im Altsystem (60 kg)
  // Startwerte wie im Altsystem bzw. – nachdem die Praxis sie geändert hat (F190) – „nach Praxisvorgabe vom …“
  await expect(editor).toContainText(/Vorbelegt je kg Körpergewicht \(60,0 kg\) (wie im Altsystem|nach Praxisvorgabe vom \d{2}\.\d{2}\.\d{4})\./);
  for (const [feld, wert] of [["Menge Glucose in g", "210"], ["Menge Aminosäuren in g", "72"], ["Menge Lipide in g", "60"],
    ["Natrium", "78"], ["Kalium", "42"], ["Phosphat", "18"], ["Calcium", "9"], ["Magnesium", "12"]]) {
    await expect(editor.getByLabel(feld)).toHaveValue(wert);
  }
  // Humanalbumin in ml ohne Energie, Lipide 9,15 kcal/g
  await expect(editor.getByLabel("Menge Humanalbumin in ml")).toHaveValue("");

  await editor.getByLabel("Präparat", { exact: true }).selectOption({ label: "Sterofundin ISO" });
  await editor.getByLabel("Volumen", { exact: true }).fill("500");
  await editor.getByLabel("Präparat Glucose").selectOption({ label: "Glucose 70 %" });
  await editor.getByLabel("Menge Glucose in g").fill("160");
  await editor.getByLabel("Präparat Aminosäuren").selectOption({ label: "Glamin 13,4 %" });
  await editor.getByLabel("Menge Aminosäuren in g").fill("80");
  await editor.getByLabel("Präparat Lipide").selectOption({ label: "Clinoleic 20 %" });
  await editor.getByLabel("Menge Lipide in g").fill("60");
  await editor.getByLabel("Natrium").fill("78");
  await editor.getByLabel("Kalium").fill("40");
  await editor.getByLabel("Phosphat").fill("12");
  await editor.getByLabel("Calcium").fill("9");
  // Stabilität wie im Altsystem: Ca + Mg ≤ Mischbeutel ÷ 100 (2.100 ml → 21 mmol)
  await editor.getByLabel("Magnesium").fill("13");
  await expect(editor.getByTestId("ca-mg-stabilitaet")).toContainText("Calcium + Magnesium 22 mmol, Grenze 21 mmol (Mischbeutel ÷ 100): instabil");
  await expect(editor.getByTestId("plan-summe")).toContainText("Instabil: Calcium + Magnesium 22 mmol über 21 mmol");
  await editor.getByLabel("Magnesium").fill("6");
  await expect(editor.getByTestId("ca-mg-stabilitaet")).toContainText("Calcium + Magnesium 15 mmol, Grenze 21 mmol (Mischbeutel ÷ 100): stabil");
  await editor.getByLabel("Spurenelemente").selectOption({ label: "Addel N" });
  await editor.getByLabel("Katheterblock / Medikament").selectOption({ label: "Taurolin 2 %" });
  // Erweiterung: weiterer Bestandteil aus den Auswahllisten
  const weitere = editor.getByTestId("weitere-bestandteile");
  await weitere.getByRole("button", { name: "Bestandteil hinzufügen" }).click();
  await weitere.getByLabel("Bestandteil 1", { exact: true }).selectOption({ label: "Pantozol i.v. 40 mg" });
  await weitere.getByLabel("Menge 1").fill("100");
  await weitere.getByLabel("Einheit 1").fill("ml");
  await weitere.getByLabel("Häufigkeit 1").fill("täglich");
  await editor.getByRole("button", { name: "+ Soluvit N" }).click();
  await editor.getByRole("button", { name: "+ Vitalipid adult" }).click();
  await editor.getByLabel("Laufzeit").fill("12");
  await editor.getByTestId("infusionstage").getByLabel(/^PE.*\(Mischbeutel\)$/).fill("5");
  // wie auf der alten PDF: Mischbeutel = letztes Gewicht × 35 ml, Zusatzvolumen = Basislösung, Gesamtvolumen = Summe;
  // Laufzeit manuell, Rate = Gesamtvolumen ÷ Laufzeit (2.600 ÷ 12)
  await expect(editor.getByTestId("plan-mischbeutel")).toHaveValue("");
  await expect(editor.getByTestId("plan-volumen")).toContainText("leer = 2.100 ml (35 ml/kg × 60,0 kg)");
  await expect(editor.getByTestId("plan-zusatzvolumen")).toHaveValue("500");
  await expect(editor.getByTestId("plan-gesamtvolumen-wert")).toHaveText("2.600 ml");
  await expect(editor.getByTestId("plan-rate")).toHaveText("216,7 ml/h");
  // alle drei Volumen auch von Hand (27.10.2026); leer = wieder berechnet
  await editor.getByTestId("plan-mischbeutel").fill("1995");
  await expect(editor.getByTestId("plan-gesamtvolumen-wert")).toHaveText("2.495 ml");
  await editor.getByTestId("plan-gesamtvolumen").fill("2400");
  await expect(editor.getByTestId("plan-gesamtvolumen-wert")).toHaveText("2.400 ml");
  await expect(editor.getByTestId("plan-rate")).toHaveText("200 ml/h");
  await editor.getByTestId("plan-mischbeutel").fill("");
  await editor.getByTestId("plan-gesamtvolumen").fill("");
  await expect(editor.getByTestId("plan-gesamtvolumen-wert")).toHaveText("2.600 ml");
  // Protonenpumpenhemmer mit den Codes des Altsystems; Zeiten morgens/mittags/abends
  await expect(editor.getByRole("checkbox", { name: "Morgens" })).toBeDisabled();
  await editor.getByLabel("Präparat (Kurzinfusion)").selectOption({ label: "Pantozol® 40 mg" });
  await editor.getByRole("button", { name: "Als Entwurf speichern" }).click();
  await expect(editor.getByText("Bitte die Zeiten angeben (morgens, mittags, abends).")).toBeVisible();
  await editor.getByRole("checkbox", { name: "Morgens" }).check();
  await editor.getByRole("checkbox", { name: "Abends" }).check();
  await editor.getByRole("textbox", { name: "Kommentar" }).fill("Start der heimparenteralen Ernährung");
  const summe = editor.getByTestId("plan-summe");
  await expect(summe).toContainText("1.509 kcal"); // 160·4 + 80·4 + 60·9,15
  await expect(summe).toContainText(/25,[12] kcal\/kg/);
  await editor.getByRole("button", { name: "Als Entwurf speichern" }).click();

  await expect(page).toHaveURL(/\/plaene\?plan=\d+/);
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();
  const detail = page.getByTestId("plan-detail");
  // Ansicht wie PDF: die echte PDF aus der aktiven Dokumentvorlage (Text für Bildschirmleser liegt unter der Seite)
  const ansicht = detail.getByTestId("plan-ansicht");
  await expect(ansicht.getByTestId("ansicht-herkunft")).toContainText("Vorschau mit der aktiven Dokumentvorlage");
  const blatt = ansicht.getByTestId("pdf-text").first();
  await expect(blatt).toContainText(/E\s*N\s*T\s*W\s*U\s*R\s*F/);
  await expect(blatt).toContainText(/Aminosäuren\s+80\s+g\s+Glamin 13,4 %/);
  await expect(blatt).toContainText(/Kalorien\s+1\.509/);
  await expect(blatt).toContainText("Soluvit N | Vitalipid adult");
  await expect(blatt).toContainText("Taurolin 2 %");
  await expect(blatt).toContainText(/Pantozol i.v. 40 mg\s+100\s+ml\s+täglich/);
  await expect(blatt).toContainText(/Volumen\s+2\.100\s+500\s+2\.600\s+ml/);
  await expect(blatt).toContainText(/Laufmenge je Stunde\s+216,7\s+ml\/h/);
  await expect(blatt).toContainText("Pantozol® Kurzinfusion 1 Amp. 40 mg in 50 ml Trägerlösung · 1-0-1");
  await expect(detail.getByTestId("planvergleich")).toHaveCount(0);
  // seit F181 direkt neben der Liste in voller Spaltenhöhe (vorher kleine Vorschau, Fehlerliste 02.10.2026, 1.3):
  // eine Seite ganz, ohne Klick; „Groß ansehen“ öffnet sie im Dialog, „Herunterladen“ speichert sie
  const leser = ansicht.getByTestId("pdf-leser");
  await expect(leser).toBeVisible();
  expect((await ansicht.boundingBox())!.width).toBeGreaterThan(500);
  await expect(ansicht.getByTestId("pdf-seite").first()).toHaveAttribute("data-fertig", "1");
  await expect(leser.getByRole("button", { name: "Ganze Seite" })).toBeVisible();
  const [laden] = await Promise.all([page.waitForEvent("download"), ansicht.getByRole("button", { name: "Herunterladen" }).click()]);
  expect(laden.suggestedFilename()).toMatch(/^Infusionsplan-.*-Ansicht\.pdf$/);
  await ansicht.getByRole("button", { name: "Groß ansehen" }).click();
  const gross = page.getByRole("dialog").getByTestId("plan-gross");
  await expect(gross.getByTestId("pdf-leser").locator("canvas").first()).toBeVisible();
  await expect(gross.getByTestId("pdf-text").first()).toContainText(/Kalorien\s+1\.509/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Freigeben (Recht „Pläne freigeben“)
  await detail.getByRole("button", { name: "Freigeben" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Freigeben" }).click();
  await expect(page.getByText("Plan freigegeben.")).toBeVisible();
  await expect(page.getByTestId("planliste")).toContainText("aktuell gültig");
  await expect(detail).toContainText(/Freigegeben am .* von Dr\. med\. M\. Medizin/);
  await expect(detail.getByRole("button", { name: "Bearbeiten" })).toHaveCount(0);
  // nach der Freigabe zeigt die Akte das gespeicherte Original
  await expect(detail.getByTestId("ansicht-herkunft")).toContainText("Gespeicherte PDF der Freigabe · Prüfsumme stimmt");
  // gespeicherte PDF (F37): Prüfsumme wird vor der Anzeige geprüft, Seiten werden gezeichnet
  await detail.getByRole("button", { name: "PDF öffnen" }).click();
  const pdfDialog = page.getByRole("dialog");
  await expect(pdfDialog.getByTestId("pdf-pruefung")).toContainText("Prüfsumme stimmt: unverändert seit der Freigabe");
  await expect(pdfDialog.getByTestId("pdf-leser").locator("canvas").first()).toBeVisible();
  await expect(pdfDialog.getByTestId("pdf-leser")).toContainText("1 Seite");
  await page.keyboard.press("Escape");
  const freigegeben = (await api.get(`infusionsplaene/?patient=${patient.id}&status=aktuell`)).results[0];
  expect(freigegeben.pdf_sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(freigegeben.vorlage_version).toBeGreaterThanOrEqual(1);
  const dokumente = (await api.get(`dokumente/?patient=${patient.id}`)).results;
  expect(dokumente.map((d: { herkunft: string; mime: string; sha256: string }) => [d.herkunft, d.mime, d.sha256]))
    .toEqual([["system", "application/pdf", freigegeben.pdf_sha256]]);

  // Folgeplan: vorbelegt, Grenzwert wird im Backend geprüft, Änderungen markiert
  await page.getByTestId("aktenkopf").getByRole("button", { name: "Neuer Plan" }).click();
  await expect(editor).toContainText("Vorbelegt mit dem aktuellen Plan vom");
  await expect(editor.getByLabel("Menge Aminosäuren in g")).toHaveValue("80");
  await expect(editor.getByLabel("Präparat (Kurzinfusion)")).toHaveValue("1");
  await expect(editor.getByRole("checkbox", { name: "Morgens" })).toBeChecked();
  await expect(editor.getByRole("checkbox", { name: "Mittags" })).not.toBeChecked();
  await expect(editor.getByTestId("plan-rate")).toHaveText("216,7 ml/h");
  await editor.getByLabel("Menge Glucose in g").fill("2000");
  await expect(summe).toContainText("Glucose 2.000 g außerhalb");
  await editor.getByRole("button", { name: "Als Entwurf speichern" }).click();
  await expect(editor.getByText(/Wert außerhalb der Plausibilitätsgrenzen/)).toBeVisible();
  await editor.getByLabel("Menge Glucose in g").fill("160");
  await editor.getByLabel("Menge Aminosäuren in g").fill("90");
  await expect(editor.getByLabel("Menge Aminosäuren in g")).toHaveClass(/border-warn/);
  await expect(summe).toContainText("+40");
  await expect(summe).toContainText(/Geänderte Werte\s*1/);
  await editor.getByRole("button", { name: "Als Entwurf speichern" }).click();
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();

  // Umschalter heißt seit 16.10.2026 „Vergleich“ (mit Zahl der Änderungen); Standard: letzter freigegebener Plan
  await detail.getByRole("button", { name: /^Vergleich/ }).click();
  const vergleich = detail.getByTestId("planvergleich");
  await expect(vergleich).toContainText("2 Werte geändert gegenüber dem Plan vom");
  await expect(vergleich).toContainText("(letzter freigegebener Plan davor)");
  await expect(vergleich.getByTestId("vergleich-spalte")).toContainText("Aktuell gültig ·");
  const vergleichMit = detail.getByLabel("Vergleichen mit:");
  await expect(vergleichMit).toBeVisible();
  await expect(vergleichMit.locator("option:checked")).toContainText("aktuell gültig (Standard)");
  await expect(vergleich.getByRole("row").filter({ hasText: "Aminosäuren" })).toContainText("geändert");
  await expect(vergleich.getByRole("row").filter({ hasText: "Glucose" })).not.toContainText("geändert");

  // es gibt nur einen Entwurf je Patient: „Neuer Plan“ führt zum vorhandenen Entwurf
  await page.goto(`/patienten/${patient.id}/plaene/neu`);
  await expect(page.getByRole("heading", { name: "Entwurf bearbeiten" })).toBeVisible();
  await page.goto(`/patienten/${patient.id}/plaene`);
  // Aktenkopf: bei offenem Entwurf „Entwurf fortsetzen“ statt „Neuer Plan“ (08.10.2026)
  const kopfPlan = page.getByTestId("aktenkopf");
  await expect(kopfPlan.getByRole("button", { name: "Neuer Plan" })).toHaveCount(0);
  await kopfPlan.getByRole("button", { name: "Entwurf fortsetzen" }).click();
  await expect(page.getByRole("heading", { name: "Entwurf bearbeiten" })).toBeVisible();
  await page.goto(`/patienten/${patient.id}/plaene`);

  await detail.getByRole("button", { name: "Verwerfen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Verwerfen" }).click();
  await expect(page.getByText("Entwurf verworfen.")).toBeVisible();
  await expect(page.getByTestId("planliste").getByRole("listitem")).toHaveCount(1);

  // „Als Vorlage für neuen Plan“: ein früherer Plan mit allen Werten als Grundlage
  await detail.getByRole("button", { name: "Als Vorlage für neuen Plan" }).click();
  await expect(editor).toContainText("Vorlage geladen");
  await expect(editor.getByLabel("Menge Aminosäuren in g")).toHaveValue("80");
  await expect(editor.getByLabel("Phosphat")).toHaveValue("12");
  // Energie manuell setzen: gilt statt der berechneten, auch für die Grenzen
  await editor.getByLabel("Energie manuell").fill("1600");
  await expect(summe).toContainText("1.600 kcal (manuell)");
  await expect(summe).toContainText("berechnet wären 1.509 kcal");
  await editor.getByRole("button", { name: "Als Entwurf speichern" }).click();
  await expect(page.getByText("Entwurf gespeichert.").last()).toBeVisible();
  // auf den gespeicherten Entwurf warten (ein früherer Hinweis „Entwurf gespeichert.“ kann noch sichtbar sein)
  const entwurfVon = async () => (await api.get(`infusionsplaene/?patient=${patient.id}&status=entwurf`)).results[0];
  await expect.poll(async () => (await entwurfVon())?.kcal_manuell).toBe(1600);
  const ausVorlage = await entwurfVon();
  expect([ausVorlage.aminosaeuren_g, ausVorlage.phosphat_mmol, ausVorlage.magnesium_mmol]).toEqual([80, 12, 6]);
  expect([ausVorlage.kcal_manuell, ausVorlage.kcal, ausVorlage.kcal_berechnet]).toEqual([1600, 1600, 1509]);
  await detail.getByRole("button", { name: "Verwerfen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Verwerfen" }).click();
  await expect(page.getByTestId("planliste").getByRole("listitem")).toHaveCount(1);

  // „Leer beginnen“: alle Felder leer, Vergleich weiter gegen den aktuellen Plan
  await page.getByTestId("aktenkopf").getByRole("button", { name: "Neuer Plan" }).click();
  await expect(editor.getByLabel("Menge Aminosäuren in g")).toHaveValue("80");
  await editor.getByRole("button", { name: "Leer beginnen" }).click();
  await expect(editor).toContainText("Leer begonnen.");
  await expect(editor.getByLabel("Menge Aminosäuren in g")).toHaveValue("");
  await expect(editor.getByLabel("Phosphat")).toHaveValue("");
  await editor.getByRole("button", { name: "Als Entwurf speichern" }).click();
  await expect(page.getByText("Entwurf gespeichert.").last()).toBeVisible();
  await expect.poll(async () => (await entwurfVon())?.id ?? null).not.toBeNull();
  const leer = await entwurfVon();
  expect([leer.aminosaeuren_g, leer.phosphat_mmol, leer.basis_praeparat]).toEqual([null, null, null]);
  await detail.getByRole("button", { name: "Verwerfen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Verwerfen" }).click();
  await expect(page.getByTestId("planliste").getByRole("listitem")).toHaveCount(1);

  const plaene = await api.get(`infusionsplaene/?patient=${patient.id}`);
  expect(plaene.results.map((p: { status: string; aminosaeuren_g: string; kcal: number }) => [p.status, p.aminosaeuren_g, p.kcal]))
    .toEqual([["aktuell", 80, 1509]]);
  expect([plaene.results[0].phosphat_mmol, plaene.results[0].calcium_mmol, plaene.results[0].magnesium_mmol]).toEqual([12, 9, 6]);
  expect(plaene.results[0].vitamine_namen).toEqual(["Soluvit N", "Vitalipid adult"]);
  expect(plaene.results[0].positionen.map((x: { praeparat_name: string; menge: number; einheit: string; haeufigkeit: string }) =>
    [x.praeparat_name, x.menge, x.einheit, x.haeufigkeit])).toEqual([["Pantozol i.v. 40 mg", 100, "ml", "täglich"]]);
  expect([plaene.results[0].gesamtvolumen_ml, plaene.results[0].volumen_gewicht_kg, plaene.results[0].volumen_summe_ml,
    plaene.results[0].laufzeit_h, plaene.results[0].rate_ml_h]).toEqual([2100, 60, 2600, 12, 216.7]);
  expect([plaene.results[0].pantozol_stufe, plaene.results[0].pantozol_tage]).toEqual([1, 5]);
  expect([plaene.results[0].ca_mg_mmol, plaene.results[0].ca_mg_grenze_mmol, plaene.results[0].ca_mg_stabil]).toEqual([15, 21, true]);
  // Übersicht der Akte zeigt Gesamtvolumen und Rate des aktuellen Plans
  await page.goto(`/patienten/${patient.id}`);
  await expect(page.getByTestId("plan-volumen")).toContainText("Gesamtvolumen 2.600 ml · Rate 216,7 ml/h");
  await api.ende();
  merken("plan", { patient: patient.id });
});

test("Planvergleich: Standard ist der letzte freigegebene Plan, Vergleichsplan frei wählbar (16.10.2026)", async ({ page }) => {
  const api = await apiAls("mediziner");
  const patient = await api.post("patienten/", { nachname: eindeutig("Vergleich"), vorname: "Vera", geburtsdatum: "1972-04-04" });
  await api.post("gewichte/", { patient: patient.id, gewicht_kg: "60.0", quelle: "telefonisch" });
  const praeparate: { id: number; kategorie: string; name: string }[] = await api.get("praeparate/");
  const praeparat = (kategorie: string, name: string) => praeparate.find((x) => x.kategorie === kategorie && x.name === name)!.id;
  const tag = (vor: number) => new Date(Date.now() - vor * 86400000).toISOString().slice(0, 10);
  const datumDe = (iso: string) => iso.split("-").reverse().join(".");
  // zwei freigegebene Pläne (Glucose 120 g, dann 150 g), danach ein Entwurf mit 180 g
  const plan = async (vor: number, glucose: string, freigeben: boolean) => {
    const e = await api.post("infusionsplaene/entwurf/", { patient: patient.id });
    await api.patch(`infusionsplaene/${e.id}/`, {
      gueltig_ab: tag(vor), glucose_praeparat: praeparat("glucose", "Glucose"), glucose_g: glucose,
      aminosaeuren_praeparat: praeparat("aminosaeuren", "Glamin"), aminosaeuren_g: "70", laufzeit_h: "12",
    });
    if (freigeben) await api.post(`infusionsplaene/${e.id}/freigeben/`, {});
    return e.id as number;
  };
  const a = await plan(60, "120", true);
  const b = await plan(30, "150", true);
  const e = await plan(0, "180", false);
  // ein Plan eines anderen Patienten lässt sich nicht als Vergleich wählen
  const fremd = await api.post("patienten/", { nachname: eindeutig("Fremd"), vorname: "Felix", geburtsdatum: "1960-01-01" });
  const fremdPlan = await api.post("infusionsplaene/entwurf/", { patient: fremd.id });
  const abgelehnt = await api.roh.get(`/api/infusionsplaene/${e}/vergleich/?mit=${fremdPlan.id}`);
  expect(abgelehnt.status()).toBe(400);
  expect((await abgelehnt.json()).mit).toContain("desselben Patienten");
  await api.roh.delete(`/api/infusionsplaene/${fremdPlan.id}/`, { headers: await api.kopf() });

  await page.goto(`/patienten/${patient.id}/plaene?plan=${e}`);
  const detail = page.getByTestId("plan-detail");
  await detail.getByRole("button", { name: /^Vergleich/ }).click();
  const vergleich = detail.getByTestId("planvergleich");
  // Standard: der letzte freigegebene Plan (b, aktuell gültig)
  await expect(vergleich.getByTestId("vergleich-spalte")).toHaveText(`Aktuell gültig · ${datumDe(tag(30))}`);
  await expect(vergleich).toContainText("(letzter freigegebener Plan davor)");
  await expect(vergleich.getByRole("row").filter({ hasText: "Glucose" }).first()).toContainText("150 g");
  const auswahl = detail.getByLabel("Vergleichen mit:");
  await expect(auswahl.locator("option")).toHaveText([
    `${datumDe(tag(30))} · aktuell gültig (Standard)`, `${datumDe(tag(60))} · abgelöst`,
  ]);
  await expect(auswahl).toHaveValue(String(b));
  // älteren Plan wählen: Spaltenkopf, Werte und Zähler folgen der Auswahl
  await auswahl.selectOption(String(a));
  await expect(vergleich.getByTestId("vergleich-spalte")).toHaveText(`Abgelöst · ${datumDe(tag(60))}`);
  await expect(vergleich).toContainText("(gewählt)");
  await expect(vergleich.getByRole("row").filter({ hasText: "Glucose" }).first()).toContainText("120 g");
  await expect(vergleich.getByRole("row").filter({ hasText: "Glucose" }).first()).toContainText("geändert");
  // zurück zum Standard
  await auswahl.selectOption(String(b));
  await expect(vergleich.getByTestId("vergleich-spalte")).toHaveText(`Aktuell gültig · ${datumDe(tag(30))}`);
  // ein anderer Plan in der Liste: Auswahl beginnt wieder beim Standard (für b ist das a), der Entwurf ist wählbar
  await page.getByTestId("planliste").getByRole("button").filter({ hasText: datumDe(tag(30)) }).click();
  await expect(vergleich.getByTestId("vergleich-spalte")).toHaveText(`Abgelöst · ${datumDe(tag(60))}`);
  await expect(auswahl.locator("option")).toHaveText([
    `${datumDe(tag(0))} · Entwurf`, `${datumDe(tag(60))} · abgelöst (Standard)`,
  ]);

  // Plan-Editor: Markierung gegen den letzten freigegebenen Plan (b)
  await page.goto(`/patienten/${patient.id}/plaene/${e}/bearbeiten`);
  const editor = page.getByTestId("plan-editor");
  await expect(editor.getByTestId("plan-vergleichsbasis")).toContainText(`gegenüber dem letzten freigegebenen Plan vom ${datumDe(tag(30))}`);
  await expect(editor.getByLabel("Menge Glucose in g")).toHaveClass(/border-warn/);
  await expect(editor.getByRole("row").filter({ hasText: "Glucose" }).first()).toContainText("150");
  await expect(editor.getByLabel("Menge Aminosäuren in g")).not.toHaveClass(/border-warn/);
  // aufräumen: keinen offenen Entwurf zurücklassen
  await api.roh.delete(`/api/infusionsplaene/${e}/`, { headers: await api.kopf() });
  await api.ende();
});

test("Mitarbeiter sieht Pläne, legt aber keine an", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: zustand("mitarbeiter"), ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  await page.goto("/patienten");
  await page.getByTestId("patientenliste").getByRole("link", { name: "Musterfrau, Erika" }).click();
  await page.getByRole("navigation", { name: "Aktenbereiche" }).getByRole("link", { name: /^Infusionspläne/ }).click();
  await expect(page.getByTestId("planliste")).toContainText("Entwurf");
  await expect(page.getByRole("button", { name: "Neuer Plan" })).toHaveCount(0);
  await expect(page.getByTestId("plan-detail").getByRole("button", { name: "Freigeben" })).toHaveCount(0);
  await ctx.close();
});

test("Hinweise aus Labor und Gewicht im Plan-Editor: kein Labor, Wert außerhalb des Referenzbereichs mit Verlauf (F187)", async ({ page }) => {
  const api = await apiAls("mediziner");
  const patient = await api.post("patienten/", { nachname: eindeutig("Hinweis"), vorname: "Hanna", geburtsdatum: "1971-03-03" });
  await api.post("gewichte/", { patient: patient.id, gewicht_kg: "60.0", quelle: "telefonisch" });
  await page.goto(`/patienten/${patient.id}/plaene/neu`);
  const hinweise = page.getByTestId("plan-hinweise");
  // noch kein Labor: Hinweis mit Weg zur Blutuntersuchung
  await expect(hinweise).toContainText("Noch kein Laborbefund in der Akte.");
  await hinweise.getByRole("button", { name: "Blutuntersuchung anfordern" }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Schreiben und E-Mail" })).toBeVisible();
  await page.keyboard.press("Escape");
  // Magnesium unter dem Referenzbereich, fallend; Ferritin kommt im Plan nicht vor und bleibt außen vor
  const parameter = await api.get("laborparameter/?aktiv=true");
  const id = (name: string) => parameter.find((p: { name: string }) => p.name === name).id;
  const tag = (vor: number) => new Date(Date.now() - vor * 86400000).toISOString().slice(0, 10);
  for (const [vor, mg] of [[60, "0.90"], [30, "0.75"], [0, "0.58"]] as const) {
    await api.post("laborbefunde/", { patient: patient.id, abgenommen_am: tag(vor), werte: [
      { parameter: id("Magnesium"), wert: mg, referenz_von: "0.66", referenz_bis: "1.07" },
      { parameter: id("Ferritin"), wert: "5", referenz_von: "30", referenz_bis: "400" },
    ] });
  }
  await page.reload();
  // der erste Plan ist je kg vorbelegt – Magnesium kommt also vor
  const mg = hinweise.locator('[data-art="labor"]').filter({ hasText: "Magnesium" });
  await expect(mg).toContainText(/Magnesium 0,58 mmol\/l am \d{2}\.\d{2}\.\d{4} – unter dem Referenzbereich \(0,66–1,07\)\. Bitte prüfen\./);
  await expect(mg).toContainText("Verlauf: 0,9");
  await expect(mg).toContainText("fallend");
  await expect(hinweise).not.toContainText("Ferritin");
  await expect(hinweise).not.toContainText("Noch kein Laborbefund");
  await expect(hinweise).toContainText("EPM schlägt keine Mengen vor");
  // fehlt im Katalog der Referenzbereich, sagt der Editor, dass die Hinweise unvollständig sind – mit Weg zum Katalog (F190)
  const fehlt = hinweise.locator('[data-art="referenz_fehlt"]');
  await expect(fehlt).toContainText("ist kein Referenzbereich hinterlegt");
  await expect(fehlt.getByRole("link", { name: "Referenzbereiche im Laborkatalog nachtragen" }))
    .toHaveAttribute("href", "/admin/vorlagen?bereich=kataloge&labor=ohne_referenz");
  // ohne Magnesium im Formular verschwindet der Hinweis
  await page.getByTestId("plan-editor").getByLabel("Magnesium").fill("");
  await expect(hinweise.locator('[data-art="labor"]').filter({ hasText: "Magnesium" })).toHaveCount(0);
  await api.ende();
});

test("Mengen je kg nach Praxisvorgabe: unter Vorlagen › Grenzwerte geändert, im Plan-Editor angewandt (F190)", async ({ page }) => {
  const admin = await apiAls("admin");
  const vorher = await admin.get("einstellungen/");
  await admin.patch("einstellungen/", { vorgabe_glucose_g_kg: "4" });
  try {
    const api = await apiAls("mediziner");
    const patient = await api.post("patienten/", { nachname: eindeutig("Vorgabe"), vorname: "Vera", geburtsdatum: "1965-06-06" });
    await api.post("gewichte/", { patient: patient.id, gewicht_kg: "60.0", quelle: "telefonisch" });
    await api.ende();
    await page.goto(`/patienten/${patient.id}/plaene/neu`);
    const editor = page.getByTestId("plan-editor");
    await expect(editor).toContainText(/Vorbelegt je kg Körpergewicht \(60,0 kg\) nach Praxisvorgabe vom \d{2}\.\d{2}\.\d{4}\./);
    await expect(editor.getByLabel("Menge Glucose in g")).toHaveValue("240"); // 60 × 4
    await editor.getByLabel("Menge Glucose in g").fill("100");
    await editor.getByRole("button", { name: "Mengen nach Praxisvorgabe" }).click();
    await expect(editor.getByLabel("Menge Glucose in g")).toHaveValue("240");
    await expect(page.getByTestId("praxisvorgabe-stand")).toContainText("nach Praxisvorgabe vom");
  } finally {
    await admin.patch("einstellungen/", { vorgabe_glucose_g_kg: vorher.vorgabe_glucose_g_kg });
    await admin.ende();
  }
});
