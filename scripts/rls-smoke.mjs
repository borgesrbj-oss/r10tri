import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const database = new URL(process.env.DATABASE_URL || '');
if (database.hostname !== '127.0.0.1' || !['/r10tri_test', '/r10tri_ci'].includes(database.pathname))
  throw new Error('Execute somente em um banco local isolado.');
database.searchParams.set('connection_limit', '1');
const db = new PrismaClient({ datasourceUrl: database.toString() });
const tag = randomUUID();
const user = (index, role) => db.user.create({ data: { email: `${index}-${tag}@example.invalid`, role } });
function scoped(actor, query, write = false) {
  return db.$transaction(async tx => {
    if (write) await tx.$executeRaw`SET LOCAL ROLE gotri_scoped_writer`;
    else await tx.$executeRaw`SET LOCAL ROLE gotri_scoped_reader`;
    if (actor) await tx.$queryRaw`SELECT set_config('gotri.actor_id', ${actor.id}, true)`;
    return query(tx);
  });
}

try {
  const [coachA, coachB, athleteA, athleteB, admin] = await Promise.all(
    ['coach', 'coach', 'atleta', 'atleta', 'admin'].map((role, index) => user(index, role)),
  );
  await db.athleteProfile.create({ data: { userId: athleteA.id, availableDays: [], ftp: 245 } });
  const link = await db.coachAthlete.create({ data: { coachId: coachA.id, athleteId: athleteA.id, status: 'active' } });
  await db.coachAthlete.create({ data: { coachId: coachB.id, athleteId: athleteB.id, status: 'active' } });
  await db.coachAthlete.create({ data: { coachId: coachA.id, athleteId: athleteB.id, status: 'pending' } });
  const now = new Date();
  const plan = owner => db.trainingPlan.create({ data: { name: 'Teste de isolamento', userId: owner.id, startDate: now, endDate: now } });
  const [planA, planB] = await Promise.all([plan(athleteA), plan(athleteB)]);
  const workout = (owner, planId) => db.workout.create({ data: {
    userId: owner.id, planId, title: 'Sessão de teste', description: 'Sessão fictícia', duration: 30, modality: 'corrida', date: now,
  } });
  const [workoutA, workoutB] = await Promise.all([workout(athleteA, planA.id), workout(athleteB, planB.id)]);
  const planIds = [planA.id, planB.id];
  const workoutIds = [workoutA.id, workoutB.id];
  const view = actor => scoped(actor, async tx => {
    const plans = await tx.trainingPlan.findMany({ where: { id: { in: planIds } }, select: { id: true } });
    const workouts = await tx.workout.findMany({ where: { id: { in: workoutIds } }, select: { id: true } });
    return { plans: plans.map(row => row.id), workouts: workouts.map(row => row.id) };
  });
  const ownA = { plans: [planA.id], workouts: [workoutA.id] };
  const ownB = { plans: [planB.id], workouts: [workoutB.id] };
  const none = { plans: [], workouts: [] };
  assert.deepEqual(await view(coachA), ownA);
  assert.deepEqual(await view(coachB), ownB);
  assert.deepEqual(await view(athleteA), ownA);
  assert.deepEqual(await view(athleteB), ownB);
  assert.deepEqual(await view(admin), none);
  assert.deepEqual(await view(null), none);
  assert.deepEqual(await scoped(coachA, tx => tx.athleteProfile.findUnique({ where: { userId: athleteA.id }, select: { ftp: true } })), { ftp: 245 });
  await assert.rejects(scoped(coachA, tx => tx.$queryRaw`SELECT "intervalsIcuApiKey" FROM public."AthleteProfile" WHERE "userId" = ${athleteA.id}`));
  await assert.rejects(scoped(coachA, tx => tx.$executeRaw`UPDATE public."Workout" SET title = 'Indevido' WHERE id = ${workoutA.id}`));
  const update = (actor, id) => scoped(actor, tx => tx.workout.updateMany({ where: { id }, data: { title: 'Novo título autorizado' } }), true);
  assert.equal((await update(coachA, workoutA.id)).count, 1);
  assert.equal((await update(coachA, workoutB.id)).count, 0);
  assert.equal((await update(athleteA, workoutA.id)).count, 0);
  assert.equal((await update(admin, workoutA.id)).count, 0);
  await db.coachAthlete.update({ where: { id: link.id }, data: { mayGeneratePlan: true } });
  assert.equal((await update(athleteA, workoutA.id)).count, 1);
  assert.deepEqual(await scoped(athleteA, tx => tx.athleteProfile.update({ where: { userId: athleteA.id }, select: { userId: true }, data: { trainingGoal: '5k' } }), true), { userId: athleteA.id });
  await assert.rejects(scoped(athleteA, tx => tx.workout.updateMany({ where: { id: workoutA.id }, data: { planId: planB.id } }), true));
  await db.workout.update({ where: { id: workoutA.id }, data: { coachManaged: true } });
  assert.equal((await update(athleteA, workoutA.id)).count, 0);
  await db.workout.update({ where: { id: workoutA.id }, data: { completed: true } });
  assert.equal((await update(coachA, workoutA.id)).count, 0);
  assert.equal((await scoped(coachA, tx => tx.trainingPlan.deleteMany({ where: { id: planA.id } }), true)).count, 0);
  await db.coachAthlete.update({ where: { id: link.id }, data: { status: 'ended' } });
  assert.deepEqual(await view(coachA), none);
  assert.equal((await update(coachA, workoutA.id)).count, 0);
  await db.user.update({ where: { id: coachB.id }, data: { blockedAt: now } });
  assert.deepEqual(await view(coachB), none);
  assert.deepEqual(await view(athleteB), ownB);
  console.log('RLS validado no PostgreSQL com dois coaches e dois atletas, sem acesso cruzado nem vazamento de contexto.');
} finally {
  await db.$disconnect();
}
