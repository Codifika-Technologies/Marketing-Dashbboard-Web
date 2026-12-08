import { handleAccounts, handleAccountReview } from '@/lib/admin-accounts';
export const runtime = 'nodejs';
export const GET = handleAccounts;
export const POST = handleAccountReview;
