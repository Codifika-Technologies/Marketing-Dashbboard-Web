import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { getActor, environment } from '@/lib/auth';
import Login from '@/components/Login';
export const dynamic = 'force-dynamic';
export default async function Page() {
  if (await getActor(new Headers(await headers()))) redirect('/');
  const access = environment();
  return <Login available={access.configured} />;
}
