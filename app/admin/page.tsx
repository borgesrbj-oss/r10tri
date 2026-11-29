import { redirect } from 'next/navigation';
import { authWithAdmin, signOut } from '@/auth';
import { listAdminCoaches } from '@/lib/admin-service';
import { AdminCoaches } from '@/components/admin-coaches';
import { BrandLogo } from '@/components/brand-logo';

export default async function AdminPage() {
  const session = await authWithAdmin();
  if (!session?.user?.id) redirect('/login');
  if (session.user.role !== 'admin') redirect('/entrada');
  const coaches = await listAdminCoaches();
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <BrandLogo />
        <form action={async () => { 'use server'; await signOut({ redirectTo: '/login' }); }}>
          <button type="submit" className="rounded-lg border px-3 py-2">Sair</button>
        </form>
      </header>
      <h1 className="text-3xl font-semibold">Administração de coaches</h1>
      <AdminCoaches coaches={coaches} />
    </main>
  );
}
