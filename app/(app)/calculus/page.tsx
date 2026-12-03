import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { auth } from '@/auth';
import { CalculusDashboard } from '@/components/calculus-dashboard';
import { calculusAthletes, calculusOverview } from '@/lib/calculus-service';
import { CoachError } from '@/lib/coach-access';

export const dynamic = 'force-dynamic';

export default async function CalculusPage({ searchParams }: { searchParams: Promise<{ atleta?: string }> }) {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');
  const actor = session.user;
  if (actor.role !== 'coach' && actor.role !== 'atleta') notFound();
  const athletes = await calculusAthletes(actor);
  const athleteParam = (await searchParams).atleta;
  if (actor.role === 'atleta' && athleteParam && athleteParam !== actor.id) notFound();
  const id = actor.role === 'coach' ? athleteParam : actor.id;
  const selected = id ? await calculusOverview(actor, id).catch(error => {
    if (error instanceof CoachError) notFound();
    throw error;
  }) : null;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header>
        <h1 className="text-3xl font-semibold">Calculus</h1>
        <p className="mt-2 text-muted-foreground">Avaliação, zonas e prescrição de corrida.</p>
      </header>
      {actor.role === 'coach' && (
        <nav aria-label="Atletas no Calculus" className="flex flex-wrap gap-2">
          {athletes.map(athlete => (
            <Link key={athlete.id} href={{ pathname: '/calculus', query: { atleta: athlete.id } }}
              aria-current={athlete.id === id ? 'page' : undefined}
              className={athlete.id === id ? 'rounded-lg bg-primary px-3 py-2 text-primary-foreground' : 'rounded-lg border px-3 py-2'}>
              {athlete.name || 'Atleta'}
            </Link>
          ))}
          {!athletes.length && <p className="text-muted-foreground">Vincule um atleta no painel do coach para começar.</p>}
        </nav>
      )}
      {selected && id && <CalculusDashboard key={id} athleteId={id} data={JSON.parse(JSON.stringify(selected))} />}
    </div>
  );
}
