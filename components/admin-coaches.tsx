'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type Coach = { id: string; name: string | null; email: string; blockedAt: Date | null; archivedAt: Date | null; firstAccessPending: boolean; _count: { coachingLinks: number } };

export function AdminCoaches({ coaches }: { coaches: Coach[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [editing, setEditing] = useState<Coach | null>(null);

  async function send(body: Record<string, string | boolean>) {
    setBusy(true);
    setFeedback('');
    setError('');
    setLink('');
    try {
      const response = await fetch('/api/admin/coaches', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Não foi possível salvar.');
      if (typeof result.url === 'string') setLink(result.url);
      else {
        setFeedback('Alteração salva.');
        setEditing(null);
        router.refresh();
      }
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível concluir a operação.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const saved = await send({
      action: editing ? 'edit' : 'create',
      ...(editing ? { id: editing.id } : {}),
      name: String(values.get('name') ?? ''),
      email: String(values.get('email') ?? ''),
    });
    if (saved) form.reset();
  }

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {feedback && <p role="status">{feedback}</p>}
      {link && (
        <label className="block space-y-2">
          <span>Link de primeiro acesso do coach. Compartilhe em particular. Expira em 30 minutos.</span>
          <Input readOnly value={link} onFocus={event => event.currentTarget.select()} />
        </label>
      )}
      <form key={editing?.id || 'create'} onSubmit={submit} className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2">
        <label>Nome<Input name="name" defaultValue={editing?.name ?? ''} required minLength={2} maxLength={120} /></label>
        <label>E-mail<Input name="email" type="email" defaultValue={editing?.email ?? ''} required maxLength={320} /></label>
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" disabled={busy}>{editing ? 'Salvar coach' : 'Cadastrar coach'}</Button>
          {editing && <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancelar</Button>}
        </div>
      </form>
      <ul className="space-y-3">
        {coaches.map(coach => (
          <li key={coach.id} className="space-y-3 rounded-xl border p-4">
            <div className="break-words">
              <p className="font-medium">{coach.name || coach.email}</p>
              <p className="text-sm text-muted-foreground">{coach.email} · {coach.archivedAt ? 'Arquivado' : coach.blockedAt ? 'Bloqueado' : coach.firstAccessPending ? 'Aguardando primeiro acesso' : 'Ativo'} · {coach._count.coachingLinks} vínculos ativos</p>
            </div>
            {!coach.archivedAt && <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy} onClick={() => setEditing(coach)}>Editar</Button>
              {!coach.blockedAt && coach.firstAccessPending && <Button variant="outline" disabled={busy} onClick={() => send({ action: 'setup', id: coach.id })}>Link de primeiro acesso</Button>}
              <Button variant="outline" disabled={busy} onClick={() => send({ action: coach.blockedAt ? 'unblock' : 'block', id: coach.id })}>{coach.blockedAt ? 'Desbloquear' : 'Bloquear'}</Button>
              <Button variant="destructive" disabled={busy} onClick={() => {
                if (window.confirm(`Arquivar este coach e encerrar ${coach._count.coachingLinks} vínculos ativos e todos os convites pendentes? Os alunos mantêm seus planos e histórico.`))
                  void send({ action: 'archive', id: coach.id, confirmed: true });
              }}>Arquivar</Button>
            </div>}
          </li>
        ))}
      </ul>
    </div>
  );
}
