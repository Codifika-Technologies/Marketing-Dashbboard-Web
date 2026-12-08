import { toNextJsHandler } from 'better-auth/next-js';
import { getAuth, environment } from '@/lib/auth';
import { mailgunConfiguration } from '@/lib/mailgun';
import {
  bytes,
  checkOrigin,
  failure,
  HttpError,
  privateHeaders,
  rateLoginAttempt,
} from '@/lib/security';
export const runtime = 'nodejs';
async function handle(request: Request) {
  try {
    const pathname = new URL(request.url).pathname;
    const allowed = [
      '/api/auth/get-session',
      '/api/auth/sign-in/email',
      '/api/auth/sign-in/magic-link',
      '/api/auth/magic-link/verify',
      '/api/auth/sign-out',
    ];
    if (!allowed.includes(pathname)) throw new HttpError(404, 'Ruta no disponible.');
    if (pathname.endsWith('/sign-in/email') && !environment().local)
      throw new HttpError(403, 'Utiliza el enlace de acceso por correo.');
    if (request.method === 'POST') {
      checkOrigin(request);
      if (pathname.endsWith('/sign-in/magic-link') && !mailgunConfiguration().configured)
        throw new HttpError(503, 'El acceso por correo está pendiente de configuración.');
      const body = await bytes(request, 16000);
      if (pathname.includes('/sign-in/')) {
        let input: Record<string, unknown>;
        try {
          input = JSON.parse(body.toString('utf8'));
        } catch {
          throw new HttpError(400, 'Revisa los datos de acceso.');
        }
        if (!input || typeof input.email !== 'string' || input.email.length > 254)
          throw new HttpError(400, 'Revisa los datos de acceso.');
        rateLoginAttempt(input.email);
      }
      request = new Request(request.url, { method: 'POST', headers: request.headers, body });
    }
    const handler = toNextJsHandler(await getAuth());
    const response = await (request.method === 'GET'
      ? handler.GET(request)
      : handler.POST(request));
    response.headers.set('Cache-Control', privateHeaders['Cache-Control']);
    return response;
  } catch (error) {
    return failure(error);
  }
}
export const GET = handle;
export const POST = handle;
