export const avatarTones = ['blue', 'violet', 'teal', 'rose'] as const;
export type AvatarTone = (typeof avatarTones)[number];
export type ProfileDetails = {
  name: string;
  title: string;
  phone: string;
  signature: string;
  avatarTone: AvatarTone;
};
export function defaultProfile(name: string): ProfileDetails {
  return { name, title: '', phone: '', signature: '', avatarTone: 'blue' };
}
