import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { prisma } from './db';
import { authenticateCredentials, newPasswordError } from './auth-credentials';
import { ADMIN_MIN_PASSWORD_LENGTH } from './admin-password-policy.mjs';

export class AccountLoginError extends Error {
  constructor(public code: 'limite_tentativas' | 'conta_bloqueada' | 'troca_obrigatoria' | 'nova_senha_invalida') {
    super(code);
  }
}

export async function accountLogin(
  credentials: Parameters<typeof authenticateCredentials>[0] & { newPassword?: unknown },
  changeInitialPassword = false,
) {
  let attemptKey: string | undefined;
  const user = await authenticateCredentials(credentials, async (lookup) => {
    const accounts = await prisma.user.findMany({
      where: lookup.kind === 'email'
        ? { email: { equals: lookup.value, mode: 'insensitive' } }
        : { username: { equals: lookup.value, mode: 'insensitive' } },
      take: 2,
      select: {
        id: true, email: true, name: true, password: true, role: true,
        authVersion: true, blockedAt: true, archivedAt: true, mustChangePassword: true,
      },
    });
    attemptKey = accounts.length === 1
      ? 'conta:' + accounts[0].id
      : 'desconhecido:' + createHash('sha256').update(lookup.value).digest('hex').slice(0, 2);
    const [attempt] = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO "LoginAttempt" ("key", "count", "expiresAt")
      VALUES (${attemptKey}, 1, CURRENT_TIMESTAMP + INTERVAL '15 minutes')
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "LoginAttempt"."expiresAt" <= CURRENT_TIMESTAMP THEN 1
                       ELSE LEAST("LoginAttempt"."count" + 1, 9) END,
        "expiresAt" = CASE WHEN "LoginAttempt"."expiresAt" <= CURRENT_TIMESTAMP
                           THEN EXCLUDED."expiresAt" ELSE "LoginAttempt"."expiresAt" END
      RETURNING "count"
    `;
    if (attempt.count > 8) throw new AccountLoginError('limite_tentativas');
    return accounts;
  });
  if (!user) return null;
  if (user.blockedAt || user.archivedAt) throw new AccountLoginError('conta_bloqueada');
  if (user.mustChangePassword) {
    if (!changeInitialPassword || !credentials.newPassword) throw new AccountLoginError('troca_obrigatoria');
    const next = credentials.newPassword;
    if (typeof next !== 'string' || newPasswordError(next, ADMIN_MIN_PASSWORD_LENGTH) || await bcrypt.compare(next, user.password!))
      throw new AccountLoginError('nova_senha_invalida');
    const password = await bcrypt.hash(next, 12);
    const updated = await prisma.user.updateMany({
      where: { id: user.id, authVersion: user.authVersion, mustChangePassword: true, blockedAt: null, archivedAt: null },
      data: { password, mustChangePassword: false, authVersion: { increment: 1 } },
    });
    if (updated.count !== 1) throw new AccountLoginError('troca_obrigatoria');
    user.authVersion++;
  }
  if (attemptKey) await prisma.loginAttempt.deleteMany({ where: { key: attemptKey } });
  return user;
}
