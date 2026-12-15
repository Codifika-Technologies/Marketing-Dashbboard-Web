import { handleProfileGet, handleProfilePost } from '@/lib/profile-actions';
export const runtime = 'nodejs';
export const GET = handleProfileGet;
export const POST = handleProfilePost;
