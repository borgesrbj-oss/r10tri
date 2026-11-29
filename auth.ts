import NextAuth, { CredentialsSignin } from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';
import { PrismaAdapter } from '@auth/prisma-adapter';
import { prisma } from '@/lib/db';
import { trustedRole } from '@/lib/auth-policy';
import {
  sessionVersionMatches,
  LoginAreaMismatchError,
} from '@/lib/auth-credentials';
import { accountLogin, AccountLoginError } from '@/lib/account-login';

class AreaSignInError extends CredentialsSignin {
  code = 'area_incorreta';
}

export const { handlers, auth: authWithAdmin, signIn, signOut } = NextAuth({
  trustHost: true,
  adapter: PrismaAdapter(prisma),
  session: { strategy: 'jwt' },
  pages: {
    signIn: '/login',
  },
  providers: [
    CredentialsProvider({
      name: 'credentials',
      credentials: {
        email: { label: 'E-mail ou usuário', type: 'text' },
        password: { label: 'Senha', type: 'password' },
        expectedRole: { label: 'Área selecionada', type: 'text' },
        newPassword: { label: 'Nova senha', type: 'password' },
      },
      async authorize(credentials) {
        let user;
        try {
          user = await accountLogin(credentials ?? {}, true);
        } catch (error) {
          if (error instanceof LoginAreaMismatchError)
            throw new AreaSignInError();
          if (error instanceof AccountLoginError) {
            const failure = new CredentialsSignin();
            failure.code = error.code;
            throw failure;
          }
          throw error;
        }
        if (!user) return null;
        const role = trustedRole(user.role);
        return {
          id: user.id,
          name: user.name,
          email: user.email,
          role,
          authVersion: user.authVersion,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = trustedRole(user.role);
        token.authVersion = user.authVersion ?? 0;
      } else if (typeof token.id === 'string') {
        // Revoga também permissões presentes em sessões emitidas antes de uma alteração.
        const currentUser = await prisma.user.findUnique({
          where: { id: token.id },
          select: { role: true, authVersion: true, blockedAt: true, archivedAt: true, mustChangePassword: true },
        });
        if (
          !currentUser || currentUser.blockedAt || currentUser.archivedAt || currentUser.mustChangePassword ||
          !sessionVersionMatches(token.authVersion, currentUser.authVersion)
        )
          return null;
        token.role = trustedRole(currentUser.role);
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user && token.id) {
        session.user.id = token.id as string;
        session.user.role = trustedRole(token.role as string);
      }
      return session;
    },
  },
});

export async function auth() {
  const session = await authWithAdmin();
  return session?.user?.role === 'admin' ? null : session;
}
