import './register-ts.mjs';
// The resolver must be registered before loading the TypeScript dependency graph.
try {
  const { deliveryConfiguration } = await import('../lib/email-delivery.ts');
  if (!deliveryConfiguration().enabled) {
    console.error(
      'El proceso está detenido: el proveedor de correo no está configurado y habilitado.',
    );
    process.exitCode = 1;
  } else {
    const { getAuth } = await import('../lib/auth.ts');
    const { processCampaignBatch } = await import('../lib/campaigns.ts');
    await getAuth();
    let running = true;
    process.on('SIGINT', () => {
      running = false;
    });
    process.on('SIGTERM', () => {
      running = false;
    });
    do {
      try {
        const result = await processCampaignBatch(10);
        console.log(`Destinatarios procesados: ${result.processed}.`);
        if (!result.configured) break;
      } catch {
        console.error('Proceso interrumpido. Revisa el servicio antes de reanudar.');
        process.exitCode = 1;
        break;
      }
      if (process.argv.includes('--once') || !running) break;
      await new Promise((resolve) => setTimeout(resolve, 5000));
    } while (running);
  }
} catch {
  console.error('No se pudo iniciar el proceso. Revisa la configuración privada del servicio.');
  process.exitCode = 1;
}
