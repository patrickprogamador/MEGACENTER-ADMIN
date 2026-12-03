import { jsonResponse } from '../../../server/security.js';
import { requireSession } from '../../../server/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireSession(context);
  if (auth.error) {
    return jsonResponse(
      {
        authenticated: false,
        turnstileSiteKey: env.TURNSTILE_SITE_KEY || null
      },
      401,
      {},
      request,
      env
    );
  }

  return jsonResponse(
    {
      authenticated: true,
      user: { email: auth.session.email },
      csrfToken: auth.session.csrfToken,
      expiresAt: auth.session.expiresAt,
      turnstileSiteKey: env.TURNSTILE_SITE_KEY || null
    },
    200,
    {},
    request,
    env
  );
}
