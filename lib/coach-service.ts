import { calculusAccess, permissionsFor } from './calculus-service';
import { calculusPlanRequest } from './calculus-input';
import { calculusVersion, paceZones, type ReferenceSex } from './calculus-math';
import { generateCalculusPlan, generateCalculusSession } from './calculus-plan';
import { hasReportedCondition } from './assessment-review';
import {preparationIssues} from './training-audit';
import { assessmentIssue } from './assessment-review';
import { buildWaLink } from './wa';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from './db';
import { activeLink, CoachError, lockAthleteCalendar, type Actor } from './coach-access';
import {
  compileSession,
  draftPreview,
  hasIncompleteDraftBrick,
  orderedDraftChanges,
  sessionSchema,
  type DraftChange,
  type DraftPayload,
} from './coach-editor';
import { assessmentData, assessmentReadiness } from './assessment-validation';
import { publicProfile } from './profile-public';
import { calendarDay, generateStructuredPlan, readWorkoutStructure } from './training-structure';
import { buildBrickTransition, describeBrickTransition, isBrickTransition } from './brick-transition';
import { editWorkoutStructure } from './workout-edit';
import { describeStructure } from './training-structure';
import { INVITATION_DURATION_MS, newInvitation, invitationUrl } from './invitations';
import { configuredAppOrigin } from './auth-policy';
import { assumePlanWriter } from './tenant-db';
import { retargetBike } from './workout-reassessment';
import { trainingFeedback } from './training-feedback';
import { coachRaceTargetsSchema, configuredRaceTargets, getTriathlonFormat, getTriathlonRaceTarget, triathlonLevel } from './triathlon-race';

const json = (v: unknown) =>
  JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const activePlans = { OR: [{ planId: null }, { plan: { status: 'active' } }] };
export const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const serial = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
  timeout: 20000,
};
const identity = z.string().min(1).max(128);
function coach(actor: Actor) {
  if (actor.role !== 'coach')
    throw new CoachError('Área exclusiva do coach autorizado.');
}
async function audit(
  tx: Prisma.TransactionClient,
  linkId: string,
  actorId: string,
  action: string,
  details: unknown,
) {
  await tx.coachAudit.create({
    data: { linkId, actorId, action, details: json(details) },
  });
}
function future(date: string) {
  if (!calendarDay(date) || date < today())
    throw new CoachError('Edite somente sessões de hoje ou futuras.', 422);
}
async function editable(
  tx: Prisma.TransactionClient,
  athleteId: string,
  id: string,
) {
  const w = await tx.workout.findFirst({
    where: { id, userId: athleteId, ...activePlans },
  });
  if (!w) throw new CoachError('Treino não encontrado.', 404);
  if (w.completed || w.date.toISOString().slice(0, 10) < today())
    throw new CoachError(
      'O histórico realizado ou passado deve ser preservado.',
      409,
    );
  return w;
}
async function loadDraft(
  tx: Prisma.TransactionClient,
  actor: Actor,
  athleteId: string,
  id: string,
  revision: number,
) {
  const link = await activeLink(tx, actor, athleteId, true);
  const draft = await tx.coachDraft.findFirst({
    where: { id, linkId: link.id, status: 'draft', revision },
  });
  if (!draft)
    throw new CoachError(
      'Rascunho alterado, publicado ou inacessível. Atualize a página.',
      409,
    );
  return { link, draft, payload: draft.payload as unknown as DraftPayload };
}
async function saveDraft(
  tx: Prisma.TransactionClient,
  actor: Actor,
  athleteId: string,
  payload: DraftPayload,
  instructions: string,
  id?: string,
  revision?: number,
) {
  const link = await activeLink(tx, actor, athleteId, true);
  if (payload.changes.length > 500)
    throw new CoachError('Revise até 500 alterações por publicação.', 422);
  if (id) {
    await loadDraft(tx, actor, athleteId, id, revision!);
    return tx.coachDraft.update({
      where: { id },
      data: {
        payload: json(payload),
        instructions,
        revision: { increment: 1 },
      },
    });
  }
  return tx.coachDraft.create({
    data: { linkId: link.id, payload: json(payload), instructions },
  });
}
async function state(tx: Prisma.TransactionClient, athleteId: string) {
  const [profile, workouts] = await Promise.all([
    tx.athleteProfile.findUnique({ where: { userId: athleteId } }),
    tx.workout.findMany({
      where: { userId: athleteId, ...activePlans },
      orderBy: [{date:'asc'},{partOrder:'asc'}],
      include: { log: true },
    }),
  ]);
  return { profile, workouts };
}

export async function inviteAthlete(actor: Actor, input: unknown) {
  coach(actor);
  const b = z
    .object({
      email: z.string().trim().email().max(254),
      name: z.string().trim().min(1).max(120),
      whatsapp: z.string().max(30).optional(),
    })
    .parse(input);
  const email = b.email.trim().toLowerCase();
  return prisma.$transaction(async (tx) => {
    const existing = await tx.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      select: { id: true, role: true, password: true },
    });
    if ((existing && existing.role !== 'atleta') || existing?.id === actor.id)
      throw new CoachError(
        'Não é possível vincular essa conta como atleta.',
        409,
      );
    const athlete =
      existing ??
      (await tx.user.create({ data: { email, name: b.name, role: 'atleta' } }));
    const previous = await tx.coachAthlete.findUnique({
      where: {
        coachId_athleteId: { coachId: actor.id, athleteId: athlete.id },
      },
    });
    if (previous?.status === 'active' || previous?.status === 'invited') {
      if (existing?.password)
        throw new CoachError('Este atleta já tem vínculo ativo com você.', 409);
      const invitation = newInvitation(email);
      await tx.verificationToken.deleteMany({
        where: { identifier: invitation.record.identifier },
      });
      await tx.verificationToken.create({ data: invitation.record });
      await tx.coachAthlete.update({ where: { id: previous.id }, data: { invitationExpiresAt: invitation.record.expires } });
      await audit(tx, previous.id, actor.id, 'primeiro_acesso_renovado', {});
      const url = invitationUrl(configuredAppOrigin(), email, invitation.token);
      return {
        ok: true,
        id: athlete.id,
        invitationUrl: url,
        whatsappUrl: buildWaLink(b.whatsapp, 'Você recebeu um convite para entrar no Gotri. Defina sua senha em até 48 horas: ' + url),
        message:
          'Convite de primeiro acesso renovado. Os links anteriores foram invalidados.',
      };
    }
    if (previous?.status === 'pending' && (!previous.invitationExpiresAt || previous.invitationExpiresAt > new Date()))
      return {
        ok: true,
        pending: true,
        message: 'Convite pendente. O atleta pode aceitar na própria área.',
      };
    const firstInvitation = existing ? null : newInvitation(email);
    const expiresAt = firstInvitation?.record.expires ?? new Date(Date.now() + INVITATION_DURATION_MS);
    const link = await tx.coachAthlete.upsert({
      where: {
        coachId_athleteId: { coachId: actor.id, athleteId: athlete.id },
      },
      create: {
        coachId: actor.id,
        athleteId: athlete.id,
        status: existing ? 'pending' : 'invited',
        invitationExpiresAt: expiresAt,
      },
      update: {
        status: 'pending',
        invitationExpiresAt: expiresAt,
        mayGeneratePlan: false,
        calculusPermissions: Prisma.DbNull,
        respondedAt: null,
        revision: { increment: 1 },
      },
    });
    await audit(
      tx,
      link.id,
      actor.id,
      existing ? 'convite_enviado' : 'atleta_cadastrado',
      { name: b.name },
    );
    let url: string | undefined;
    if (firstInvitation) {
      await tx.verificationToken.create({ data: firstInvitation.record });
      url = invitationUrl(configuredAppOrigin(), email, firstInvitation.token);
      await tx.athleteProfile.create({
        data: { userId: athlete.id, availableDays: [], whatsapp: b.whatsapp },
      });
    }
    return {
      ok: true,
      id: athlete.id,
      pending: Boolean(existing),
      invitationUrl: url,
      whatsappUrl: url ? buildWaLink(b.whatsapp, 'Você recebeu um convite para entrar no Gotri. Defina sua senha em até 48 horas: ' + url) : null,
      message: existing
        ? 'Convite disponível na área do atleta. O acesso só será liberado após o aceite.'
        : 'Novo atleta cadastrado. Compartilhe o link de primeiro acesso de forma privada.',
    };
  }, serial);
}

export async function respondInvitation(actor: Actor, input: unknown) {
  if (actor.role !== 'atleta')
    throw new CoachError('Somente o atleta pode responder.');
  const b = z.object({ id: identity, accept: z.boolean() }).parse(input);
  return prisma.$transaction(async (tx) => {
    const changed = await tx.coachAthlete.updateMany({
      where: {
        id: b.id, athleteId: actor.id, status: 'pending',
        OR: [{ invitationExpiresAt: null }, { invitationExpiresAt: { gt: new Date() } }],
        coach: { blockedAt: null, archivedAt: null, role: 'coach' },
      },
      data: {
        status: b.accept ? 'active' : 'rejected',
        respondedAt: new Date(),
        revision: { increment: 1 },
      },
    });
    if (changed.count !== 1)
      throw new CoachError('Convite não encontrado ou já respondido.', 409);
    await audit(
      tx,
      b.id,
      actor.id,
      b.accept ? 'convite_aceito' : 'convite_recusado',
      {},
    );
    return { ok: true };
  }, serial);
}
export async function confirmInvitationShared(actor: Actor, input: unknown) {
  coach(actor);
  const body = z.object({ id: identity }).parse(input);
  return prisma.$transaction(async tx => {
    const updated = await tx.coachAthlete.updateMany({
      where: {
        id: body.id, coachId: actor.id, status: 'invited',
        invitationExpiresAt: { gt: new Date() },
        coach: { role: 'coach', blockedAt: null, archivedAt: null },
      },
      data: { revision: { increment: 1 } },
    });
    if (updated.count !== 1) throw new CoachError('Convite ativo não encontrado. Renove o link se tiver expirado.', 404);
    await audit(tx, body.id, actor.id, 'envio_convite_confirmado', {});
    return { ok: true };
  }, serial);
}
export async function endLink(actor: Actor, input: unknown) {
  const b = z.object({ athleteId: identity }).parse(input);
  return prisma.$transaction(async (tx) => {
    const link = await activeLink(tx, actor, b.athleteId, true);
    await tx.coachAthlete.update({
      where: { id: link.id },
      data: { status: 'ended', respondedAt: new Date(), mayGeneratePlan: false },
    });
    await audit(tx, link.id, actor.id, 'vinculo_encerrado', {
      historyPreserved: true,
    });
    return { ok: true };
  }, serial);
}
export async function setAthleteGeneration(actor: Actor, input: unknown) {
  const body = z.object({ athleteId: identity, enabled: z.boolean() }).parse(input);
  return prisma.$transaction(async tx => {
    const link = await activeLink(tx, actor, body.athleteId, true);
    await tx.coachAthlete.update({ where: { id: link.id }, data: { mayGeneratePlan: body.enabled } });
    await audit(tx, link.id, actor.id, 'permissao_gerar_plano_alterada', { enabled: body.enabled });
    return { ok: true, enabled: body.enabled };
  }, serial);
}
export async function coachProfile(actor: Actor, input: unknown) {
  const b = z
    .object({ athleteId: identity, profile: z.record(z.string(), z.unknown()) })
    .parse(input);
  return prisma.$transaction(async (tx) => {
    const link = await activeLink(tx, actor, b.athleteId, true);
    const previous = await tx.athleteProfile.findUnique({
      where: { userId: b.athleteId },
    });
    const parsed = assessmentData(b.profile, previous);
    if (!parsed.ok)
      throw new CoachError(
        'Confira os campos: ' +
          parsed.errors.map((e) => e.field + ' — ' + e.message).join('; '),
        422,
        parsed.errors,
      );
    const assessmentEdit = {
      assessmentEditedAt: new Date(),
      assessmentEditorId: actor.id,
      coachAssessmentDone: assessmentReadiness({ ...previous, ...parsed.data }).complete,
    };
    const profile = await tx.athleteProfile.upsert({
      where: { userId: b.athleteId },
      create: { userId: b.athleteId, availableDays: [], ...parsed.data, ...assessmentEdit },
      update: { ...parsed.data, ...assessmentEdit },
    });
    await audit(tx, link.id, actor.id, 'dados_esportivos_atualizados', {
      before: publicProfile(previous),
      after: publicProfile(profile),
    });
    return {
      ok: true,
      profile: publicProfile(profile),
      message:
        'Dados salvos. Revise os rascunhos e os treinos publicados antes de aplicar novos alvos.',
    };
  }, serial);
}

const envelope = z
  .object({
    athleteId: identity,
    draftId: identity.optional(),
    revision: z.number().int().positive().optional(),
    instructions: z.string().max(10000).default(''),
  })
  .refine(
    (v) => !v.draftId || Boolean(v.revision),
    'Informe a revisão atual do rascunho.',
  );
export async function upsertSession(actor: Actor, input: unknown) {
  const b = envelope
    .and(
      z.object({
        session: sessionSchema,
        changeKey: identity.optional(),
        duplicate: z.boolean().default(false),
      }),
    )
    .parse(input);
  future(b.session.date);
  return prisma.$transaction(async (tx) => {
    await activeLink(tx, actor, b.athleteId, true);
    const { profile } = await state(tx, b.athleteId);
    let payload: DraftPayload = {
      baseProfileAt: profile?.updatedAt.toISOString() ?? null,
      changes: [],
    };
    if (b.draftId)
      payload = (
        await loadDraft(tx, actor, b.athleteId, b.draftId, b.revision!)
      ).payload;
    let original = null;
    const changedDraft = b.changeKey
      ? payload.changes.find((c) => c.key === b.changeKey)
      : undefined;
    if (b.changeKey && !changedDraft)
      throw new CoachError('Alteração não encontrada no rascunho.', 404);
    if (changedDraft?.id && b.session.id !== changedDraft.id)
      throw new CoachError(
        'O vínculo com a sessão original deve ser preservado.',
        422,
      );
    if (b.session.id) {
      original = b.duplicate
        ? await tx.workout.findFirst({
            where: { id: b.session.id, userId: b.athleteId },
          })
        : await editable(tx, b.athleteId, b.session.id);
      if (!original) throw new CoachError('Sessão não encontrada.', 404);
    }
    const prior = !b.duplicate ? changedDraft ?? original : null;
    const priorStructure = prior ? readWorkoutStructure(prior.structure) : null;
    let compiled: DraftChange[];
    try {
      if (prior && priorStructure && isBrickTransition(prior, priorStructure)) {
        const [block] = b.session.blocks;
        if (b.session.blocks.length !== 1 || block.kind !== 'recuperacao' || !block.passive || block.repeat !== 1 || block.distanceMeters || block.seconds > 1800) {
          throw new Error('Edite o tempo da transição como um único bloco passivo de até 30 minutos.');
        }
        const structure = { ...buildBrickTransition(block.seconds, b.session.phase, priorStructure.transition), origin: 'coach' as const };
        const description = describeBrickTransition(structure);
        compiled = [{
          key: randomUUID(), date: b.session.date, title: b.session.title, modality: 'descanso',
          duration: Math.ceil(block.seconds / 60), phase: b.session.phase, targetZone: null, paused: false, structure,
          description: b.session.notes && b.session.notes !== prior.description ? description + '\n\nOrientação do coach: ' + b.session.notes : description,
        }];
      } else {
        const ref = priorStructure?.method?.source === 'calculus' ? priorStructure.thresholdReference?.value : undefined;
        const workingProfile = ref ? { ...profile, calculusOfficialZones: { zones: paceZones(3600 / ref) } } : profile;
        compiled = compileSession(b.session, workingProfile);
        if (ref && compiled.length === 1 && compiled[0].modality === 'corrida') {
          const structure = compiled[0].structure as import('./training-types').WorkoutStructure;
          structure.method = priorStructure?.method;
          structure.thresholdReference = priorStructure?.thresholdReference;
        }
      }
    } catch (e) {
      throw new CoachError((e as Error).message, 422);
    }
    if (original && !b.duplicate && compiled.length !== 1)
      throw new CoachError(
        'Crie o brick como nova sessão e cancele explicitamente as sessões substituídas.',
        422,
      );
    if (original && !b.duplicate) {
      const pending=payload.changes.find(c=>c.id===original.id);
      if(pending?.baseUpdatedAt!==undefined && pending.baseUpdatedAt!==original.updatedAt.toISOString())
        throw new CoachError('A sessão publicada mudou. Retire a alteração pendente e reabra a versão atual antes de editar.',409);
      compiled[0].id = original.id;
      compiled[0].baseUpdatedAt = original.updatedAt.toISOString();
      payload.changes = payload.changes.filter((c) => c.id !== original.id);
    }
    if (prior?.brickGroupId) {
      if (compiled.length !== 1 || compiled[0].modality !== prior.modality) {
        throw new CoachError('Mantenha a modalidade da parte do brick. Para substituir o combinado, remova ou cancele suas partes e crie um novo brick.', 422);
      }
      compiled[0].brickGroupId = prior.brickGroupId;
      compiled[0].partOrder = prior.partOrder;
    }
    if (prior?.weekNumber != null && compiled.length === 1) compiled[0].weekNumber = prior.weekNumber;
    if (b.changeKey) {
      payload.changes = payload.changes.filter((c) => c.key !== b.changeKey);
    }
    payload.changes.push(...compiled);
    return saveDraft(
      tx,
      actor,
      b.athleteId,
      payload,
      b.instructions,
      b.draftId,
      b.revision,
    );
  }, serial);
}

export async function draftOperation(actor: Actor, input: unknown) {
  const b = envelope
    .and(
      z.object({
        operation: z.enum([
          'cancel',
          'shorten',
          'move',
          'substitute',
          'discardChange',
        ]),
        ids: z.array(identity).min(1).max(500),
        date: z.string().optional(),
        minutes: z.number().int().min(4).max(1440).optional(),
        modality: z
          .enum(['corrida', 'ciclismo', 'natacao', 'forca'])
          .optional(),
        shiftDays: z.number().int().min(-90).max(90).optional(),
        factor: z.number().min(0.1).max(2).optional(),
      }),
    )
    .parse(input);
  return prisma.$transaction(async (tx) => {
    await activeLink(tx, actor, b.athleteId, true);
    const { profile } = await state(tx, b.athleteId);
    let payload: DraftPayload = {
      baseProfileAt: profile?.updatedAt.toISOString() ?? null,
      changes: [],
    };
    if (b.draftId)
      payload = (
        await loadDraft(tx, actor, b.athleteId, b.draftId, b.revision!)
      ).payload;
    for (const id of b.ids) {
      if (b.operation === 'discardChange') {
        payload.changes = payload.changes.filter((c) => c.key !== id);
        continue;
      }
      const w = await editable(tx, b.athleteId, id);
      const previous = payload.changes.find((c) => c.id === id);
      let change: DraftChange = previous ?? {
        key: randomUUID(),
        id: w.id,
        brickGroupId:w.brickGroupId,partOrder:w.partOrder,
        baseUpdatedAt: w.updatedAt.toISOString(),
        date: w.date.toISOString().slice(0, 10),
        title: w.title,
        description: w.description,
        modality: w.modality,
        duration: w.duration,
        targetZone: w.targetZone,
        phase: w.phase ?? 'base',
        structure: w.structure,
        paused: w.paused,
      };
      if (b.operation === 'cancel') change.paused = true;
      if (b.operation === 'move') {
        if (!b.date && b.shiftDays === undefined)
          throw new CoachError('Informe data ou deslocamento.', 422);
        change.date =
          b.date ??
          new Date(
            new Date(change.date + 'T12:00:00Z').getTime() +
              b.shiftDays! * 86400000,
          )
            .toISOString()
            .slice(0, 10);
        future(change.date);
      }
      if (b.operation === 'shorten' || b.operation === 'substitute') {
        const minutes =
          b.minutes ??
          Math.max(4, Math.floor(change.duration * (b.factor ?? 0.8)));
        if (b.operation === 'shorten' && minutes >= change.duration)
          throw new CoachError('Encurtar exige duração menor.', 422);
        if (b.operation === 'substitute' && !b.modality)
          throw new CoachError('Informe modalidade.', 422);
        try {
          const structure = editWorkoutStructure(
            change.structure,
            minutes,
            (b.modality ?? change.modality) as any,
            null,
            profile,
          );
          change = {
            ...change,
            duration: minutes,
            modality: b.modality ?? change.modality,
            structure,
            description:
              describeStructure(structure) + '\n\n' + change.description,
            spec: undefined,
            title: b.modality
              ? 'Sessão substituída · ' + b.modality
              : change.title,
          };
        } catch {
          throw new CoachError(
            'Sessão sem blocos válidos. Abra o editor para estruturar.',
            422,
          );
        }
      }
      payload.changes = payload.changes.filter((c) => c.id !== id);
      payload.changes.push(change);
    }
    return saveDraft(
      tx,
      actor,
      b.athleteId,
      payload,
      b.instructions,
      b.draftId,
      b.revision,
    );
  }, serial);
}

export async function generateCoachDraft(actor: Actor, input: unknown) {
  const b = envelope
    .and(
      z.object({
        startDate: z.string(),
        weeks: z.number().int().min(1).max(24),
      }),
    )
    .parse(input);
  future(b.startDate);
  return prisma.$transaction(async (tx) => {
    await activeLink(tx, actor, b.athleteId, true);
    const { profile, workouts } = await state(tx, b.athleteId);
    const ready = assessmentReadiness(profile);
    if (!ready.complete)
      throw new CoachError(
        'Complete a triagem: ' + ready.missing.join(', '),
        422,
        ready.issues,
      );
    const races = await tx.targetRace.findMany({
      where: { userId: b.athleteId },
      orderBy: { date: 'asc' },
    });
    const specificIssues=preparationIssues(profile,races,b.startDate);
    if(specificIssues.length)throw new CoachError('Revise os dados da triagem para esta modalidade.',422,specificIssues);
    const since = new Date(Date.now() - 7 * 86400000);
    const logs = await tx.workoutLog.findMany({
      where: { userId: b.athleteId, completedAt: { gte: since } },
      orderBy: { completedAt: 'desc' },
      take: 50,
    });
    const generated = generateStructuredPlan(
      profile,
      races,
      profile!.availableDays,
      b.startDate,
      b.weeks,
      trainingFeedback(
        logs,
        workouts.filter((w) => !w.paused),
      ),
    );
    if (generated.summary.assessmentIssues?.length)
      throw new CoachError(generated.summary.assessmentIssues[0].message, 422, generated.summary.assessmentIssues);
    const end = new Date(
      new Date(b.startDate + 'T12:00:00Z').getTime() + b.weeks * 7 * 86400000,
    )
      .toISOString()
      .slice(0, 10);
    const replacements = workouts.filter(
      (w) =>
        !w.completed &&
        w.date.toISOString().slice(0, 10) >= b.startDate &&
        w.date.toISOString().slice(0, 10) < end,
    );
    const changes: DraftChange[] = replacements.map((w) => ({
      key: randomUUID(),
      id: w.id,
      brickGroupId:w.brickGroupId,partOrder:w.partOrder,
      baseUpdatedAt: w.updatedAt.toISOString(),
      date: w.date.toISOString().slice(0, 10),
      title: w.title,
      description: w.description,
      modality: w.modality,
      duration: w.duration,
      targetZone: w.targetZone,
      phase: w.phase ?? 'base',
      weekNumber: w.weekNumber,
      tssEstimate: w.tssEstimate,
      structure: w.structure,
      paused: true,
    }));
    const groupIds = new Map<string, string>();
    for (const { brickGroupKey, ...workout } of generated.workouts) {
      if (brickGroupKey && !groupIds.has(brickGroupKey)) groupIds.set(brickGroupKey, randomUUID());
      changes.push({ ...workout, date: workout.date.slice(0, 10), key: randomUUID(), paused: false,
        ...(brickGroupKey ? { brickGroupId: groupIds.get(brickGroupKey) } : {}),
      });
    }
    const reviewPending = generated.warnings.find(warning => warning.startsWith('Prescrição pendente'));
    if (!generated.workouts.length && generated.summary.requiresCoachReview && reviewPending)
      throw new CoachError(reviewPending, 422);
    if (!generated.workouts.length)
      throw new CoachError('Sem sessões viáveis para esta disponibilidade.', 422, ['weeklyHours','availableDays',...Object.keys(profile?.dailyMinutes && typeof profile.dailyMinutes==='object'?profile.dailyMinutes:{}).map(day=>'dailyMinutes.'+day)].map(field=>assessmentIssue(field,'Revise a disponibilidade: os limites atuais não permitem encaixar sessões.')!));
    const race = races.find(item => item.id === generated.summary.raceId);
    return saveDraft(
      tx,
      actor,
      b.athleteId,
      { baseProfileAt: profile?.updatedAt.toISOString() ?? null, changes, generation: generated.summary,
        ...(race ? { baseRaceAt: race.updatedAt.toISOString() } : {}),
      },
      b.instructions,
    );
  }, serial);
}

export async function publishDraft(actor: Actor, input: unknown) {
  const b = z
    .object({
      athleteId: identity,
      draftId: identity,
      revision: z.number().int().positive(),
      acknowledge: z.literal(true),
      instructions: z.string().max(10000),
    })
    .parse(input);
  return prisma.$transaction(async (tx) => {
    await activeLink(tx, actor, b.athleteId);
    await lockAthleteCalendar(tx, b.athleteId);
    const { link, draft, payload } = await loadDraft(
      tx,
      actor,
      b.athleteId,
      b.draftId,
      b.revision,
    );
    const { profile, workouts } = await state(tx, b.athleteId);
    if (payload.baseProfileAt !== (profile?.updatedAt.toISOString() ?? null))
      throw new CoachError(
        'Triagem ou disponibilidade mudou. Atualize os alvos e revise a proposta antes de publicar.',
        409,
      );
    if (payload.baseRaceAt && payload.generation?.raceId) {
      const race = await tx.targetRace.findFirst({ where: { id: payload.generation.raceId, userId: b.athleteId }, select: { updatedAt: true } });
      if (race?.updatedAt.toISOString() !== payload.baseRaceAt) {
        throw new CoachError('A prova-alvo mudou. Gere outra proposta para revisar o calendário e as metas por segmento.', 409);
      }
    }
    if (!payload.changes.length)
      throw new CoachError('Rascunho sem alterações.', 422);
    if (hasIncompleteDraftBrick(workouts, payload))
      throw new CoachError('Revise o brick. O pedal e a corrida precisam permanecer juntos, na ordem e no mesmo dia.', 422);
    if (payload.calculus) {
      const kept = payload.changes.filter(change => !change.paused && readWorkoutStructure(change.structure)?.method?.source === 'calculus');
      const safety = calculusSafetyIssues(profile, kept.map(change => ({
        date: change.date, duration: change.duration, weekNumber: change.weekNumber ?? 1,
        race: readWorkoutStructure(change.structure)?.method?.protocol === 'PROVA',
      })));
      if (safety.length) throw new CoachError(safety.join(' '), 422);
      const cancelled = new Set(payload.changes.filter(change => change.paused).map(change => change.id));
      if (kept.some(change => workouts.some(current =>
        current.id !== change.id && !cancelled.has(current.id) && !current.paused &&
        current.modality === 'corrida' && current.date.toISOString().slice(0, 10) === change.date))) {
        throw new CoachError('Há corridas já registradas nas mesmas datas. Na revisão, mova as propostas ou cancele explicitamente as sessões futuras que serão substituídas.', 409);
      }
      const keepDates = kept.map(change => change.date);
      if (new Set(keepDates).size !== keepDates.length) throw new CoachError('Revise duas corridas Calculus na mesma data antes de publicar.', 409);
    }
    const snapshots = [];
    for (const c of orderedDraftChanges(payload.changes)) {
      future(c.date);
      if (c.id) {
        const original = await editable(tx, b.athleteId, c.id);
        if (original.updatedAt.toISOString() !== c.baseUpdatedAt)
          throw new CoachError(
            'Uma sessão mudou desde o rascunho. Reabra o treino e revise o conflito.',
            409,
          );
        snapshots.push({ key: c.key, before: original, after: c });
      } else snapshots.push({ key: c.key, before: null, after: c });
    }
    const review = draftPreview(workouts, payload, profile);
    const publication = await tx.coachPublication.create({
      data: {
        linkId: link.id,
        draftId: draft.id,
        authorName: actor.name ?? 'Coach',
        instructions: b.instructions,
        changes: json({ sessions: snapshots, review }),
      },
    });
    await assumePlanWriter(tx, actor);
    let plan = await tx.trainingPlan.findFirst({
      where: { userId: b.athleteId, status: 'active' },
      orderBy: { createdAt: 'desc' },
    });
    if (!plan)
      plan = await tx.trainingPlan.create({
        data: {
          userId: b.athleteId,
          name: 'Periodização do coach',
          generatedBy: 'coach',
          startDate: new Date(payload.changes[0].date),
          endDate: new Date(payload.changes[payload.changes.length - 1].date),
        },
      });
    for (const c of payload.changes) {
      const data = {
        date: new Date(c.date + 'T12:00:00Z'),
        title: c.title,
        description: c.description,
        modality: c.modality,
        duration: c.duration,
        targetZone: c.targetZone,
        phase: c.phase,
        structure: json(c.structure),
        paused: c.paused,
        coachManaged: true,
        brickGroupId:c.brickGroupId??null,partOrder:c.partOrder??0,
        coachPublicationId: publication.id,
        weekNumber: c.weekNumber ?? undefined,
        tssEstimate: c.tssEstimate ?? null,
      };
      if (c.id) {
        const result = await tx.workout.updateMany({
          where: {
            id: c.id,
            userId: b.athleteId,
            completed: false,
            updatedAt: new Date(c.baseUpdatedAt!),
          },
          data,
        });
        if (result.count !== 1)
          throw new CoachError(
            'Treino concluído ou editado durante a publicação.',
            409,
          );
      } else
        await tx.workout.create({
          data: { ...data, userId: b.athleteId, planId: plan.id },
        });
    }
    const bounds = await tx.workout.aggregate({
      where: { planId: plan.id },
      _min: { date: true },
      _max: { date: true },
    });
    await tx.trainingPlan.update({
      where: { id: plan.id },
      data: {
        startDate: bounds._min.date ?? plan.startDate,
        endDate: bounds._max.date ?? plan.endDate,
        summary: json({
          ...(payload.generation ?? (plan.summary &&
          typeof plan.summary === 'object' &&
          !Array.isArray(plan.summary)
            ? plan.summary
            : {})),
          coachPublicationId: publication.id,
        }),
        ...(payload.generation ? { raceId: payload.generation.raceId ?? null } : {}),
      },
    });
    await tx.$executeRaw`SET LOCAL ROLE NONE`;
    await tx.coachDraft.update({
      where: { id: draft.id },
      data: {
        status: 'published',
        instructions: b.instructions,
        revision: { increment: 1 },
      },
    });
    await audit(tx, link.id, actor.id, 'periodizacao_publicada', {
      publicationId: publication.id,
      sessions: payload.changes.length,
    });
    await tx.coachMessage.create({
      data: {
        userId: b.athleteId,
        coachId: actor.id,
        message: `Nova publicação de ${actor.name ?? 'seu coach'}: ${payload.changes.length} alteração(ões). ${b.instructions}`,
      },
    });
    return { ok: true, publicationId: publication.id, review };
  }, serial);
}

export async function rebaseDraft(actor: Actor, input: unknown) {
  const b = z
    .object({
      athleteId: identity,
      draftId: identity,
      revision: z.number().int().positive(),
    })
    .parse(input);
  return prisma.$transaction(async (tx) => {
    const { draft, payload } = await loadDraft(
      tx,
      actor,
      b.athleteId,
      b.draftId,
      b.revision,
    );
    const { profile } = await state(tx, b.athleteId);
    if (payload.generation?.raceId) {
      const race = await tx.targetRace.findFirst({ where: { id: payload.generation.raceId, userId: b.athleteId } });
      if (!race || (payload.baseRaceAt && race.updatedAt.toISOString() !== payload.baseRaceAt)) {
        throw new CoachError('A prova-alvo mudou. Gere outra proposta para revisar o calendário e as metas por segmento.', 409);
      }
      payload.generation.raceTarget = getTriathlonRaceTarget(race, profile);
    }
    for (const c of payload.changes) {
      if (c.id) {
        const original = await editable(tx, b.athleteId, c.id);
        if (original.updatedAt.toISOString() !== c.baseUpdatedAt)
          throw new CoachError(
            'Há conflito de sessão. Remova a alteração pendente e reabra a versão publicada antes de editar.',
            409,
          );
      }
      if (c.spec) {
        const compiled = compileSession(c.spec, profile);
        if (compiled.length === 1) {
          c.structure = compiled[0].structure;
          c.description = compiled[0].description;
        }
      } else if (c.modality === 'ciclismo') {
        const updated = retargetBike(c.structure, profile ?? {});
        if (updated) {
          c.structure = updated;
          c.description = describeStructure(updated);
        }
      }
    }
    payload.baseProfileAt = profile?.updatedAt.toISOString() ?? null;
    return tx.coachDraft.update({
      where: { id: draft.id },
      data: { payload: json(payload), revision: { increment: 1 } },
    });
  }, serial);
}

export async function coachAthleteData(actor: Actor, athleteId: string) {
  coach(actor);
  return prisma.$transaction(async (tx) => {
    const link = await activeLink(tx, actor, athleteId);
    const user = await tx.user.findUniqueOrThrow({
      where: { id: athleteId },
      select: { id: true, name: true, email: true, createdAt: true },
    });
    const { profile, workouts } = await state(tx, athleteId);
    const assessmentEditor = profile?.assessmentEditorId && await tx.user.findUnique({
      where: { id: profile.assessmentEditorId }, select: { name: true, role: true },
    });
    const [races, drafts, publications, audits, history, plans] = await Promise.all([
      tx.targetRace.findMany({
        where: { userId: athleteId },
        orderBy: { date: 'asc' },
      }),
      tx.coachDraft.findMany({
        where: { linkId: link.id, status: 'draft' },
        orderBy: { updatedAt: 'desc' },
      }),
      tx.coachPublication.findMany({
        where: { linkId: link.id },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      tx.coachAudit.findMany({
        where: { linkId: link.id },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      tx.workout.findMany({
        where: { userId: athleteId, completed: true },
        include: { log: true },
        orderBy: { date: 'desc' },
        take: 100,
      }),
      tx.trainingPlan.findMany({
        where: { userId: athleteId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, name: true, status: true },
      }),
    ]);
    return {
      athlete: user,
      mayGeneratePlan: link.mayGeneratePlan,
      calculusPermissions: permissionsFor(link.calculusPermissions),
      assessmentEdit: profile?.assessmentEditedAt && assessmentEditor
        ? { at: profile.assessmentEditedAt, name: assessmentEditor.name, role: assessmentEditor.role }
        : null,
      profile: publicProfile(profile),
      races,
      workouts,
      history,
      drafts: drafts.map(draft => {
        const payload = draft.payload as unknown as DraftPayload;
        const race = races.find(item => item.id === payload.generation?.raceId);
        return {
          ...draft,
          payload: { ...payload, changes: orderedDraftChanges(payload.changes) },
          review: draftPreview(workouts, payload, profile),
          profileConflict: payload.baseProfileAt !== (profile?.updatedAt.toISOString() ?? null),
          raceConflict: Boolean(payload.baseRaceAt && payload.baseRaceAt !== race?.updatedAt.toISOString()),
          brickConflict: hasIncompleteDraftBrick(workouts, payload),
        };
      }),
      publications,
      plans,
      audits,
    };
  });
}

export async function coachList(actor: Actor) {
  coach(actor);
  const links = await prisma.coachAthlete.findMany({
    where: { coachId: actor.id, status: { in: ['active', 'pending', 'invited'] } },
    include: {
      audits: {
        where: { action: { in: ['atleta_cadastrado', 'primeiro_acesso_renovado', 'envio_convite_confirmado'] } },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { action: true },
      },
      athlete: {
        select: {
          id: true,
          name: true,
          email: true,
          trainingPlans: {
            where: { status: 'active' },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              workouts: {
                where: { date: { gte: new Date(today()) }, paused: false },
                orderBy: { date: 'asc' },
                take: 1,
                select: { phase: true },
              },
            },
          },
          targetRaces: {
            where: { date: { gte: new Date(today()) } },
            orderBy: { date: 'asc' },
            take: 1,
          },
          workouts: {
            where: {
              ...activePlans,
              date: { lte: new Date(today() + 'T23:59:59Z') },
            },
            orderBy: { date: 'desc' },
            take: 5,
            include: { log: true },
          },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });
  return links.map((l) => ({
    id: l.id,
    status: l.status,
    invitationStatus: l.status === 'active' ? 'Aceito' :
      l.invitationExpiresAt && l.invitationExpiresAt <= new Date() ? 'Expirado' :
      l.status === 'pending' || l.audits[0]?.action === 'envio_convite_confirmado' ? 'Enviado' : 'Link pronto',
    athlete: l.athlete,
    ...(l.status !== 'active'
      ? {
          athlete: {
            id: l.athlete.id,
            name: l.status === 'invited' ? l.athlete.name : 'Convite pendente',
            email: l.athlete.email,
          },
        }
      : {}),
  }));
}

export async function coachRace(actor: Actor, input: unknown) {
  const b = z
    .object({
      athleteId: identity,
      id: identity.optional(),
      name: z.string().trim().min(1).max(200),
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .refine((v) => Boolean(calendarDay(v))),
      distance: z.string().trim().min(1).max(100),
      priority: z.enum(['A', 'B', 'C']),
      notes: z.string().max(2000).default(''),
      segmentTargets: coachRaceTargetsSchema.optional(),
    })
    .parse(input);
  return prisma.$transaction(async (tx) => {
    const link = await activeLink(tx, actor, b.athleteId, true);
    const { athleteId, id, segmentTargets, ...values } = b;
    const format = getTriathlonFormat(values);
    if (segmentTargets && !format)
      throw new CoachError('As metas por segmento exigem formato sprint, olímpico, 70.3 ou Ironman.', 422);
    const old = id ? await tx.targetRace.findFirst({ where: { id, userId: athleteId } }) : null;
    if (id && !old) throw new CoachError('Prova não encontrada.', 404);
    const config = old && configuredRaceTargets(old);
    const sameEvent = config && config.format === format && old.name === b.name && old.date.toISOString().slice(0, 10) === b.date;
    let nextTargets: Prisma.InputJsonValue | typeof Prisma.DbNull | undefined;
    if (segmentTargets && format) {
      const { confirmed, ...fields } = segmentTargets;
      const profile = confirmed ? await tx.athleteProfile.findUnique({ where: { userId: athleteId }, select: { level: true } }) : null;
      const reviewedLevel = triathlonLevel(profile?.level);
      if (confirmed && !reviewedLevel)
        throw new CoachError('Informe o nível do atleta na triagem antes de confirmar as referências.', 422);
      nextTargets = json({ ...fields, format, reviewedLevel });
    } else if (config && !sameEvent) nextTargets = Prisma.DbNull;
    const data = { ...values, date: new Date(b.date + 'T12:00:00Z'), segmentTargets: nextTargets };
    let race;
    if (id) {
      race = await tx.targetRace.update({
        where: { id, userId: athleteId },
        data,
      });
    } else
      race = await tx.targetRace.create({
        data: {
          ...data,
          userId: athleteId,
        },
      });
    await audit(tx, link.id, actor.id, 'prova_atualizada', { race });
    return { ok: true };
  }, serial);
}

export async function coachMessage(actor: Actor, input: unknown) {
  const b = z
    .object({
      athleteId: identity,
      message: z.string().trim().min(1).max(4000),
    })
    .parse(input);
  return prisma.$transaction(async (tx) => {
    const link = await activeLink(tx, actor, b.athleteId, true);
    await tx.coachMessage.create({
      data: { userId: b.athleteId, coachId: actor.id, message: b.message },
    });
    await audit(tx, link.id, actor.id, 'orientacao_enviada', {
      message: b.message,
    });
    const profile = await tx.athleteProfile.findUnique({
      where: { userId: b.athleteId },
      select: { whatsapp: true },
    });
    return {
      ok: true,
      message: 'Orientação enviada dentro do app.',
      waLink: buildWaLink(profile?.whatsapp, b.message),
    };
  }, serial);
}

export async function saveDraftNotes(actor:Actor,input:unknown){const b=z.object({athleteId:identity,draftId:identity,revision:z.number().int().positive(),instructions:z.string().max(10000)}).parse(input);return prisma.$transaction(async tx=>{const {draft}=await loadDraft(tx,actor,b.athleteId,b.draftId,b.revision);return tx.coachDraft.update({where:{id:draft.id},data:{instructions:b.instructions,revision:{increment:1}}});},serial);}

function calculusSafetyIssues(profile: { currentInjuries?: string | null; medicalConditions?: string | null; weeklyHours?: number | null; dailyMinutes?: unknown } | null,
  workouts: { date: string; weekNumber: number; duration: number; race: boolean }[]) {
  const issues: string[] = [];
  if (hasReportedCondition(profile?.currentInjuries) || hasReportedCondition(profile?.medicalConditions)) {
    issues.push('A triagem indica uma lesão atual ou condição de saúde. A prescrição Calculus precisa de revisão profissional.');
  }
  const weekly = new Map<number, number>();
  const daily = profile?.dailyMinutes as Record<string, number> | null;
  const weekdays = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
  for (const row of workouts) {
    if (row.race) continue;
    weekly.set(row.weekNumber, (weekly.get(row.weekNumber) ?? 0) + row.duration);
    const day = new Date(row.date + 'T12:00:00Z').getUTCDay();
    if (typeof daily?.[weekdays[day]] === 'number' && row.duration > daily[weekdays[day]]) {
      issues.push('A sessão de ' + row.date + ' ultrapassa o limite diário da triagem.');
    }
  }
  const cap = profile?.weeklyHours;
  if (cap && [...weekly.values()].some(minutes => minutes > cap * 60)) issues.push('O plano ultrapassa o limite semanal da triagem.');
  return issues;
}

export async function planWithCalculus(actor: Actor, athleteId: string, input: unknown) {
  const request = calculusPlanRequest.parse(input);
  future(request.startDate);
  return prisma.$transaction(async tx => {
    if (request.save) {
      if (actor.role === 'coach') await activeLink(tx, actor, athleteId);
      else if (actor.id !== athleteId || actor.role !== 'atleta') throw new CoachError('Atleta não encontrado.', 404);
      await lockAthleteCalendar(tx, athleteId);
    }
    const access = await calculusAccess(tx, actor, athleteId, request.save);
    if (!access.coach && (!access.permissions.enabled || !(request.single ? access.permissions.suggestions : access.permissions.plans))) {
      throw new CoachError('O coach precisa liberar esta modalidade de geração.');
    }
    if (!access.coach && request.save && access.permissions.approvePublication) {
      throw new CoachError('O coach precisa preparar o rascunho para publicação.');
    }
    const assessment = await tx.calculusAssessment.findFirst({ where: { id: request.assessmentId, athleteId, kind: 'run' } });
    if (!assessment || assessment.version !== calculusVersion) throw new CoachError('Selecione um teste de corrida desta versão do Calculus.', 422);
    const results = assessment.results as { vdot: number; extrapolated?: boolean };
    const { sex } = assessment.inputs as { sex: ReferenceSex };
    const parameters = { ...request, sex, vdot: results.vdot,
      distanceOverrides: request.single ? undefined : request.distanceOverrides,
      phaseOverrides: Object.fromEntries(Object.entries(request.phaseOverrides ?? {}).map(([week, phase]) => [Number(week), phase])) };
    const plan = generateCalculusPlan(parameters);
    const workouts = request.single ? request.protocol && request.singleKm !== undefined
      ? [generateCalculusSession(parameters, request.protocol, request.singleKm)] : plan.workouts.slice(0, 1) : plan.workouts;
    if (!workouts.length) throw new CoachError('Nenhuma sessão coube nos dias informados.', 422);
    const profile = await tx.athleteProfile.findUnique({ where: { userId: athleteId } });
    const warnings = [...new Set([
      ...calculusSafetyIssues(profile, workouts.map(w => ({ ...w, race: w.structure.method?.protocol === 'PROVA' }))),
      ...(results.extrapolated ? ['O resultado está fora da faixa de referência do teste para prescrição automática.'] : []),
      ...(!request.single ? plan.warnings : []),
    ])];
    if (request.save) {
      if (warnings.length) throw new CoachError(warnings.join(' '), 422);
      const changes: DraftChange[] = workouts.map(workout => ({ ...workout, key: randomUUID(), paused: false }));
      const payload: DraftPayload = { baseProfileAt: profile?.updatedAt.toISOString() ?? null, changes,
        calculus: { assessmentId: assessment.id, version: calculusVersion } };
      if (access.coach) {
        const draft = await saveDraft(tx, actor, athleteId, payload, '');
        return { draftId: draft.id };
      }
      const links = await tx.coachAthlete.findMany({
        where: { athleteId, status: 'active', coach: { role: 'coach', blockedAt: null, archivedAt: null } },
        select: { id: true },
      });
      if (links.length !== 1) throw new CoachError('A ficha tem mais de um coach. Peça ao responsável para revisar a proposta.', 409);
      const draft = await tx.coachDraft.create({ data: { linkId: links[0].id, payload: json(payload) } });
      await audit(tx, links[0].id, actor.id, 'calculus.plan.requested', { draftId: draft.id, assessmentId: assessment.id });
      return { submitted: true };
    }
    const visibleWorkouts = access.coach || access.permissions.zones ? workouts : workouts.map(w => ({
      date: w.date, title: w.title, duration: w.duration, weekNumber: w.weekNumber,
    }));
    return { workouts: visibleWorkouts, weeks: request.single ? [] : plan.weeks, initialKm: plan.initialKm, level: plan.level, warnings };
  }, serial);
}
