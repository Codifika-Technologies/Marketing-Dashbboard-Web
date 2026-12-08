export const requestKinds = ['call', 'proposal', 'information'] as const;
export type RequestKind = (typeof requestKinds)[number];
export const requestLabels: Record<RequestKind, string> = {
  call: 'Llamada',
  proposal: 'Propuesta',
  information: 'Información',
};
export type SalesRequestInput = {
  submissionId: string;
  kind: RequestKind;
  name: string;
  email: string;
  company: string;
  solution: string;
  message: string;
  agentId: string;
  consent: string;
  website: string;
};
export function validateSalesRequest(
  body: unknown,
): { ok: true; data: SalesRequestInput } | { ok: false; message: string } {
  const invalid = (message = 'Revisa los datos de la solicitud.') => ({
    ok: false as const,
    message,
  });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid();
  const object = body as Record<string, unknown>;
  const data = {} as Record<keyof SalesRequestInput, string>;
  for (const key of [
    'submissionId',
    'kind',
    'name',
    'email',
    'company',
    'solution',
    'message',
    'agentId',
    'consent',
    'website',
  ] as const) {
    if (object[key] !== undefined && typeof object[key] !== 'string') return invalid();
    data[key] = typeof object[key] === 'string' ? object[key].trim() : '';
  }
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      data.submissionId,
    )
  )
    return invalid();
  if (!requestKinds.includes(data.kind as RequestKind)) return invalid();
  if (data.name.length < 2 || data.name.length > 100 || /[\r\n\x00-\x1f]/.test(data.name))
    return invalid('Escribe tu nombre.');
  if (data.email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(data.email))
    return invalid('Revisa el correo de contacto.');
  if (
    data.company.length > 120 ||
    data.solution.length > 100 ||
    data.agentId.length > 64 ||
    data.website.length > 200
  )
    return invalid();
  if (data.message.length < 15 || data.message.length > 3000 || data.message.includes('\0'))
    return invalid('Cuéntanos tu necesidad en al menos 15 caracteres.');
  if (data.consent !== 'yes')
    return invalid('Necesitamos tu autorización para atender la solicitud.');
  return { ok: true, data: data as SalesRequestInput };
}
