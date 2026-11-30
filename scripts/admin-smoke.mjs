import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const base = new URL(process.env.INTEGRATION_SMOKE_BASE || '');
const database = new URL(process.env.DATABASE_URL || '');
if (base.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(base.hostname) ||
    database.hostname !== '127.0.0.1' || !['/r10tri_test', '/r10tri_ci'].includes(database.pathname))
  throw new Error('Execute somente com o Gotri e o PostgreSQL locais de teste.');

function client() {
  const cookies = new Map();
  return async (path, options = {}) => {
    const { body, form } = options;
    const response = await fetch(new URL(path, base), {
      method: body || form ? 'POST' : 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(30000),
      headers: {
        cookie: [...cookies.values()].join('; '),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      ...(form ? { body: new URLSearchParams(form) } : {}),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';')[0];
      cookies.set(pair.split('=')[0], pair);
    }
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
    return { status: response.status, location: response.headers.get('location') ?? '', data };
  };
}
async function login(browser, email, password, expectedRole, newPassword) {
  const { data } = await browser('/api/auth/csrf');
  return browser('/api/auth/callback/credentials', { form: {
    csrfToken: data.csrfToken, email, password, expectedRole,
    ...(newPassword ? { newPassword } : {}),
  } });
}

const db = new PrismaClient();
const tag = randomBytes(6).toString('hex');
const email = 'administracao-' + tag + '@example.invalid';
const coachEmail = 'coach-' + tag + '@example.invalid';
const athleteEmail = 'atleta-' + tag + '@example.invalid';
const coachUsername = 'r10-' + tag;
const password = randomBytes(24).toString('base64url');
const newPassword = randomBytes(6).toString('base64url');
try {
  const original = await db.user.create({ data: {
    email, username: coachUsername, password: await bcrypt.hash(password, 12), role: 'coach',
  } });
  const athlete = await db.user.create({ data: { email: athleteEmail, role: 'atleta' } });
  const link = await db.coachAthlete.create({ data: { coachId: original.id, athleteId: athlete.id, status: 'active' } });
  const seed = () => spawnSync(process.execPath, ['scripts/bootstrap-admin.mjs'], {
    env: {
      ...process.env, ADMIN_EMAIL: email, ADMIN_INITIAL_PASSWORD: password,
      ADMIN_PREVIOUS_COACH_USERNAME: coachUsername, ADMIN_PREVIOUS_COACH_NEW_EMAIL: coachEmail,
    }, stdio: 'ignore',
  });
  assert.equal(seed().status, 0);
  assert.equal(seed().status, 0);
  assert.equal((await db.user.findUniqueOrThrow({ where: { email: coachEmail } })).id, original.id);
  assert.equal((await db.coachAthlete.findUniqueOrThrow({ where: { id: link.id } })).status, 'active');
  const reservedEmail = 'reserva-' + tag + '@example.invalid';
  const reserved = await db.user.create({ data: {
    email: reservedEmail, role: 'admin', name: 'Administração Gotri (ativação pendente)', blockedAt: new Date(),
  } });
  const activateReserved = spawnSync(process.execPath, ['scripts/bootstrap-admin.mjs'], {
    env: { ...process.env, ADMIN_EMAIL: reservedEmail, ADMIN_INITIAL_PASSWORD: password,
      ADMIN_PREVIOUS_COACH_USERNAME: coachUsername, ADMIN_PREVIOUS_COACH_NEW_EMAIL: coachEmail },
    stdio: 'ignore',
  });
  assert.equal(activateReserved.status, 0);
  const activated = await db.user.findUniqueOrThrow({ where: { email: reservedEmail } });
  assert.equal(activated.id, reserved.id);
  assert.equal(activated.blockedAt, null);
  assert.equal(activated.mustChangePassword, true);
  assert.ok(await bcrypt.compare(password, activated.password));

  const admin = client();
  assert.match((await login(admin, email, password, 'coach')).location, /area_incorreta/);
  assert.match((await login(admin, email, password, 'admin')).location, /troca_obrigatoria/);
  assert.equal((await admin('/api/admin/coaches', { body: { action: 'block', id: original.id } })).status, 403);
  assert.match((await login(admin, email, password, 'admin', newPassword.slice(0, 7))).location, /nova_senha_invalida/);
  assert.doesNotMatch((await login(admin, email, password, 'admin', newPassword)).location, /error=/);
  assert.equal((await admin('/api/auth/session')).data.user.role, 'admin');
  assert.equal((await admin('/entrada')).location, '/admin');
  assert.equal((await admin('/api/workouts')).status, 401);
  assert.equal((await db.user.findUniqueOrThrow({ where: { email } })).mustChangePassword, false);
  assert.match((await login(client(), email, password, 'admin')).location, /CredentialsSignin/);

  const coach = client();
  assert.doesNotMatch((await login(coach, coachEmail, password, 'coach')).location, /error=/);
  const post = (action, extra = {}) => admin('/api/admin/coaches', { body: { action, id: original.id, ...extra } });
  const athletePath = '/api/coach/athlete?id=' + athlete.id;
  assert.equal((await coach(athletePath)).status, 200);
  assert.equal((await coach('/api/admin/coaches', { body: { action: 'block', id: original.id } })).status, 403);
  assert.equal((await post('block')).status, 200);
  assert.equal((await coach(athletePath)).status, 401);
  assert.match((await login(client(), coachEmail, password, 'coach')).location, /conta_bloqueada/);
  assert.equal((await post('unblock')).status, 200);
  assert.doesNotMatch((await login(coach, coachEmail, password, 'coach')).location, /error=/);

  const otherEmail = 'outro-' + tag + '@example.invalid';
  assert.equal((await post('create', { name: 'Coach fictício', email: otherEmail })).status, 200);
  const other = await db.user.findUniqueOrThrow({ where: { email: otherEmail } });
  assert.equal(other.password, null);
  const setup = await post('setup', { id: other.id });
  assert.equal(setup.status, 200);
  const setupToken = new URLSearchParams(new URL(setup.data.url).hash.slice(1)).get('token');
  assert.equal((await client()('/api/auth/reset-password', { body: { userId: other.id, token: setupToken, password: newPassword } })).status, 200);
  assert.equal((await post('archive', { confirmed: true })).status, 200);
  assert.equal((await db.coachAthlete.findUniqueOrThrow({ where: { id: link.id } })).status, 'ended');
  assert.equal((await db.adminAudit.count({ where: { targetId: original.id } })), 4);

  for (let attempt = 0; attempt < 9; attempt++) {
    const wrong = await client()('/api/auth/login', { body: {
      email: attempt % 2 === 0 ? coachEmail : coachUsername, password: newPassword, expectedRole: 'coach',
    } });
    assert.equal(wrong.status, attempt < 8 ? 401 : 429);
  }
  console.log('Admin validado com PostgreSQL: transferência, troca de senha, permissões, bloqueio, cadastro, arquivamento e limite de tentativas.');
} finally {
  await db.$disconnect();
}
