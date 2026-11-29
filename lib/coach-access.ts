import { prisma } from './db';
import type { Prisma } from '@prisma/client';

export type Actor = { id: string; role?: string | null; name?: string | null };
export class CoachError extends Error {
  constructor(
    message: string,
    public status = 403,
    public assessmentIssues?: {field:string;message:string}[],
  ) {
    super(message);
  }
}
/** Usado também nas rotas legadas: nenhum papel de coach equivale a acesso global. */
export function athleteScope(actor: Actor): Prisma.UserWhereInput {
  return actor.role === 'coach'
    ? {
        OR: [
          { id: actor.id },
          {
            role: 'atleta',
            athleteLinks: { some: { coachId: actor.id, status: 'active' } },
          },
        ],
      }
    : { id: actor.id };
}
export async function canAccessAthlete(actor: Actor, athleteId: string) {
  return Boolean(
    await prisma.user.findFirst({
      where: { AND: [{ id: athleteId }, athleteScope(actor)] },
      select: { id: true },
    }),
  );
}
export const generationDeniedMessage = 'Seu coach precisa liberar a geração de planos para você.';
export const calendarEditDeniedMessage = 'Seu coach precisa liberar a edição dos seus treinos planejados.';
export const coachPlanConflictMessage = 'Existem sessões publicadas pelo coach. Solicite uma proposta revisada na Área do Coach; o plano atual foi preservado.';

export async function hasFutureCoachWorkouts(userId: string, db: Prisma.TransactionClient = prisma) {
  return Boolean(await db.workout.findFirst({
    where: {
      userId,
      coachManaged: true,
      completed: false,
      date: { gte: new Date(new Date().toISOString().slice(0, 10)) },
      OR: [{ planId: null }, { plan: { status: 'active' } }],
    },
    select: { id: true },
  }));
}

export async function lockAthleteCalendar(db: Prisma.TransactionClient, athleteId: string) {
  await db.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${athleteId} FOR NO KEY UPDATE`;
}

export async function mayGeneratePlan(actor: Actor, db: Prisma.TransactionClient = prisma, lock = false) {
  if (actor.role === 'coach') return true;
  if (actor.role !== 'atleta') return false;
  if (lock) {
    const allowed = await db.$queryRaw<{ id: string }[]>`
      SELECT link."id" FROM "CoachAthlete" link
      JOIN "User" coach ON coach."id" = link."coachId"
      WHERE link."athleteId" = ${actor.id} AND link."status" = 'active' AND link."mayGeneratePlan"
        AND coach."role" = 'coach' AND coach."blockedAt" IS NULL AND coach."archivedAt" IS NULL
      ORDER BY link."id" LIMIT 1 FOR SHARE OF link, coach
    `;
    return allowed.length > 0;
  }
  return Boolean(await db.coachAthlete.findFirst({
    where: {
      athleteId: actor.id, status: 'active', mayGeneratePlan: true,
      coach: { role: 'coach', blockedAt: null, archivedAt: null },
    },
    select: { id: true },
  }));
}

export async function activeLink(
  tx: Prisma.TransactionClient,
  actor: Actor,
  athleteId: string,
  lock = false,
) {
  if (actor.role !== 'coach' || actor.id === athleteId)
    throw new CoachError('Área exclusiva do coach autorizado.');
  const link = await tx.coachAthlete.findUnique({
    where: { coachId_athleteId: { coachId: actor.id, athleteId }, coach: { role: 'coach', blockedAt: null, archivedAt: null } },
  });
  if (!link || link.status !== 'active')
    throw new CoachError('Vínculo ativo não encontrado.', 404);
  if (lock) {
    const changed = await tx.coachAthlete.updateMany({
      where: { id: link.id, status: 'active' },
      data: { revision: { increment: 1 } },
    });
    if (changed.count !== 1)
      throw new CoachError('O vínculo foi encerrado. Atualize a página.', 409);
  }
  return link;
}
export function coachErrorResponse(error: unknown) {
  if (error instanceof CoachError)
    return Response.json({ error: error.message, ...(error.assessmentIssues ? {assessmentIssues:error.assessmentIssues} : {}) }, { status: error.status });
  if (
    typeof error === 'object' &&
    error &&
    'code' in error &&
    ['P2034', 'P2002'].includes(String(error.code))
  )
    return Response.json(
      {
        error:
          'Os dados mudaram durante esta operação. Atualize e revise antes de repetir.',
      },
      { status: 409 },
    );
  console.error('Falha na operação da área do coach.');
  return Response.json(
    { error: 'Não foi possível concluir a operação. Tente novamente.' },
    { status: 500 },
  );
}
