/** Logo aus „Vorlagen › Briefkopf und Logo“ – je Firma (11.10.2026). Ohne Upload das mitgelieferte Logo der Firma
 *  (``Firma.logo_mitgeliefert``: Stiftungslogo bzw. Logo der Regeneration Clinic, in „Dunkel“ hell gezeichnet), ohne
 *  mitgeliefertes Logo ein neutrales EPM-Zeichen (Plan „EPM neutral“, Stufe 1). */
import { useState } from "react";
import type { CSSProperties } from "react";
import { useAuth } from "@/lib/auth";
import stiftungLogo from "@/logo-stiftung.png";
import rgcLogo from "@/logo-rgc.png";
import rgcLogoHell from "@/logo-rgc-hell.png";

export const LOGO_URL = "/api/briefkopf/logo/";

const MITGELIEFERT: Record<string, { hell: string; dunkel?: string; name: string }> = {
  stiftung: { hell: stiftungLogo, name: "Deutsche Stiftung Krankheitsbedingte Mangelernährung" },
  rgc: { hell: rgcLogo, dunkel: rgcLogoHell, name: "Regeneration Clinic" },
};

/** Neutrales Zeichen, solange eine Firma weder ein Logo hochgeladen noch ein mitgeliefertes hat */
function NeutralesLogo({ className, style, alt }: { className?: string; style?: CSSProperties; alt: string }) {
  return (
    <span className={className} style={{ display: "flex", alignItems: "center", ...style }} role="img" aria-label={alt}
      data-testid="logo-neutral">
      <svg viewBox="0 0 120 40" style={{ height: "100%", maxWidth: "100%" }} aria-hidden="true">
        <rect x="1" y="1" width="38" height="38" rx="9" fill="var(--akzent)" />
        <path d="M12 20h16M20 12v16" stroke="var(--auf-akzent)" strokeWidth="4" strokeLinecap="round" />
        <text x="48" y="28" fontSize="22" fontWeight="700" fill="var(--tinte)" fontFamily="inherit">EPM</text>
      </svg>
    </span>
  );
}

export function Logo({ className, style, version, firma, name, mitgeliefert }: {
  className?: string; style?: CSSProperties; version?: string;
  /** Kürzel der Firma; ohne Angabe das Logo der aktiven Firma */
  firma?: string; name?: string;
  /** mitgeliefertes Logo („stiftung“, „rgc“); ohne Angabe das der Firma */
  mitgeliefert?: string;
}) {
  const { ich } = useAuth();
  const [fehlt, setFehlt] = useState<string | null>(null);
  const kuerzel = firma ?? ich?.firma;
  const schluessel = mitgeliefert ?? ich?.firmen?.find((f) => f.kuerzel === kuerzel)?.logo ?? "";
  const eigen = MITGELIEFERT[schluessel];
  const stil = { objectFit: "contain" as const, objectPosition: "left center", ...style };
  const alt = name ?? eigen?.name ?? "EPM";
  if (fehlt === (firma ?? "")) {
    if (!eigen) return <NeutralesLogo className={className} style={style} alt={alt} />;
    // mitgeliefertes Logo; das der RGC gibt es hell (Schema „Dunkel“) und dunkel
    return eigen.dunkel ? <>
      <img src={eigen.hell} alt={alt} className={`${className ?? ""} logo-hell`} style={stil} />
      <img src={eigen.dunkel} alt="" aria-hidden="true" className={`${className ?? ""} logo-dunkel`} style={stil} />
    </> : <img src={eigen.hell} alt={alt} className={className} style={stil} />;
  }
  // leer=1: ohne Upload antwortet der Server mit 204 (onError, kein 404 in der Konsole)
  const teile = [firma ? `firma=${encodeURIComponent(firma)}` : "", version ? `v=${version.slice(0, 12)}` : "", "leer=1"].filter(Boolean);
  return (
    <img
      key={firma ?? ""}
      src={`${LOGO_URL}${teile.length ? `?${teile.join("&")}` : ""}`}
      onError={() => setFehlt(firma ?? "")}
      alt={alt}
      className={className}
      style={stil}
    />
  );
}
