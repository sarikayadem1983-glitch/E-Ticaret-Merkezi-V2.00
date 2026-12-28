'use client';

import { useCallback, useState } from 'react';
import { useSession } from '@/hooks/queries';

export const LOCKED_COMPANY_TITLE = 'Firma üst menüden seçildi';

export interface CompanyFilter {
  companyId: string;
  setCompanyId: (next: string) => void;
  locked: boolean;
}

/**
 * Resolves the active company filter for a page. When a company is selected
 * in the top bar (`session.selectedCompanyId`), it always overrides local
 * state and locks the page-level selector.
 */
export function useCompanyFilter(initial = ''): CompanyFilter {
  const session = useSession();
  const [localCompanyId, setLocalCompanyId] = useState(initial);
  const globalCompanyId = session?.data?.selectedCompanyId ?? null;
  const locked = Boolean(globalCompanyId);
  const companyId = globalCompanyId || localCompanyId;

  const setCompanyId = useCallback(
    (next: string) => {
      if (locked) return;
      setLocalCompanyId(next);
    },
    [locked],
  );

  return { companyId, setCompanyId, locked };
}
