export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/db';
import { calendarEditDeniedMessage, lockAthleteCalendar, mayGeneratePlan } from '@/lib/coach-access';
import { assumePlanWriter } from '@/lib/tenant-db';

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: 'Não autorizado' }, { status: 401 });
  const { id } = await req.json();
  if (!id)
    return NextResponse.json({ error: 'ID obrigatório' }, { status: 400 });

  const actor = session.user;
  return prisma.$transaction(async tx => {
    await lockAthleteCalendar(tx, actor.id);
    const plan = await tx.trainingPlan.findFirst({ where: { id, userId: actor.id } });
    if (!plan) return NextResponse.json({ error: 'Plano não encontrado' }, { status: 404 });
    if (!(await mayGeneratePlan(actor, tx, true)))
      return NextResponse.json({ error: calendarEditDeniedMessage }, { status: 403 });
    await tx.$queryRaw`SELECT id FROM public."Workout" WHERE "planId" = ${plan.id} AND "userId" = ${actor.id} FOR UPDATE`;
    const protectedSessions = await tx.workout.count({
      where: {
        planId: plan.id,
        OR: [{ completed: true }, { coachManaged: true }],
      },
    });
    if (protectedSessions)
      return NextResponse.json({
        error: 'Plano contém histórico realizado ou prescrição do coach. Preserve o plano e solicite revisão.',
      }, { status: 409 });
    await assumePlanWriter(tx, actor);
    await tx.workout.deleteMany({ where: { planId: plan.id, userId: actor.id } });
    await tx.trainingPlan.delete({ where: { id: plan.id, userId: actor.id } });
    return NextResponse.json({ ok: true });
  });
}
