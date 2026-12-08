import './register-ts.mjs';
// A private operator-only CLI. JSON is read from stdin, never from command-line arguments.
try {
  // Load TypeScript only after the extension resolver has been registered.
  const { createMarketingAuth, getAuth, findAdvisor, environment } = await import('../lib/auth.ts');
  const { authDatabase } = await import('../lib/storage.ts');
  let raw = '';
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (raw.length > 4096) throw new Error('Input too large');
  }
  const input = JSON.parse(raw);
  const advisor = findAdvisor(String(input.email || ''));
  if (
    !advisor ||
    typeof input.password !== 'string' ||
    input.password.length < 12 ||
    input.password.length > 128
  )
    throw new Error('Invalid provisioning input');
  if (!environment().local)
    throw new Error('Use a verified magic link to activate production accounts');
  await getAuth();
  const db = authDatabase();
  if (db.prepare('SELECT id FROM user WHERE email=?').get(advisor.email))
    throw new Error('Account already exists');
  const result = await createMarketingAuth(true).api.signUpEmail({
    body: { email: advisor.email, name: advisor.name, password: input.password },
  });
  const saved = db.prepare('SELECT id FROM user WHERE email=?').get(advisor.email);
  if (!saved || saved.id !== result.user.id) throw new Error('Provisioning failed');
  console.log('Cuenta local autorizada creada. No se enviaron correos.');
  db.close();
} catch {
  console.error(
    'No se creó la cuenta. Revisa la lista privada, el modo local y los datos de entrada.',
  );
  process.exitCode = 1;
}
