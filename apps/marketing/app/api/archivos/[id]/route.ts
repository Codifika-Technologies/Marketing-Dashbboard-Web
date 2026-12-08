import { readOwnedFile } from '@/lib/files';
import { actorFor, failure, privateHeaders } from '@/lib/security';
export const runtime = 'nodejs';
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const file = await readOwnedFile(await actorFor(request), (await params).id);
    return new Response(file.buffer, {
      headers: {
        ...privateHeaders,
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="documento.${file.extension}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return failure(error);
  }
}
