import { canAccessAthlete } from '@/lib/coach-access';
export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/db';
import { buildFit, slugify } from '@/lib/export-builders';
import { parsePaceSeconds, runThreshold } from '@/lib/training-zones';
import { exportThresholds, readAsAthleteOrCoach } from '@/lib/tenant-db';

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: 'Não autorizado' }, { status: 401 });

  const id = req.nextUrl.searchParams.get('id');
  if (!id)
    return NextResponse.json({ error: 'id obrigatório' }, { status: 400 });

  const owner = await prisma.workout.findUnique({ where: { id }, select: { userId: true } });
  if (!owner)
    return NextResponse.json(
      { error: 'Treino não encontrado' },
      { status: 404 },
    );

  if (!(await canAccessAthlete(session.user, owner.userId))) {
    return NextResponse.json({ error: 'Sem permissão' }, { status: 403 });
  }

  // Modo de exportação: 'zona' (alvo por zona de FC, por tempo) ou 'km' (por distância).
  const mode =
    (req.nextUrl.searchParams.get('mode') || 'zona').toLowerCase() === 'km'
      ? 'km'
      : 'zona';
  // Pace de limiar do atleta (para converter tempo->distância na corrida).
  const { workout, profile } = await readAsAthleteOrCoach(session.user, async (tx) => {
    const workout = await tx.workout.findUnique({ where: { id } });
    const profile = workout ? await tx.athleteProfile.findUnique({
      where: { userId: workout.userId }, select: exportThresholds,
    }) : null;
    return { workout, profile };
  });
  if (!workout) return NextResponse.json({ error: 'Treino não encontrado' }, { status: 404 });
  const thresholdPaceSec = runThreshold(profile) ?? parsePaceSeconds(profile?.runPace);

  const buffer = buildFit(workout, { mode, thresholdPaceSec });
  const ds = workout.date
    ? new Date(workout.date).toISOString().slice(0, 10)
    : null;
  const filename =
    (ds ? ds + '_' : '') +
    slugify(workout.title) +
    (mode === 'km' ? '_km' : '_fc') +
    '.fit';

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}
