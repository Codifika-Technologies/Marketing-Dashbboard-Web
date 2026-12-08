import Image from 'next/image';
export const dynamic = 'force-dynamic';
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; done?: string }>;
}) {
  const query = await searchParams;
  return (
    <main className="unsubscribe-page">
      <section className="panel">
        <Image
          src="/images/codifika-wordmark.svg"
          alt="Codifika Technologies"
          width="260"
          height="50"
        />
        <h1>{query.done ? 'Solicitud procesada' : 'Preferencias de correo'}</h1>
        <p>
          {query.done
            ? 'Si el enlace corresponde a una comunicación válida, el correo ha quedado excluido de futuras campañas.'
            : 'Confirma si quieres dejar de recibir comunicaciones comerciales de Codifika.'}
        </p>
        {!query.done && (
          <form action="/api/baja" method="post">
            <input type="hidden" name="token" value={query.token || ''} />
            <button className="button primary">Dejar de recibir correos</button>
          </form>
        )}
      </section>
    </main>
  );
}
