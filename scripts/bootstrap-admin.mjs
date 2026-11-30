import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { ADMIN_MIN_PASSWORD_LENGTH } from '../lib/admin-password-policy.mjs';

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_INITIAL_PASSWORD;
const coachEmail = process.env.ADMIN_PREVIOUS_COACH_NEW_EMAIL?.trim().toLowerCase();
const coachUsername = process.env.ADMIN_PREVIOUS_COACH_USERNAME?.trim().toLowerCase();
const pendingAdminName = 'Administração Gotri (ativação pendente)';
const validEmail = value => typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

if (!validEmail(email) || !password || password.length < ADMIN_MIN_PASSWORD_LENGTH || Buffer.byteLength(password, 'utf8') > 72 ||
    Boolean(coachEmail) !== Boolean(coachUsername) || (coachEmail && (!validEmail(coachEmail) || coachEmail === email))) {
  console.error('Configure o e-mail do Admin, a senha inicial e, se houver transferência, os dados do coach.');
  process.exit(1);
}

const prisma = new PrismaClient({ log: [] });
try {
  const hash = await bcrypt.hash(password, 12);
  const created = await prisma.$transaction(async tx => {
    const matches = await tx.user.findMany({
      where: { email: { equals: email, mode: 'insensitive' } },
      select: { id: true, role: true, username: true, email: true, name: true },
      take: 2,
    });
    if (matches.length > 1) throw new Error('Conflito de contas');
    const owner = matches[0];
    if (owner?.role === 'admin') {
      if (owner.name !== pendingAdminName) return false;
      if (coachEmail) {
        const coach = await tx.user.findFirst({
          where: { role: 'coach', email: { equals: coachEmail, mode: 'insensitive' }, username: { equals: coachUsername, mode: 'insensitive' } },
          select: { id: true },
        });
        if (!coach) throw new Error('Conta do coach não encontrada no endereço atualizado');
      }
      await tx.user.update({
        where: { id: owner.id },
        data: { name: 'Administração Gotri', password: hash, blockedAt: null, mustChangePassword: true, authVersion: { increment: 1 } },
      });
      await tx.verificationToken.deleteMany({ where: { identifier: 'redefinir-senha:' + owner.id } });
      return true;
    }
    if (owner) {
      if (owner.role !== 'coach' || !coachEmail || owner.username?.toLowerCase() !== coachUsername)
        throw new Error('A conta existente não corresponde ao coach informado');
      const duplicate = await tx.user.findFirst({
        where: { email: { equals: coachEmail, mode: 'insensitive' } },
        select: { id: true },
      });
      if (duplicate) throw new Error('O novo e-mail do coach já está em uso');
      await tx.user.update({
        where: { id: owner.id },
        data: { email: coachEmail, emailVerified: null, authVersion: { increment: 1 } },
      });
      await tx.verificationToken.deleteMany({ where: { identifier: { in: [
        'redefinir-senha:' + owner.id, 'convite:' + owner.email.toLowerCase(),
      ] } } });
    } else if (coachEmail) throw new Error('Conta original do coach ausente');
    const admin = await tx.user.create({
      data: { email, password: hash, role: 'admin', name: 'Administração Gotri', mustChangePassword: true },
      select: { id: true },
    });
    if (owner) await tx.adminAudit.create({ data: { actorId: admin.id, targetId: owner.id, action: 'transferencia_inicial_coach' } });
    return true;
  }, { isolationLevel: 'Serializable' });
  console.log(created ? 'Admin criado. A troca de senha é obrigatória no primeiro acesso.' : 'Admin já cadastrado. Credenciais preservadas.');
} catch {
  console.error('A configuração do Admin não foi aplicada. Confira os dados e se o novo endereço já está em uso.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
