import { forwardInvitation } from '@/server/public-invitation';

// OPS-05: the accepted privacy notice version; the backend refuses any other.
const FIELDS = ['token', 'name', 'password', 'privacyNoticeVersion'] as const;

/** Accepts an invitation with a new account or with the password of the existing account. Session-less; see forwardInvitation. */
export async function POST(req: Request) {
  return forwardInvitation(req, 'invitations/accept', FIELDS);
}
