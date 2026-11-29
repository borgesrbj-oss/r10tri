export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { LoginAreaMismatchError } from '@/lib/auth-credentials';
import { accountLogin, AccountLoginError } from '@/lib/account-login';

export async function POST(req: NextRequest) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: 'Envie um corpo JSON válido.' },
      { status: 400 },
    );
  }
  try {
    if (
      !body ||
      typeof (body.email || body.username) !== 'string' ||
      typeof body.password !== 'string'
    ) {
      return NextResponse.json(
        { error: 'Informe seu e-mail ou usuário e sua senha.' },
        { status: 400 },
      );
    }
    const user = await accountLogin(body);
    if (!user) {
      return NextResponse.json(
        {
          error:
            'E-mail, usuário ou senha incorretos. Confira os dados ou use “Esqueci minha senha”.',
        },
        { status: 401 },
      );
    }
    return NextResponse.json({ id: user.id, email: user.email });
  } catch (error) {
    if (error instanceof AccountLoginError)
      return NextResponse.json({
        error: error.code === 'limite_tentativas' ? 'Muitas tentativas. Aguarde alguns minutos.' : 'Acesse o site para verificar o estado da conta.',
        code: error.code,
      }, { status: error.code === 'limite_tentativas' ? 429 : 403 });
    if (error instanceof LoginAreaMismatchError)
      return NextResponse.json(
        { error: error.message, code: 'area_incorreta' },
        { status: 403 },
      );
    return NextResponse.json(
      {
        error:
          'O serviço de acesso está indisponível. Tente novamente em instantes.',
      },
      { status: 503 },
    );
  }
}
