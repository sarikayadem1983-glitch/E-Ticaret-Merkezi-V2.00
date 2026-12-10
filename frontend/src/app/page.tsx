import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { SCOPE_HOME, scopeForRequestHost } from '@/lib/product-scope';

/** The proxy normally answers '/' first; this is the fallback (FKC-03). */
export default async function Home() {
  redirect(SCOPE_HOME[scopeForRequestHost((await headers()).get('host'))]);
}
