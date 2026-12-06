/**
 * OPS-05: version of the KVKK privacy notice (aydınlatma metni) shown at
 * registration. The frontend sends the version the user accepted; the backend
 * refuses any other value, so an acceptance always names the text it was for.
 * Change it together with frontend/src/lib/privacy-notice.ts whenever the
 * text changes (a frontend test checks the two match).
 */
export const PRIVACY_NOTICE_VERSION = '2026-12-06-taslak-2';
