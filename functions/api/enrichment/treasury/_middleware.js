import { getTreasuryRole, json } from '../../../_lib/enrichment.js';

// Every /api/enrichment/treasury/* route requires Treasury access. App admins
// (ADMIN_EMAILS) are not let in unless Treasury has added them.
// Handlers read context.data.treasuryRole ('owner' | 'treasury').
export async function onRequest(context) {
  const role = await getTreasuryRole(context.data.user?.email, context.env);
  if (!role) return json({ error: 'Forbidden' }, 403);
  context.data.treasuryRole = role;
  return context.next();
}
