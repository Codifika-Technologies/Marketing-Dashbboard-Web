// ASCII mailbox syntax without display names or recipient separators.
const mailbox =
  /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
export function validEmail(value: string) {
  return value.length <= 254 && value.split('@')[0].length <= 64 && mailbox.test(value);
}
