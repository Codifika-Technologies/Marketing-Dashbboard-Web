import { saveAttachment } from '@/lib/attachments';
import {
  actorFor,
  checkOrigin,
  rateLimit,
  bytes,
  failure,
  HttpError,
  privateHeaders,
} from '@/lib/security';
import { attachmentLimits } from '@/lib/attachment-policy';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const actor = await actorFor(request);
    rateLimit(actor);
    const contentType = request.headers.get('content-type') || '';
    if (!contentType.startsWith('multipart/form-data;'))
      throw new HttpError(415, 'Selecciona una imagen o PDF.');
    const buffer = await bytes(request, attachmentLimits.fileBytes + 65536);
    const form = await new Response(buffer, {
      headers: { 'Content-Type': contentType },
    }).formData();
    const files = form.getAll('file');
    if (files.length !== 1 || !(files[0] instanceof File))
      throw new HttpError(400, 'Selecciona un solo adjunto por carga.');
    const file = files[0];
    return Response.json(
      await saveAttachment(actor, file.name, Buffer.from(await file.arrayBuffer()), file.type),
      { status: 201, headers: privateHeaders },
    );
  } catch (error) {
    return failure(error);
  }
}
