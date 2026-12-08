import { handleMailgunWebhook } from '@/lib/campaigns';
import { json, failure, privateHeaders } from '@/lib/security';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    handleMailgunWebhook(await json(request));
    return Response.json({ received: true }, { headers: privateHeaders });
  } catch (error) {
    return failure(error);
  }
}
