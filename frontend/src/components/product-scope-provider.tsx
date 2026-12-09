'use client';

import { createContext, useContext } from 'react';
import type { ProductScope } from '@/lib/product-scope';

const ScopeContext = createContext<ProductScope>('pazarvision');

/** FKC-03: the host's product view, resolved on the server in the root layout. */
export function ProductScopeProvider({
  scope,
  children,
}: {
  scope: ProductScope;
  children: React.ReactNode;
}) {
  return <ScopeContext.Provider value={scope}>{children}</ScopeContext.Provider>;
}

export function useProductScope(): ProductScope {
  return useContext(ScopeContext);
}
