import { readAttachment, deleteUnlinkedAttachment } from '@/lib/attachments';
import { actorFor, checkOrigin, rateLimit, failure, privateHeaders } from '@/lib/security';
export const runtime = 'nodejs';
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const file = await readAttachment(await actorFor(request), (await params).id);
    return new Response(file.buffer, {
      headers: {
        ...privateHeaders,
        'Content-Type': file.mime,
        'Content-Disposition': `attachment; filename="adjunto"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return failure(error);
  }
}
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    checkOrigin(request);
    const actor = await actorFor(request);
    rateLimit(actor);
    await deleteUnlinkedAttachment(actor, (await params).id);
    return Response.json({ deleted: true }, { headers: privateHeaders });
  } catch (error) {
    return failure(error);
  }
}
