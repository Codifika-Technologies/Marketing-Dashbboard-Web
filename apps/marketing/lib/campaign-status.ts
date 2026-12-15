const labels: Record<string, string> = {
  draft: 'Borrador',
  queued: 'En cola',
  sending: 'Procesando',
  completed: 'Completada',
  paused: 'Pausada',
  needs_review: 'Revisar incidencias',
};

export function campaignStatusLabel(status: string) {
  return Object.hasOwn(labels, status) ? labels[status] : 'Estado no disponible';
}
