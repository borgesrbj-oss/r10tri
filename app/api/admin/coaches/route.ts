import { authWithAdmin } from '@/auth';
import { manageCoach } from '@/lib/admin-service';
import { coachErrorResponse, CoachError } from '@/lib/coach-access';

export async function POST(request: Request) {
  try {
    const session = await authWithAdmin();
    if (session?.user?.role !== 'admin') throw new CoachError('Área exclusiva da administração.', 403);
    const input = await request.json().catch(() => null);
    return Response.json(await manageCoach(session.user.id, input), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return coachErrorResponse(error);
  }
}
