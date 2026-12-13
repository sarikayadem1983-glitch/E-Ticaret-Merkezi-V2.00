import { appLink, unreadLabel } from './notifications';

describe('appLink', () => {
  it('keeps in-app paths only', () => {
    expect(appLink('/companies/1/integrations')).toBe('/companies/1/integrations');
    for (const bad of [null, '', 'https://x.test', '//x.test', '/\\x.test', 'javascript:alert(1)']) {
      expect(appLink(bad)).toBeNull();
    }
  });
});

describe('unreadLabel', () => {
  it('caps the badge', () => {
    expect(unreadLabel(0)).toBeNull();
    expect(unreadLabel(7)).toBe('7');
    expect(unreadLabel(120)).toBe('99+');
  });
});
