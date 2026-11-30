import { auth } from '@/auth';
import { CoachError, coachErrorResponse } from '@/lib/coach-access';
import { athleteIdentity, approveCalculusZones, recordCalculusAssessment, setCalculusPermissions, simulateCalculus } from '@/lib/calculus-service';
import { CalculusInputError } from '@/lib/calculus-math';
import { planWithCalculus } from '@/lib/coach-service';
import { z } from 'zod';

const headers = { 'Cache-Control': 'private, no-store' };
const operation = z.object({
  athleteId: athleteIdentity, action: z.enum(['assessment', 'permissions', 'approve-zones', 'simulate', 'plan']),
  input: z.unknown(),
});

export async function POST(request: Request) {
  try {
    const session = await auth();
    if (!session?.user?.id) throw new CoachError('Entre no Gotri para acessar o Calculus.', 401);
    if (!request.headers.get('content-type')?.startsWith('application/json')) throw new CoachError('Envie JSON válido.', 415);
    const text = await request.text();
    if (text.length > 32000) throw new CoachError('Dados acima do limite por operação.', 413);
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw new CoachError('Envie JSON válido.', 400); }
    const { athleteId, action, input } = operation.parse(body);
    const actor = session.user;
    const result = await (() => {
      switch (action) {
        case 'assessment': return recordCalculusAssessment(actor, athleteId, input);
        case 'permissions': return setCalculusPermissions(actor, athleteId, input);
        case 'approve-zones': return approveCalculusZones(actor, athleteId, athleteIdentity.parse(input));
        case 'simulate': return simulateCalculus(actor, athleteId, input);
        case 'plan': return planWithCalculus(actor, athleteId, input);
      }
    })();
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof CalculusInputError) return Response.json({ error: error.message }, { status: 422, headers });
    if (error instanceof z.ZodError) {
      return Response.json({ error: 'Revise os campos: ' + error.issues.map(issue => issue.path.join('.') || 'dados').join(', ') }, { status: 422, headers });
    }
    const response = coachErrorResponse(error);
    response.headers.set('Cache-Control', headers['Cache-Control']);
    return response;
  }
}
