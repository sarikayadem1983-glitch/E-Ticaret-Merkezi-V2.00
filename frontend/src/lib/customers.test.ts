import { describe, expect, it } from 'vitest';
import { customerTitle, formatAddress, hasPermission, isValidCustomerSearch } from './customers';

describe('customers helpers', () => {
  it('hasPermission: wildcard or exact permission', () => {
    expect(hasPermission(['*'], 'customers:pii')).toBe(true);
    expect(hasPermission(['customers:read'], 'customers:read')).toBe(true);
    expect(hasPermission(['customers:read'], 'customers:pii')).toBe(false);
  });

  it('formatAddress: skips empty parts', () => {
    expect(formatAddress(null)).toBe('');
    expect(
      formatAddress({
        fullName: 'A',
        address: 'Moda Cad. 1',
        city: 'İstanbul',
        district: 'Kadıköy',
        postalCode: '34710',
        phone: null,
      }),
    ).toBe('Moda Cad. 1, 34710 Kadıköy / İstanbul');
    expect(
      formatAddress({
        fullName: null,
        address: null,
        city: 'Ankara',
        district: null,
        postalCode: null,
        phone: null,
      }),
    ).toBe('Ankara');
  });

  it('isValidCustomerSearch: marketplace id only, never personal data', () => {
    expect(isValidCustomerSearch('12345-ab')).toBe(true);
    expect(isValidCustomerSearch('ali@x.com')).toBe(false);
    expect(isValidCustomerSearch('Ali Veli')).toBe(false);
    expect(isValidCustomerSearch('')).toBe(false);
  });

  it('customerTitle: anonymized wins, falls back to marketplace id', () => {
    expect(
      customerTitle({
        anonymized: true,
        name: 'A***',
        externalCustomerId: '9',
      }),
    ).toBe('Anonimleştirilmiş müşteri');
    expect(
      customerTitle({
        anonymized: false,
        name: 'A*** V***',
        externalCustomerId: '9',
      }),
    ).toBe('A*** V***');
    expect(customerTitle({ anonymized: false, name: null, externalCustomerId: '9' })).toBe(
      'Müşteri 9',
    );
  });
});
