import { canAccessAthlete, coachPlanConflictMessage, generationDeniedMessage, hasFutureCoachWorkouts, lockAthleteCalendar, mayGeneratePlan } from '@/lib/coach-access';
export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/db';
import { assumePlanWriter } from '@/lib/tenant-db';

// Cria um plano VAZIO para o coach montar a planilha manualmente, treino a treino.
// Determinístico e gratuito (não usa IA/créditos).
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: 'Não autorizado' }, { status: 401 });
  const role = (session.user as any).role;

  let targetUserId: string | undefined;
  try {
    const b = await req.json();
    targetUserId = b?.targetUserId;
  } catch {}
  // Coach pode criar para um atleta específico; atleta cria apenas para si
  const userId =
    role === 'coach' && targetUserId ? String(targetUserId) : session.user.id;

  if (userId !== session.user.id) {
    if (!(await canAccessAthlete(session.user, userId)))
      return Response.json(
        { error: 'Vínculo ativo não encontrado.' },
        { status: 404 },
      );
    return Response.json(
      { error: 'Crie uma proposta na Área do Coach e publique após revisar.' },
      { status: 409 },
    );
  }
  if (!(await mayGeneratePlan(session.user)))
    return NextResponse.json({ error: generationDeniedMessage }, { status: 403 });
  // Arquiva planos ativos anteriores para manter apenas um plano ativo por atleta
  const now = new Date();
  const result = await prisma.$transaction(async tx => {
    await lockAthleteCalendar(tx, userId);
    if (!(await mayGeneratePlan(session.user, tx, true))) return { status: 403 as const, error: generationDeniedMessage };
    if (await hasFutureCoachWorkouts(userId, tx)) return { status: 409 as const, error: coachPlanConflictMessage };
    await assumePlanWriter(tx, session.user);
    await tx.trainingPlan.updateMany({
      where: { userId, status: 'active' },
      data: { status: 'archived' },
    });
    const plan = await tx.trainingPlan.create({ data: {
      userId,
      name: `Planilha manual - ${now.toLocaleDateString('pt-BR')}`,
      startDate: now,
      endDate: now,
      generatedBy: 'manual',
    } });
    return { status: 200 as const, plan };
  }).catch((error: unknown) => {
    if (typeof error === 'object' && error && 'code' in error && error.code === 'P2034')
      return { status: 409 as const, error: 'O calendário mudou durante a criação. Confira o plano ativo.' };
    throw error;
  });
  if (result.status !== 200) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ planId: result.plan.id });
}
