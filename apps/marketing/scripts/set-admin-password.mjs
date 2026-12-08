import './register-ts.mjs';
import readline from 'node:readline/promises';
import { emitKeypressEvents } from 'node:readline';

// Operator-only: reads secrets from a private terminal or stdin, never argv/logs.
async function hidden(prompt) {
  process.stdout.write(prompt);
  emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (error) => {
      process.stdin.off('keypress', key);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const key = (text, event) => {
      if (event?.ctrl && event.name === 'c') return finish(new Error('Cancelled'));
      if (event?.name === 'return') return finish();
      if (event?.name === 'backspace') value = value.slice(0, -1);
      else if (
        text &&
        !event?.ctrl &&
        !event?.meta &&
        !/[\x00-\x1f\x7f]/.test(text) &&
        value.length < 129
      )
        value += text;
    };
    process.stdin.on('keypress', key);
  });
}
try {
  let input;
  if (process.stdin.isTTY) {
    const reader = readline.createInterface({ input: process.stdin, output: process.stdout });
    const email = await reader.question('Correo del administrador autorizado: ');
    reader.close();
    const password = await hidden('Nueva contraseña (12–128 caracteres; oculta): ');
    const confirm = await hidden('Confirmar contraseña: ');
    if (password !== confirm) throw new Error('Mismatch');
    input = { email, password };
  } else {
    let raw = '';
    for await (const chunk of process.stdin) {
      raw += chunk;
      if (raw.length > 4096) throw new Error('Size');
    }
    input = JSON.parse(raw);
  }
  const { findAdvisor, getAuth, createMarketingAuth } = await import('../lib/auth.ts');
  const { authDatabase } = await import('../lib/storage.ts');
  const advisor = findAdvisor(String(input.email || ''));
  if (
    advisor?.role !== 'admin' ||
    typeof input.password !== 'string' ||
    input.password.length < 12 ||
    input.password.length > 128
  )
    throw new Error('Input');
  const auth = await getAuth();
  const db = authDatabase();
  const user = db.prepare('SELECT id FROM user WHERE email=?').get(advisor.email);
  const credential =
    user &&
    db
      .prepare("SELECT id,password FROM account WHERE userId=? AND providerId='credential'")
      .get(user.id);
  if (credential?.password) throw new Error('Existing credential');
  if (!user) {
    await createMarketingAuth(true).api.signUpEmail({
      body: { name: advisor.name, email: advisor.email, password: input.password },
    });
  } else {
    const context = await auth.$context;
    const password = await context.password.hash(input.password);
    if (credential) await context.internalAdapter.updateAccount(credential.id, { password });
    else
      await context.internalAdapter.linkAccount({
        userId: user.id,
        accountId: user.id,
        providerId: 'credential',
        password,
      });
  }
  console.log('Contraseña de administrador configurada. No se enviaron correos.');
  db.close();
} catch {
  console.error(
    'No se configuró la contraseña. Revisa la cuenta administradora autorizada y los datos; una contraseña existente nunca se reemplaza.',
  );
  process.exitCode = 1;
}
