import { createContext, use, type ReactNode } from 'react';

// ── Context ───────────────────────────────────────────────────────────────────

/**
 * The product's plans/upgrade link, provided once by `TenantApp` and read by every tier-gated
 * surface's `FeatureUpsell`. `undefined` where the edition has no plans page (Community): the
 * upsell then renders without a CTA. A context rather than a prop so a new gated surface
 * cannot lose the CTA by a missed hop.
 */
const UpgradeHrefContext = createContext<string | undefined>(undefined);

// ── Provider ──────────────────────────────────────────────────────────────────

export function UpgradeHrefProvider({ href, children }: { href?: string; children: ReactNode }) {
  return <UpgradeHrefContext value={href}>{children}</UpgradeHrefContext>;
}

// ── Hook ──────────────────────────────────────────────────────────────────────

/** The upgrade link, or `undefined` outside a provider or in an edition without one. */
export function useUpgradeHref(): string | undefined {
  return use(UpgradeHrefContext);
}
