import { unsubscribe } from '@/lib/campaigns';
import { bytes, failure, HttpError, privateHeaders } from '@/lib/security';
import { environment } from '@/lib/auth';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))
      throw new HttpError(415, 'Formato no válido.');
    const body = new URLSearchParams((await bytes(request, 2000)).toString());
    const token = body.get('token') || new URL(request.url).searchParams.get('token') || '';
    unsubscribe(token);
    if (body.get('List-Unsubscribe') === 'One-Click')
      return new Response(null, { status: 200, headers: privateHeaders });
    return Response.redirect(new URL('/baja?done=1', environment().origin), 303);
  } catch (error) {
    return failure(error);
  }
}
