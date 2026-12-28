// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RulesTabs } from './rules-tabs';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

describe('RulesTabs (item 11)', () => {
  afterEach(() => {
    cleanup();
  });

  it('links between /rules and /automations and marks the active tab', () => {
    const { rerender } = render(<RulesTabs active="rules" />);
    const rulesLink = screen.getByRole('link', { name: 'Otomasyon kuralları' });
    const priceLink = screen.getByRole('link', { name: 'Fiyat kuralları' });
    expect(rulesLink.getAttribute('href')).toBe('/rules');
    expect(priceLink.getAttribute('href')).toBe('/automations');
    expect(rulesLink.getAttribute('aria-current')).toBe('page');
    expect(priceLink.getAttribute('aria-current')).toBeNull();

    rerender(<RulesTabs active="automations" />);
    expect(screen.getByRole('link', { name: 'Fiyat kuralları' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(
      screen.getByRole('link', { name: 'Otomasyon kuralları' }).getAttribute('aria-current'),
    ).toBeNull();
  });
});
