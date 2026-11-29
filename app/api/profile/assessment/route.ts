import { refreshFutureBikeTargets } from '@/lib/workout-reassessment';
import { publicProfile } from '@/lib/profile-public';
import { assessmentData, assessmentReadiness } from '@/lib/assessment-validation';
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/db';

export const dynamic = 'force-dynamic';
const options = {headers:{'Cache-Control':'no-store'}};

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({error:'Não autorizado'},{status:401,...options});
  const userId = session.user.id;
  const body = await req.json().catch(() => null);
  try {
    const result = await prisma.$transaction(async tx => {
      const previous = await tx.athleteProfile.findUnique({ where: { userId } });
      const parsed = assessmentData(body, previous);
      if (!parsed.ok) return { error: 'Confira os dados da triagem.', details: parsed.errors };
      const assessment = assessmentReadiness({ ...previous, ...parsed.data });
      const changes = {
        ...parsed.data,
        assessmentEditedAt: new Date(),
        assessmentEditorId: userId,
        coachAssessmentDone: assessment.complete,
      };
      const profile = await tx.athleteProfile.upsert({
        where: { userId },
        update: changes,
        create: { ...changes, userId, availableDays: parsed.data.availableDays || [] },
      });
      const updatedFutureBikeWorkouts = await refreshFutureBikeTargets(tx, userId, previous, profile);
      return { ok: true, assessment, updatedFutureBikeWorkouts };
    }, { isolationLevel: 'Serializable', timeout: 20000 });
    return NextResponse.json(result, { status: result.ok ? 200 : 422, ...options });
  } catch (error) {
    if (typeof error === 'object' && error && 'code' in error && ['P2034', 'P2002'].includes(String(error.code))) {
      return NextResponse.json({ error: 'A triagem foi alterada durante a gravação. Reabra os dados e revise antes de salvar.' }, { status: 409, ...options });
    }
    throw error;
  }
}

export async function GET() {
  const session=await auth();
  if(!session?.user?.id) return NextResponse.json({error:'Não autorizado'},{status:401,...options});
  const profile=await prisma.athleteProfile.findUnique({where:{userId:session.user.id}});
  return NextResponse.json(publicProfile(profile),options);
}
