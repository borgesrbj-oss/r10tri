'use client';
import { useState } from 'react';
import { getSession, signIn } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Waves, Bike, Timer, Mail, Lock, Eye, EyeOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardHeader,
  CardDescription,
} from '@/components/ui/card';
import { BrandLogo } from '@/components/brand-logo';
import { ThemePreference } from '@/components/theme-preference';
import { ADMIN_MIN_PASSWORD_LENGTH } from '@/lib/admin-password-policy.mjs';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<'atleta' | 'coach' | 'admin'>('atleta');
  const [changePassword, setChangePassword] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const router = useRouter();
  const isCoach = mode === 'coach';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget as HTMLFormElement);
    const identifier = String(form.get('identifier') ?? email).trim();
    const secret = String(form.get('password') ?? password);
    setLoading(true);
    setError('');
    try {
      const res = await signIn('credentials', {
        email: identifier,
        password: secret,
        expectedRole: mode,
        ...(changePassword ? { newPassword: String(form.get('newPassword') ?? '') } : {}),
        redirect: false,
      });
      if (res?.code === 'troca_obrigatoria') {
        setChangePassword(true);
        setError('Defina uma nova senha antes de concluir o primeiro acesso.');
      } else if (res?.code === 'nova_senha_invalida') {
        setError(`Use uma senha diferente da inicial, com pelo menos ${ADMIN_MIN_PASSWORD_LENGTH} caracteres e até 72 bytes.`);
      } else if (res?.code === 'conta_bloqueada') {
        setError('Conta bloqueada. Procure a administração do Gotri.');
      } else if (res?.code === 'limite_tentativas') {
        setError('Muitas tentativas de login. Aguarde até 15 minutos para tentar novamente.');
      } else if (res?.code === 'area_incorreta') {
        setError(
          'Esta conta não pertence à área selecionada. Escolha a opção correspondente ao seu cadastro.',
        );
      } else if (res?.error === 'CredentialsSignin') {
        setError(
          'E-mail, usuário ou senha incorretos. Confira os dados ou use “Esqueci minha senha”. Se é seu primeiro acesso, abra o convite do coach.',
        );
      } else if (!res?.ok || res.error) {
        setError(
          'O serviço de acesso está indisponível. Tente novamente em instantes.',
        );
      } else if (!(await getSession())?.user?.id) {
        setError(
          'Não foi possível manter sua sessão. Permita cookies deste site e tente entrar novamente.',
        );
      } else {
        router.replace('/entrada');
        router.refresh();
      }
    } catch {
      setError(
        'Não foi possível conectar ao aplicativo. Confira sua conexão e tente novamente.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid items-center gap-6 sm:gap-10 bg-background px-5 py-6 sm:py-12 lg:grid-cols-2 lg:px-[8vw]">
      <section className="mx-auto w-full max-w-lg">
        <div className="flex justify-between items-center">
          <BrandLogo variant="stacked" />
          <ThemePreference />
        </div>
        <p className="eyebrow mt-6 sm:mt-12 mb-3 sm:mb-5">
          CORRIDA · CICLISMO · NATAÇÃO
        </p>
        <h1 className="font-display text-3xl sm:text-6xl font-semibold leading-[1.08] tracking-tight">
          Seu esforço.
          <br />
          <span className="text-primary">Uma direção clara.</span>
        </h1>
        <p className="hidden sm:block mt-6 max-w-sm text-base leading-relaxed text-muted-foreground">
          Planejamento que parte da sua rotina. Treinos com propósito,
          recuperação em vista e espaço para evoluir.
        </p>
        <div
          className="mt-9 hidden sm:flex gap-5 text-primary"
          aria-hidden="true"
        >
          <Waves className="h-7 w-7" />
          <Bike className="h-7 w-7" />
          <Timer className="h-7 w-7" />
        </div>
        <p className="hidden sm:block mt-6 text-xs text-muted-foreground">
          Gotri · treinamento de endurance
        </p>
      </section>
      <Card className="w-full max-w-md mx-auto overflow-hidden shadow-sm">
        <CardHeader className="text-center">
          <h2 className="font-display text-2xl font-semibold">
            Entre no seu espaço
          </h2>
          <CardDescription className="pt-1">
            Seu próximo treino começa com contexto.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-3 gap-1 p-1 mb-4 rounded-lg bg-muted">
            {(['atleta', 'coach', 'admin'] as const).map((role) => (
            <button
              key={role}
              type="button"
              disabled={loading}
              aria-pressed={mode === role}
              onClick={() => {
                setMode(role);
                setError('');
                setChangePassword(false);
              }}
              className={`text-sm font-medium py-2 rounded-md transition-colors ${mode === role ? 'bg-background shadow text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
            >
              {role === 'admin' ? 'Admin' : role === 'coach' ? 'Coach' : 'Atleta'}
            </button>
            ))}
          </div>
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <p
                role="alert"
                className="text-sm text-destructive text-center bg-destructive/10 p-2 rounded"
              >
                {error}
              </p>
            )}
            <div className="space-y-2">
              <Label htmlFor="email">
                {isCoach ? 'E-mail ou usuário do coach' : 'E-mail ou usuário'}
              </Label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="email"
                  name="identifier"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder={
                    isCoach
                      ? 'Seu usuário ou e-mail cadastrado'
                      : 'seu@email.com'
                  }
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="pl-10 text-base md:text-sm"
                  required
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Selecione a área correspondente ao seu cadastro. Use seu e-mail
                ou usuário. Não existe usuário ou senha padrão.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Senha</Label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-10 pr-12 text-base md:text-sm"
                  required
                />
                <button
                  type="button"
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-0 top-0 h-full min-w-11 flex items-center justify-center rounded-md text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
            {changePassword && (
              <div className="space-y-2">
                <Label htmlFor="new-password">Nova senha</Label>
                <Input id="new-password" name="newPassword" type="password" autoComplete="new-password" minLength={ADMIN_MIN_PASSWORD_LENGTH} className="text-base" required />
              </div>
            )}
            <Button type="submit" className="w-full" loading={loading}>
              Entrar
            </Button>
            <p className="text-center text-sm">
              <Link
                href="/esqueci-senha"
                className="text-primary font-medium hover:underline"
              >
                Esqueci minha senha
              </Link>
            </p>
          </form>
          {mode === 'atleta' && (
            <p className="text-center text-sm text-muted-foreground mt-4">
              Primeiro acesso (atleta convidado)?{' '}
              <Link
                href="/definir-senha"
                className="text-primary font-medium hover:underline"
              >
                Definir senha
              </Link>
            </p>
          )}
          {isCoach && (
            <p className="text-center text-xs text-muted-foreground mt-4">
              Acesso exclusivo de contas cadastradas como coach.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
