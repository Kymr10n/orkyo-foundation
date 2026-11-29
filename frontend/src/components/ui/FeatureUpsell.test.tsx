import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { FeatureUpsell } from './FeatureUpsell';
import { UpgradeHrefProvider } from '@foundation/src/contexts/UpgradeHrefContext';

describe('FeatureUpsell', () => {
  it('links its CTA to the upgrade href the product provides', () => {
    render(
      <MemoryRouter>
        <UpgradeHrefProvider href="/account?tab=plans">
          <FeatureUpsell title="Audit Log" description="Available on paid plans." />
        </UpgradeHrefProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: /view plans/i })).toHaveAttribute('href', '/account?tab=plans');
  });

  it('renders without a CTA when the edition has no upgrade href (Community)', () => {
    render(
      <MemoryRouter>
        <FeatureUpsell title="Audit Log" description="Available on paid plans." upgradeLabel="Upgrade" />
      </MemoryRouter>,
    );

    expect(screen.getByText('Audit Log')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
