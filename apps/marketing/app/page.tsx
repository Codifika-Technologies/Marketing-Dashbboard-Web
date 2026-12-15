import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getActor } from '@/lib/auth';
import { dashboard } from '@/lib/business';
import { senderReady } from '@/lib/email-delivery';
import Dashboard from '@/components/Dashboard';
import { readProfile } from '@/lib/profile';
export const dynamic = 'force-dynamic';
export default async function Page() {
  const actor = await getActor(new Headers(await headers()));
  if (!actor) redirect('/iniciar-sesion');
  return (
    <Dashboard
      initial={dashboard(actor)}
      actor={{ name: actor.name, email: actor.email, role: actor.role, userId: actor.userId }}
      initialProfile={readProfile(actor)}
      providerReady={senderReady(actor)}
    />
  );
}
