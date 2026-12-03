import { buildCorsHeaders } from '../../server/security.js';

export async function onRequest(context) {
  const { request, env, next } = context;
  const cors = buildCorsHeaders(request, env);

  if (request.method === 'OPTIONS') {
    if (!Object.keys(cors).length && request.headers.get('Origin')) {
      return new Response('Forbidden', { status: 403 });
    }
    return new Response(null, { status: 204, headers: cors });
  }

  const response = await next();
  const nextHeaders = new Headers(response.headers);
  for (const [k, v] of Object.entries(cors)) {
    nextHeaders.set(k, v);
  }
  nextHeaders.set('X-Content-Type-Options', 'nosniff');
  nextHeaders.set('X-Frame-Options', 'DENY');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: nextHeaders
  });
}
