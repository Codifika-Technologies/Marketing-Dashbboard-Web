import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { environment, getActor } from '@/lib/auth';
import Login from '@/components/Login';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Crear una cuenta' };
export default async function Page() {
  if (await getActor(new Headers(await headers()))) redirect('/');
  const access = environment();
  return <Login registration available={access.configured} />;
}
