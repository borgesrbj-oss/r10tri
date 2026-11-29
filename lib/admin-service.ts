import { z } from 'zod';
import { prisma } from './db';
import { CoachError } from './coach-access';
import { configuredAppOrigin } from './auth-policy';
import { createPasswordReset, passwordResetIdentifier, passwordResetUrl } from './password-reset';

const email = z.string().trim().toLowerCase().email().max(320);
const name = z.string().trim().min(2).max(120);
const id = z.string().min(1).max(128);
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), name, email }),
  z.object({ action: z.literal('edit'), id, name, email }),
  z.object({ action: z.enum(['block', 'unblock', 'setup']), id }),
  z.object({ action: z.literal('archive'), id, confirmed: z.literal(true) }),
]);
const summary = {
  id: true, name: true, email: true, blockedAt: true, archivedAt: true,
  _count: { select: { coachingLinks: { where: { status: 'active' } } } },
} as const;

export async function listAdminCoaches() {
  const records = await prisma.user.findMany({
    where: { role: 'coach' },
    select: { ...summary, password: true },
    orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }, { id: 'asc' }],
  });
  return records.map(({ password, ...coach }) => ({ ...coach, firstAccessPending: !password }));
}

export async function manageCoach(actorId: string, input: unknown) {
  const change = action.safeParse(input);
  if (!change.success) throw new CoachError('Confira os dados do coach e tente novamente.', 422);
  const body = change.data;
  return prisma.$transaction(async tx => {
    const admin = await tx.user.findFirst({ where: {
      id: actorId, role: 'admin', blockedAt: null, archivedAt: null, mustChangePassword: false,
    }, select: { id: true } });
    if (!admin) throw new CoachError('Área exclusiva da administração.', 403);

    if (body.action === 'create' || body.action === 'edit') {
      const available = await tx.user.findFirst({ where: {
        email: { equals: body.email, mode: 'insensitive' },
        ...(body.action === 'edit' ? { NOT: { id: body.id } } : {}),
      }, select: { id: true } });
      if (available) throw new CoachError('Já existe uma conta com esse e-mail.', 409);
    }

    if (body.action === 'create') {
      const coach = await tx.user.create({ data: { name: body.name, email: body.email, role: 'coach' }, select: { id: true } });
      await tx.adminAudit.create({ data: { actorId, targetId: coach.id, action: body.action } });
      return { ok: true };
    }

    const coach = await tx.user.findFirst({ where: { id: body.id, role: 'coach', archivedAt: null }, select: { id: true, email: true, blockedAt: true, password: true } });
    if (!coach) throw new CoachError('Coach ativo ou bloqueado não encontrado.', 404);

    if (body.action === 'setup') {
      if (coach.blockedAt || coach.password) throw new CoachError('O link de primeiro acesso está disponível para coaches desbloqueados que ainda não têm senha.', 409);
      const reset = createPasswordReset(coach.id);
      const url = passwordResetUrl(configuredAppOrigin(), coach.id, reset.token);
      await tx.verificationToken.deleteMany({ where: { identifier: reset.record.identifier } });
      await tx.verificationToken.create({ data: reset.record });
      await tx.adminAudit.create({ data: { actorId, targetId: coach.id, action: body.action } });
      return { ok: true, url };
    }

    const changedEmail = body.action === 'edit' && body.email !== coach.email;
    const revoke = changedEmail || body.action !== 'edit';
    const now = new Date();
    await tx.user.update({ where: { id: coach.id }, data: {
      ...(body.action === 'edit' ? { name: body.name, email: body.email, ...(changedEmail ? { emailVerified: null } : {}) } : {}),
      ...(body.action === 'block' ? { blockedAt: now } : {}),
      ...(body.action === 'unblock' ? { blockedAt: null } : {}),
      ...(body.action === 'archive' ? { blockedAt: now, archivedAt: now } : {}),
      ...(revoke ? { authVersion: { increment: 1 } } : {}),
    } });
    if (revoke) await tx.verificationToken.deleteMany({ where: { identifier: passwordResetIdentifier(coach.id) } });
    if (body.action === 'archive') await tx.coachAthlete.updateMany({
      where: { coachId: coach.id, status: { in: ['active', 'pending', 'invited'] } },
      data: { status: 'ended', mayGeneratePlan: false, revision: { increment: 1 } },
    });
    await tx.adminAudit.create({ data: { actorId, targetId: coach.id, action: body.action } });
    return { ok: true };
  }, { isolationLevel: 'Serializable' });
}
