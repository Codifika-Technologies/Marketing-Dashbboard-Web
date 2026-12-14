/** Keep the deliberate action and exact recipient count while tolerating typing case. */
export function isCampaignConfirmation(value: unknown, recipientCount: number): boolean {
  if (
    typeof value !== 'string' ||
    value.length > 64 ||
    !Number.isSafeInteger(recipientCount) ||
    recipientCount < 1 ||
    recipientCount > 500
  )
    return false;
  const match = /^enviar[ \t]+([1-9]\d{0,2})$/i.exec(value.trim());
  return match?.[1] === String(recipientCount);
}
