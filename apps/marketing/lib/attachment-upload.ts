import type { AttachmentSummary } from './attachment-policy';
export async function discardUploads(files: AttachmentSummary[]) {
  await Promise.allSettled(
    files.map((file) => fetch(`/api/adjuntos/${file.id}`, { method: 'DELETE' })),
  );
}
export async function uploadCampaignFiles(files: File[]): Promise<AttachmentSummary[]> {
  const uploaded: AttachmentSummary[] = [];
  try {
    for (const file of files) {
      const body = new FormData();
      body.set('file', file);
      const response = await fetch('/api/adjuntos', { method: 'POST', body });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'No pudimos guardar el adjunto.');
      uploaded.push(result as AttachmentSummary);
    }
    return uploaded;
  } catch (error) {
    await discardUploads(uploaded);
    throw error;
  }
}
