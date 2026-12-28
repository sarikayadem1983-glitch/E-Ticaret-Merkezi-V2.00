// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCompanyFilter } from './use-company-filter';

const { useSessionMock } = vi.hoisted(() => ({ useSessionMock: vi.fn() }));

vi.mock('@/hooks/queries', () => ({
  useSession: () => useSessionMock(),
}));

describe('useCompanyFilter', () => {
  beforeEach(() => {
    useSessionMock.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('uses local selection when no global company is selected', () => {
    useSessionMock.mockReturnValue({ data: { selectedCompanyId: null } });

    const { result } = renderHook(() => useCompanyFilter());
    expect(result.current.companyId).toBe('');
    expect(result.current.locked).toBe(false);

    act(() => {
      result.current.setCompanyId('company-local');
    });
    expect(result.current.companyId).toBe('company-local');
    expect(result.current.locked).toBe(false);
  });

  it('locks to the global company and ignores local changes when selected globally', () => {
    useSessionMock.mockReturnValue({ data: { selectedCompanyId: 'company-global' } });

    const { result } = renderHook(() => useCompanyFilter());
    expect(result.current.companyId).toBe('company-global');
    expect(result.current.locked).toBe(true);

    act(() => {
      result.current.setCompanyId('company-other');
    });
    expect(result.current.companyId).toBe('company-global');
    expect(result.current.locked).toBe(true);
  });

  it('unlocks and allows local selection once the global company is cleared', () => {
    useSessionMock.mockReturnValue({ data: { selectedCompanyId: null } });

    const { result, rerender } = renderHook(() => useCompanyFilter());
    act(() => {
      result.current.setCompanyId('company-local');
    });
    expect(result.current.companyId).toBe('company-local');

    useSessionMock.mockReturnValue({ data: { selectedCompanyId: 'company-global' } });
    rerender();
    expect(result.current.companyId).toBe('company-global');
    expect(result.current.locked).toBe(true);

    act(() => {
      result.current.setCompanyId('company-ignored');
    });
    expect(result.current.companyId).toBe('company-global');

    useSessionMock.mockReturnValue({ data: { selectedCompanyId: null } });
    rerender();
    expect(result.current.locked).toBe(false);
    expect(result.current.companyId).toBe('company-local');

    act(() => {
      result.current.setCompanyId('company-next');
    });
    expect(result.current.companyId).toBe('company-next');
  });
});
