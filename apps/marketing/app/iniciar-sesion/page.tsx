import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { getActor, environment } from '@/lib/auth';
import { mailgunConfiguration } from '@/lib/mailgun';
import Login from '@/components/Login';
export const dynamic = 'force-dynamic';
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  if (await getActor(new Headers(await headers()))) redirect('/');
  const access = environment();
  return (
    <Login
      local={access.local}
      mailReady={access.configured && mailgunConfiguration().configured}
      linkError={Boolean((await searchParams).error)}
    />
  );
}
