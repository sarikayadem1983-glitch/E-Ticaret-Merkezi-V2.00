import {
  LinkOriginMissingError,
  linkOrigin,
  loadInvitationsConfig,
  parseLinkProduct,
} from './invitations.config.js';

describe('loadInvitationsConfig', () => {
  it('defaults to 7 days', () => {
    expect(loadInvitationsConfig({}).ttlMs).toBe(7 * 24 * 3600 * 1000);
  });

  it.each(['0', '-1', '1.5', 'x', '721'])(
    'rejects INVITATION_TTL_HOURS=%s',
    (v) => {
      expect(() =>
        loadInvitationsConfig({ INVITATION_TTL_HOURS: v }),
      ).toThrow();
    },
  );

  it('requires an https APP_ORIGIN in production', () => {
    expect(() =>
      loadInvitationsConfig({
        NODE_ENV: 'production',
        APP_ORIGIN: 'http://shop.example.com',
      }),
    ).toThrow();
    expect(
      loadInvitationsConfig({
        NODE_ENV: 'production',
        APP_ORIGIN: 'https://shop.example.com',
      }).appOrigin,
    ).toBe('https://shop.example.com');
  });

  it('refuses an origin with a path', () => {
    expect(() =>
      loadInvitationsConfig({ APP_ORIGIN: 'http://localhost:3000/x' }),
    ).toThrow();
  });

  describe('FKC-06 mail link origin', () => {
    const both = loadInvitationsConfig({
      APP_ORIGIN: 'https://app.example.com',
      FATURAKES_ORIGIN: 'https://faturakes.example.com',
      NODE_ENV: 'production',
    });

    it('FaturaKes flow links to FATURAKES_ORIGIN, PazarVision flow to APP_ORIGIN', () => {
      expect(linkOrigin(both, 'faturakes')).toBe(
        'https://faturakes.example.com',
      );
      expect(linkOrigin(both, 'pazarvision')).toBe('https://app.example.com');
    });

    it('fails closed when FATURAKES_ORIGIN is unset (never a PazarVision link)', () => {
      const only = loadInvitationsConfig({
        APP_ORIGIN: 'https://app.example.com',
      });
      expect(only.faturakesOrigin).toBeNull();
      expect(() => linkOrigin(only, 'faturakes')).toThrow(
        LinkOriginMissingError,
      );
      expect(linkOrigin(only, 'pazarvision')).toBe('https://app.example.com');
    });

    it.each([
      undefined,
      '',
      'FATURAKES',
      'faturakes ',
      'https://evil.example',
      ['faturakes'],
    ])('header %p is not trusted as a product', (h) => {
      expect(parseLinkProduct(h as string | string[] | undefined)).toBe(
        'pazarvision',
      );
    });

    it('only the exact header value selects FaturaKes', () => {
      expect(parseLinkProduct('faturakes')).toBe('faturakes');
    });

    it.each([
      'http://faturakes.example.com',
      'https://faturakes.example.com/x',
      'not a url',
    ])('rejects FATURAKES_ORIGIN=%s in production', (v) => {
      expect(() =>
        loadInvitationsConfig({
          NODE_ENV: 'production',
          APP_ORIGIN: 'https://app.example.com',
          FATURAKES_ORIGIN: v,
        }),
      ).toThrow();
    });
  });
});
