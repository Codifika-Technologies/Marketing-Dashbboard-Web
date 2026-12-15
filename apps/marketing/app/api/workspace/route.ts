import { dashboard, createLead, updateLead } from '@/lib/business';
import {
  importContacts,
  createCampaign,
  previewCampaign,
  enqueueCampaign,
  controlCampaign,
} from '@/lib/campaigns';
import { readOwnedFile, extractEmails } from '@/lib/files';
import { manageCampaign } from '@/lib/campaign-management';
import {
  actorFor,
  checkOrigin,
  rateLimit,
  json,
  failure,
  HttpError,
  privateHeaders,
} from '@/lib/security';
export const runtime = 'nodejs';
export async function GET(request: Request) {
  try {
    return Response.json(dashboard(await actorFor(request)), { headers: privateHeaders });
  } catch (error) {
    return failure(error);
  }
}
export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const actor = await actorFor(request);
    rateLimit(actor);
    const input = await json(request, 400000);
    let result: unknown;
    switch (input.action) {
      case 'lead.create':
        try {
          result = createLead(actor, input);
        } catch (error) {
          throw new HttpError(400, error instanceof Error ? error.message : 'Revisa el contacto.');
        }
        break;
      case 'lead.update':
        try {
          if (!updateLead(actor, input)) throw new HttpError(404, 'Contacto no encontrado.');
          result = { updated: true };
        } catch (error) {
          if (error instanceof HttpError) throw error;
          throw new HttpError(400, error instanceof Error ? error.message : 'Revisa el contacto.');
        }
        break;
      case 'contacts.import':
        result = importContacts(actor, input);
        break;
      case 'campaign.create':
        result = createCampaign(actor, input);
        break;
      case 'campaign.preview':
        result = previewCampaign(actor, String(input.id || ''), input.contactIds);
        break;
      case 'campaign.queue':
        result = enqueueCampaign(actor, input);
        break;
      case 'campaign.control':
        result = controlCampaign(actor, input);
        break;
      case 'campaign.manage':
        result = manageCampaign(actor, input);
        break;
      case 'file.extract': {
        const file = await readOwnedFile(actor, String(input.id || ''));
        result = await extractEmails(file.buffer, file.extension);
        break;
      }
      default:
        throw new HttpError(400, 'Acción no disponible.');
    }
    return Response.json(result, { headers: privateHeaders });
  } catch (error) {
    return failure(error);
  }
}
