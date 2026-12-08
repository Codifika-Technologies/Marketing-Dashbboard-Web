import { saveFile } from '@/lib/files';
import {
  actorFor,
  checkOrigin,
  rateLimit,
  bytes,
  failure,
  HttpError,
  privateHeaders,
} from '@/lib/security';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const actor = await actorFor(request);
    rateLimit(actor);
    const contentType = request.headers.get('content-type') || '';
    if (!contentType.startsWith('multipart/form-data;'))
      throw new HttpError(415, 'Selecciona un archivo.');
    const buffer = await bytes(request, 5 * 1024 * 1024 + 65536);
    const form = await new Response(buffer, {
      headers: { 'Content-Type': contentType },
    }).formData();
    const file = form.get('file');
    if (!(file instanceof File)) throw new HttpError(400, 'Selecciona un archivo.');
    return Response.json(await saveFile(actor, file.name, Buffer.from(await file.arrayBuffer())), {
      status: 201,
      headers: privateHeaders,
    });
  } catch (error) {
    return failure(error);
  }
}
