import { verifySns, snsTopic, confirmSnsSubscription } from '@/lib/sns';
import { applySesNotification } from '@/lib/ses-events';
import { businessDatabase } from '@/lib/business';
import { bytes, failure, privateHeaders, HttpError } from '@/lib/security';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    if (!snsTopic()) throw new HttpError(503, 'Webhook no configurado.');
    const mime = request.headers.get('content-type')?.split(';')[0].trim();
    if (mime !== 'text/plain' && mime !== 'application/json')
      throw new HttpError(415, 'Formato no válido.');
    const now = Date.now();
    const db = businessDatabase();
    db.prepare('DELETE FROM request_rate_limits WHERE expires_at<?').run(now);
    const rate = db
      .prepare(
        'INSERT INTO request_rate_limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count',
      )
      .get('ses-webhook', now + 60000) as { count: number };
    if (rate.count > 300) throw new HttpError(429, 'Espera antes de volver a intentar.');
    let input: Record<string, unknown>;
    try {
      input = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(await bytes(request, 400000)),
      );
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error();
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, 'Aviso no válido.');
    }
    const envelope = await verifySns(input);
    if (envelope.Type === 'Notification') applySesNotification(envelope);
    else await confirmSnsSubscription(envelope);
    return Response.json({ received: true }, { headers: privateHeaders });
  } catch (error) {
    return failure(error);
  }
}
