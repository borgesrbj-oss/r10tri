import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { Decoder, Stream } from '@garmin/fitsdk';
const { hash } = bcrypt;
const base = new URL(
  process.env.INTEGRATION_SMOKE_BASE || 'http://localhost:3000',
);
const database = new URL(process.env.DATABASE_URL || '');
if (
  !['localhost', '127.0.0.1'].includes(base.hostname) ||
  base.protocol !== 'http:' ||
  database.hostname !== '127.0.0.1' ||
  !['r10tri_test', 'r10tri_ci'].includes(database.pathname.slice(1))
)
  throw Error('Execute somente em ambiente local isolado.');
const db = new PrismaClient({ log: [] });
const nonce = randomBytes(12).toString('hex');
const identities = {};
let passed = 0,
  scenario = 'inicialização';
function client() {
  const jar = new Map();
  return {
    async request(path, { method = 'GET', body, form } = {}) {
      const r = await fetch(new URL(path, base), {
        method,
        redirect: 'manual',
        signal: AbortSignal.timeout(60000),
        headers: {
          cookie: [...jar].map(([k, v]) => k + '=' + v).join('; '),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(form
            ? { 'Content-Type': 'application/x-www-form-urlencoded' }
            : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        ...(form ? { body: new URLSearchParams(form) } : {}),
      });
      for (const c of r.headers.getSetCookie()) {
        const p = c.split(';')[0],
          i = p.indexOf('=');
        jar.set(p.slice(0, i), p.slice(i + 1));
      }
            if (/application\/(?:pdf|octet-stream)/.test(r.headers.get('content-type') ?? '')) {
        return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) };
      }
      const text = await r.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {}
      return {
        status: r.status,
        data,
        location: r.headers.get('location') || '',
        text,
      };
    },
  };
}
async function fixture(key, role) {
  const password = randomBytes(24).toString('base64url');
  const user = await db.user.create({
    data: {
      email: `coach-test-${nonce}-${key}@example.invalid`,
      name: 'Teste fictício ' + key,
      role,
      password: await hash(password, 12),
    },
  });
  identities[key] = { ...user, password };
  const c = client(),
    csrf = await c.request('/api/auth/csrf');
  const r = await c.request('/api/auth/callback/credentials', {
    method: 'POST',
    form: {
      csrfToken: csrf.data.csrfToken,
      email: user.email,
      password,
      role: 'coach',
    },
  });
  assert.equal(r.location.includes('error='), false);
  assert.equal((await c.request('/api/auth/session')).data.user.role, role);
  return c;
}
const calculate = (c, athleteId, action, input) => c.request('/api/calculus', { method: 'POST', body: { athleteId, action, input } });
const coach = (c, action, body) => c.request('/api/coach/' + action, { method: 'POST', body });
const date = new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 10);
const evaluatedOn = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const permissions = {
  enabled: true, tests: true, zones: true, evaluations: true, simulations: true, suggestions: true, plans: true,
  approveZones: true, approvePublication: true,
};
async function step(name, run) { scenario = name; await run(); passed++; }
const ok = result => { assert.equal(result.status, 200, JSON.stringify(result.data)); return result.data; };

try {
  const ca = await fixture('coach-a', 'coach'), cb = await fixture('coach-b', 'coach');
  const aa = await fixture('atleta-a', 'atleta'), ab = await fixture('atleta-b', 'atleta');
  const athleteId = identities['atleta-a'].id;
  const otherId = identities['atleta-b'].id;
  const url = '/calculus?atleta=' + athleteId;
  await db.coachAthlete.create({ data: { coachId: identities['coach-a'].id, athleteId, status: 'active' } });
  await db.coachAthlete.create({ data: { coachId: identities['coach-b'].id, athleteId: otherId, status: 'active' } });
  await db.athleteProfile.create({ data: { userId: athleteId, availableDays: ['seg', 'qua', 'sab'] } });
  const completed = await db.workout.create({ data: {
    userId: athleteId, modality: 'corrida', title: 'Histórico fictício', duration: 30, description: 'Sessão já realizada',
    date: new Date(evaluatedOn), completed: true,
  } });
  const assessment = { kind: 'run', test: 'personalizado', sex: 'masculino', date: evaluatedOn, km: 2.5, seconds: 720 };
  const history = async () => await db.calculusAssessment.count({ where: { athleteId } });
  let record, draft, published;

  await step('bloqueio inicial e escopo de atleta', async () => {
    assert.match((await aa.request('/calculus')).text, /Calculus bloqueado/);
    assert.equal((await calculate(aa, athleteId, 'assessment', assessment)).status, 403);
    assert.equal((await calculate(ab, athleteId, 'assessment', assessment)).status, 404);
    assert.equal((await cb.request(url)).status, 404);
    assert.equal((await calculate(cb, athleteId, 'permissions', permissions)).status, 404);
  });
  await step('coach registra teste e preserva histórico', async () => {
    record = ok(await calculate(ca, athleteId, 'assessment', assessment));
    assert.equal(record.authorId, identities['coach-a'].id);
    assert.equal(await history(), 1);
    assert.match((await ca.request(url)).text, /Permissões do Calculus/);
    assert.equal((await calculate(cb, otherId, 'approve-zones', record.id)).status, 422);
  });
  await step('zonas oficiais ficam no perfil do atleta vinculado', async () => {
    const approved = ok(await calculate(ca, athleteId, 'approve-zones', record.id));
    assert.equal(approved.zones.length, 5);
    assert.equal((await db.athleteProfile.findUnique({ where: { userId: athleteId } })).calculusOfficialZones.assessmentId, record.id);
  });
  const input = () => ({ assessmentId: record.id, goal: 'Condicionamento', startDate: date, weeks: 4,
    days: ['seg', 'qua', 'sab'], floorKph: 6 });
  await step('prévia do plano e rascunho com o motor nativo', async () => {
    const p = ok(await calculate(ca, athleteId, 'plan', input()));
    assert.equal(p.weeks.length, 4);
    assert.ok(p.workouts.some(w => w.structure.method.source === 'calculus'));
    draft = ok(await calculate(ca, athleteId, 'plan', { ...input(), save: true }));
    assert.ok(draft.draftId);
    assert.match((await ca.request('/coach/atletas/' + athleteId + '?rascunho=' + draft.draftId)).text, /Rascunho privado/);
  });
  await step('rascunho privado não aparece no calendário ou na área do atleta', async () => {
    assert.equal(await db.workout.count({ where: { userId: athleteId } }), 1);
    assert.doesNotMatch((await aa.request('/api/workouts')).text, /calculus-v11\\.1/);
    assert.equal((await coach(aa, 'publish', { athleteId, draftId: draft.draftId, revision: 1, acknowledge: true, instructions: '' })).status, 403);
  });
  await step('coach publica uma vez e mantém o treino realizado', async () => {
    const input = { athleteId, draftId: draft.draftId, revision: 1, acknowledge: true, instructions: 'Orientação fictícia' };
    ok(await coach(ca, 'publish', input));
    assert.equal((await coach(ca, 'publish', input)).status, 409);
    published = await db.workout.findMany({ where: { userId: athleteId, completed: false }, orderBy: { date: 'asc' } });
    assert.ok(published.length > 0);
    assert.equal((await db.workout.findUnique({ where: { id: completed.id } })).title, completed.title);
    assert.equal(await history(), 1);
  });
  await step('treino publicado chega à área existente, ao calendário e às exportações', async () => {
    const w = published.find(item => item.structure.steps.length >= 3);
    assert.ok(w);
    assert.match((await aa.request('/api/workouts')).text, new RegExp(w.id));
    const calendar = await aa.request('/calendario?visao=dia&data=' + w.date.toISOString().slice(0, 10));
    assert.equal(calendar.status, 200);
    assert.ok(calendar.text.includes(w.id));
    assert.match((await aa.request('/api/workouts?start=' + w.date.toISOString().slice(0, 10) + '&end=' + w.date.toISOString())).text, new RegExp(w.id));
    assert.equal((await aa.request('/plano')).status, 200);
    assert.ok((await aa.request('/api/workouts/export?id=' + w.id + '&format=pdf')).bytes?.length > 1000);
    const planPdf = await aa.request('/api/plan/export?planId=' + w.planId + '&format=pdf');
    assert.equal(planPdf.status, 200);
    assert.ok(planPdf.bytes?.length > 1000);
    const fit = await aa.request('/api/workouts/export?id=' + w.id + '&format=fit&mode=km');
    assert.equal(fit.status, 200);
    const decoder = new Decoder(Stream.fromByteArray(Array.from(fit.bytes)));
    assert.equal(decoder.isFIT(), true);
    const decoded = decoder.read();
    assert.equal(decoded.errors.length, 0);
    assert.equal(decoded.messages.workoutStepMesgs.length, w.structure.steps.length);
    assert.ok(decoded.messages.workoutStepMesgs.every(step => step.durationType === 'distance' && step.targetType === 'speed'));
    const tcx = await aa.request('/api/workouts/export?id=' + w.id + '&format=tcx');
    assert.match(tcx.text, /<Workouts>/);
    assert.equal((tcx.text.match(/<Step /g) ?? []).length, w.structure.steps.length);
    assert.equal((await ab.request('/api/workouts/export?id=' + w.id + '&format=pdf')).status, 403);
  });
  await step('permissões independentes e solicitação de revisão', async () => {
    ok(await calculate(ca, athleteId, 'permissions', { ...permissions, simulations: false }));
    assert.equal((await calculate(aa, athleteId, 'simulate', { km: 5, seconds: 1500, sex: 'masculino' })).status, 403);
    ok(await calculate(aa, athleteId, 'assessment', assessment));
    assert.equal(await history(), 2);
    assert.equal((await calculate(aa, athleteId, 'plan', { ...input(), save: true })).status, 403);
    ok(await calculate(ca, athleteId, 'permissions', { ...permissions, approvePublication: false, approveZones: false }));
    const athleteTest = ok(await calculate(aa, athleteId, 'assessment', assessment));
    const profile = await db.athleteProfile.findUnique({ where: { userId: athleteId } });
    assert.equal(profile.calculusOfficialZones.assessmentId, athleteTest.id);
    assert.equal(ok(await calculate(aa, athleteId, 'plan', { ...input(), save: true })).submitted, true);
    assert.equal(await db.workout.count({ where: { userId: athleteId, completed: false } }), published.length);
  });
  await step('bloqueio do Calculus preserva treino e exportação', async () => {
    ok(await calculate(ca, athleteId, 'permissions', { ...permissions, enabled: false }));
    assert.match((await aa.request('/calculus')).text, /Calculus bloqueado/);
    assert.equal((await calculate(aa, athleteId, 'plan', input())).status, 403);
    assert.equal((await aa.request('/api/workouts/export?id=' + published[0].id + '&format=pdf')).status, 200);
    ok(await calculate(ca, athleteId, 'permissions', permissions));
    assert.doesNotMatch((await aa.request('/calculus')).text, /Calculus bloqueado/);
  });
  await step('conflito com plano publicado exige revisão antes de uma segunda publicação', async () => {
    const extra = ok(await calculate(ca, athleteId, 'plan', { ...input(), save: true }));
    const conflict = await coach(ca, 'publish', { athleteId, draftId: extra.draftId, revision: 1, acknowledge: true, instructions: '' });
    assert.equal(conflict.status, 409);
    assert.equal(await db.workout.count({ where: { userId: athleteId, completed: false } }), published.length);
  });
  await step('editar sessão publicada mantém a origem e atualiza calendário e exportação', async () => {
    const w = published.find(item => item.structure.steps.length >= 3);
    const title = 'Sessão Calculus revisada';
    const edited = ok(await coach(ca, 'session', {
      athleteId, session: {
        id: w.id, date: w.date.toISOString().slice(0, 10), title, modality: 'corrida', phase: w.phase,
        prescriptionMode: 'distancia', blocks: w.structure.steps.map(s => ({
          kind: s.kind, label: s.label, seconds: s.durationSeconds, zone: s.zone, distanceMeters: s.distanceMeters,
        })),
      },
    }));
    ok(await coach(ca, 'publish', { athleteId, draftId: edited.id, revision: edited.revision, acknowledge: true, instructions: '' }));
    const saved = await db.workout.findUnique({ where: { id: w.id } });
    assert.equal(saved.title, title);
    assert.equal(saved.structure.method.source, 'calculus');
    assert.match((await aa.request('/calendario?data=' + w.date.toISOString().slice(0, 10))).text, /Sessão Calculus revisada/);
    assert.equal((await aa.request('/api/workouts/export?id=' + w.id + '&format=fit')).status, 200);
  });
  await step('encerrar vínculo revoga Calculus e preserva dados do atleta', async () => {
    ok(await coach(ca, 'end', { athleteId }));
    assert.equal((await calculate(ca, athleteId, 'assessment', assessment)).status, 404);
    assert.match((await aa.request('/api/workouts')).text, new RegExp(published[0].id));
    assert.equal(await history(), 3);
  });
  console.log(JSON.stringify({ aprovados: passed, falhas: 0 }));
} catch (error) {
  console.error(JSON.stringify({ aprovados: passed, falhas: 1, scenario }));
  console.error(error.stack?.split("\n").filter(line => line.includes("calculus-smoke.mjs")).slice(0, 2).join("\n"));
  console.error(error.code ?? error.name, typeof error.actual === "number" ? error.actual : "", typeof error.expected === "number" ? error.expected : "");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
