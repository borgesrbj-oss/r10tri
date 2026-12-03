import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { activeLink, CoachError, type Actor } from './coach-access';
import { calculusAssessment, calculusPermissions, defaultCalculusPermissions } from './calculus-input';
import { calculusVersion, classify, criticalAssessment, extrapolatedCooper, raceCalculator, runAssessment, runningFloor } from './calculus-math';
import { prisma } from './db';

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
export const calculusTransaction = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 20000 };
export const athleteIdentity = z.string().min(1).max(128);
export function permissionsFor(value: unknown) {
  const parsed = calculusPermissions.safeParse(value);
  return parsed.success ? parsed.data : defaultCalculusPermissions;
}

export async function calculusAccess(tx: Prisma.TransactionClient, actor: Actor, athleteId: string, mutation = false) {
  if (actor.role === 'coach') {
    const link = await activeLink(tx, actor, athleteId, mutation);
    return { coach: true, linkId: link.id, permissions: permissionsFor(link.calculusPermissions) };
  }
  if (actor.role !== 'atleta' || actor.id !== athleteId) throw new CoachError('Atleta não encontrado.', 404);
  if (mutation) {
    // Serializa gravações com mudanças de permissões e de vínculo.
    await tx.$queryRaw`SELECT "id" FROM "CoachAthlete" WHERE "athleteId" = ${athleteId} AND "status" = 'active' ORDER BY "id" FOR SHARE`;
  }
  const links = await tx.coachAthlete.findMany({ where: {
    athleteId, status: 'active', coach: { role: 'coach', blockedAt: null, archivedAt: null },
  }, select: { calculusPermissions: true } });
  const grants = links.map(link => permissionsFor(link.calculusPermissions));
  const all = (key: keyof typeof defaultCalculusPermissions) => grants.length > 0 && grants.every(grant => grant[key]);
  return { coach: false, linkId: null, permissions: {
    enabled: all('enabled'), tests: all('tests'), zones: all('zones'), evaluations: all('evaluations'),
    simulations: all('simulations'), suggestions: all('suggestions'), plans: all('plans'),
    approveZones: !grants.length || grants.some(grant => grant.approveZones),
    approvePublication: !grants.length || grants.some(grant => grant.approvePublication),
  } };
}

export async function calculusAthletes(actor: Actor) {
  if (actor.role !== 'coach') return [];
  const links = await prisma.coachAthlete.findMany({ where: {
    coachId: actor.id, status: 'active', coach: { role: 'coach', blockedAt: null, archivedAt: null },
    athlete: { role: 'atleta', blockedAt: null, archivedAt: null },
  }, select: { athlete: { select: { id: true, name: true } } }, orderBy: { athlete: { name: 'asc' } } });
  return links.map(link => link.athlete);
}

const calculusProfileFields = {
  sex: true, birthDate: true, currentWeight: true, heightCm: true, availableDays: true, calculusOfficialZones: true,
} satisfies Prisma.AthleteProfileSelect;
export async function calculusOverview(actor: Actor, athleteId: string) {
  return prisma.$transaction(async tx => {
    const access = await calculusAccess(tx, actor, athleteId);
    const allowed = access.coach || access.permissions.enabled;
    if (!allowed) return { ...access, athlete: null, profile: null, history: [], testReferences: [], races: [] };
    const lookUpHistory = access.coach || access.permissions.evaluations;
    const [athlete, profile, history, testReferences, races] = await Promise.all([
      tx.user.findUniqueOrThrow({ where: { id: athleteId }, select: { name: true } }),
      tx.athleteProfile.findUnique({ where: { userId: athleteId }, select: calculusProfileFields }),
      lookUpHistory ? tx.calculusAssessment.findMany({ where: { athleteId }, orderBy: [{ testedOn: 'desc' }, { createdAt: 'desc' }], take: 100 }) : [],
      !lookUpHistory && (access.permissions.suggestions || access.permissions.plans) ? tx.calculusAssessment.findMany({
        where: { athleteId, kind: 'run' }, orderBy: [{ testedOn: 'desc' }, { createdAt: 'desc' }], take: 100,
        select: { id: true, testedOn: true },
      }) : [],
      tx.targetRace.findMany({ where: { userId: athleteId }, select: { id: true, name: true, date: true, distance: true }, orderBy: { date: 'asc' } }),
    ]);
    const showZones = access.coach || access.permissions.zones;
    return {
      ...access, athlete,
      profile: profile ? { ...profile, calculusOfficialZones: showZones ? profile.calculusOfficialZones : null } : null,
      history: history.map(row => ({ ...row, results: visibleResults(row.results, showZones, access.coach || access.permissions.simulations) })),
      testReferences, races,
    };
  }, calculusTransaction);
}

function visibleResults(result: unknown, zones: boolean, simulations: boolean) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return {};
  const { zones: bands, floor, predictions, ...indicators } = result as Record<string, unknown>;
  return { ...indicators, ...(zones ? { zones: bands, floor } : {}), ...(simulations ? { predictions } : {}) };
}

export async function recordCalculusAssessment(actor: Actor, athleteId: string, input: unknown) {
  const request = calculusAssessment.parse(input);
  return prisma.$transaction(async tx => {
    const access = await calculusAccess(tx, actor, athleteId, true);
    if (!access.coach && (!access.permissions.enabled || !access.permissions.tests)) throw new CoachError('O coach precisa liberar os testes.');
    if (request.date > new Date().toISOString().slice(0, 10)) throw new CoachError('Use uma data de avaliação já realizada.', 422);
    const profile = request.kind === 'initial' ? await tx.athleteProfile.findUnique({
      where: { userId: athleteId }, select: { birthDate: true },
    }) : null;
    const results = (() => {
      if (request.kind === 'run') {
        const assessment = runAssessment(request.test, request.sex, request.km, request.seconds);
        return { ...assessment, floor: assessment.vdot > 3.5 ? runningFloor(assessment.vdot) : null };
      }
      if (request.kind === 'critical') return criticalAssessment(request.seconds, request.sex);
      const { triceps = 0, subscapular = 0, suprailiac = 0, abdominal = 0 } = request.measurements;
      const km = request.km;
      const seconds = request.seconds;
      const vo2 = km && seconds ? extrapolatedCooper(km, seconds) : null;
      const birth = profile?.birthDate?.toISOString().slice(0, 10);
      const age = birth && birth <= request.date
        ? Number(request.date.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(request.date.slice(5) < birth.slice(5))
        : null;
      return {
        age, sumSkinfolds: triceps + subscapular + suprailiac + abdominal,
        vo2, paceSeconds: km && seconds ? seconds / km : null,
        classification: vo2 !== null ? classify(vo2, request.sex) : null,
      };
    })();
    const row = await tx.calculusAssessment.create({ data: {
      athleteId, authorId: actor.id, kind: request.kind, version: calculusVersion, testedOn: new Date(request.date),
      inputs: json(request), results: json(results),
    } });
    if (!access.coach && !access.permissions.approveZones && access.permissions.zones && 'zones' in results &&
        !('extrapolated' in results && results.extrapolated) && !('implausible' in results && results.implausible)) {
      await persistZones(tx, athleteId, actor.id, row, results.zones);
      const links = await tx.coachAthlete.findMany({ where: { athleteId, status: 'active' }, select: { id: true } });
      await tx.coachAudit.createMany({ data: links.map(link => ({ linkId: link.id, actorId: actor.id,
        action: 'calculus.zones.self-approved', details: json({ assessmentId: row.id, version: row.version }) })) });
    }
    return { ...row, results: visibleResults(results, access.coach || access.permissions.zones, access.coach || access.permissions.simulations) };
  }, calculusTransaction);
}

export async function setCalculusPermissions(actor: Actor, athleteId: string, input: unknown) {
  const permissions = calculusPermissions.parse(input);
  return prisma.$transaction(async tx => {
    const link = await activeLink(tx, actor, athleteId, true);
    await tx.coachAthlete.update({ where: { id: link.id }, data: { calculusPermissions: permissions } });
    await tx.coachAudit.create({ data: { linkId: link.id, actorId: actor.id, action: 'calculus.permissions', details: json(permissions) } });
    return permissions;
  }, calculusTransaction);
}

async function persistZones(tx: Prisma.TransactionClient, athleteId: string, authorId: string,
  row: { id: string; kind: string; version: string }, zones: unknown[]) {
  const snapshot = json({ assessmentId: row.id, source: 'calculus', protocol: row.kind, version: row.version,
    approvedBy: authorId, approvedAt: new Date().toISOString(), zones });
  await tx.athleteProfile.upsert({ where: { userId: athleteId },
    update: { calculusOfficialZones: snapshot }, create: { userId: athleteId, calculusOfficialZones: snapshot } });
  return snapshot;
}

export async function approveCalculusZones(actor: Actor, athleteId: string, assessmentId: string) {
  return prisma.$transaction(async tx => {
    const link = await activeLink(tx, actor, athleteId, true);
    const row = await tx.calculusAssessment.findFirst({ where: { id: assessmentId, athleteId } });
    const results = row?.results as Record<string, unknown> | undefined;
    if (!row || !Array.isArray(results?.zones) || results.extrapolated || results.implausible) {
      throw new CoachError('Selecione um teste válido com zonas elegíveis para aprovação.', 422);
    }
    const snapshot = await persistZones(tx, athleteId, actor.id, row, results.zones);
    await tx.coachAudit.create({ data: { linkId: link.id, actorId: actor.id, action: 'calculus.zones.approved',
      details: json({ assessmentId, version: row.version }) } });
    return snapshot;
  }, calculusTransaction);
}

export async function simulateCalculus(actor: Actor, athleteId: string, input: unknown) {
  const { km, seconds, sex } = z.object({
    km: z.number().positive().max(100), seconds: z.number().positive().max(86400), sex: z.enum(['masculino', 'feminino']),
  }).parse(input);
  return prisma.$transaction(async tx => {
    const access = await calculusAccess(tx, actor, athleteId);
    if (!access.coach && (!access.permissions.enabled || !access.permissions.simulations)) throw new CoachError('O coach precisa liberar as simulações.');
    return raceCalculator(km, seconds, sex);
  }, calculusTransaction);
}
