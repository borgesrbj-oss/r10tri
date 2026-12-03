'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { defaultCalculusPermissions, measurementNames, type CalculusPermissions } from '@/lib/calculus-input';
import { workoutProtocols } from '@/lib/calculus-tables';
import { formatCalculusTime, runTests, type RunTest } from '@/lib/calculus-math';

const subscribeToHydration = () => () => {};
const clientReady = () => true;
const serverReady = () => false;
function useClientReady() {
  return useSyncExternalStore(subscribeToHydration, clientReady, serverReady);
}

const panel = 'space-y-4 rounded-xl border bg-card p-4 sm:p-6';
const grid = 'grid gap-3 sm:grid-cols-2';
const select = 'mt-1 min-h-10 w-full rounded-md border bg-background px-3 text-sm';
const goalNames = ['Saúde', 'Condicionamento', 'Emagrecimento', 'Hipertrofia', '5 km', '10 km', '21 km', '42 km', 'Performance'];
const days = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];
const phaseNames = ['Base', 'Desenvolvimento', 'Específica', 'Choque', 'Manutenção', 'Regenerativa', 'Polimento'];
const shortDate = (date: string) => date.slice(0, 10).split('-').reverse().join('/');
const now = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const numeric = (data: FormData, key: string) => String(data.get(key) ?? '').trim() ? Number(data.get(key)) : undefined;

function duration(raw: FormDataEntryValue | null) {
  const value = String(raw ?? '').trim();
  if (!value) return undefined;
  if (!/^\d+(?::[0-5]\d){1,2}$/.test(value)) throw new Error('Informe o tempo em mm:ss ou hh:mm:ss.');
  return value.split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0);
}

async function mutate<T>(athleteId: string, action: string, input: unknown): Promise<T> {
  const response = await fetch('/api/calculus', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ athleteId, action, input }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Não foi possível concluir a operação.');
  return result as T;
}

function Field({ name, children }: { name: string; children: ReactNode }) {
  return <label className="block space-y-1 text-sm font-medium"><span>{name}</span>{children}</label>;
}

function TimeInput({ name, required }: { name: string; required?: boolean }) {
  return <Input name={name} placeholder="mm:ss ou hh:mm:ss" required={required} />;
}

const permissionLabels: Record<keyof CalculusPermissions, string> = {
  enabled: 'Liberar acesso ao Calculus', tests: 'Permitir realização de testes', zones: 'Permitir consulta de zonas',
  evaluations: 'Permitir consulta de avaliações', simulations: 'Permitir simulações de desempenho',
  suggestions: 'Permitir sugestões de treino', plans: 'Permitir geração de planos para prévia',
  approveZones: 'Exigir aprovação do coach para atualizar zonas oficiais',
  approvePublication: 'Reservar ao coach a criação de rascunhos para publicação',
};

export function CalculusPermissionsPanel({ athleteId, permissions }: { athleteId: string; permissions?: CalculusPermissions }) {
  const ready = useClientReady();
  const [draft, setDraft] = useState(permissions ?? defaultCalculusPermissions);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  async function save(value: CalculusPermissions) {
    setBusy(true); setMessage(''); setFailed(false);
    try {
      setDraft(await mutate<CalculusPermissions>(athleteId, 'permissions', value));
      setMessage('Permissões salvas.');
    } catch (error) {
      setFailed(true); setMessage((error as Error).message);
    } finally { setBusy(false); }
  }
  return <section className={panel}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">Permissões do Calculus</h2>
      <Button variant={draft.enabled ? 'outline' : 'default'} disabled={!ready || busy} onClick={() => save({ ...draft, enabled: !draft.enabled })}>
        {draft.enabled ? 'Bloquear acesso' : 'Liberar acesso'}
      </Button>
    </div>
    <form method="post" className="space-y-3" onSubmit={event => { event.preventDefault(); void save(draft); }}>
      <div className={grid}>
        {(Object.keys(permissionLabels) as (keyof CalculusPermissions)[]).filter(key => key !== 'enabled').map(key => (
          <label key={key} className="flex min-h-9 items-center gap-2 text-sm">
            <input type="checkbox" checked={draft[key]} disabled={!ready || busy}
              onChange={event => setDraft({ ...draft, [key]: event.currentTarget.checked })} />
            {permissionLabels[key]}
          </label>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">Treinos publicados continuam disponíveis no calendário. A publicação no calendário é feita pelo coach.</p>
      <Button type="submit" variant="secondary" disabled={!ready || busy}>Salvar permissões</Button>
      {message && <p role={failed ? 'alert' : 'status'} className={failed ? 'text-destructive' : 'text-muted-foreground'}>{message}</p>}
    </form>
  </section>;
}

type Zone = { zone: string; paceFast: number; paceSlow: number; speedLow: number; speedHigh: number; fractionLow: number; fractionHigh: number; purpose: string; rpe: number[]; movement: string };
type Simulation = {
  paceSeconds: number; speedKph: number | null; vo2: number; classification: string;
  predictions: Estimate[];
  references: { name: string; factor: number; speedKph: number; paceSeconds: number; vo2Percent: string | null; maxHeartRatePercent: string | null }[];
};
type Estimate = { distanceKm: number; seconds: number; paceSeconds: number; speedKph: number };
type Results = {
  age?: number | null; vdot?: number; vo2?: number | null; criticalKph?: number; paceSeconds?: number | null; speedKph?: number;
  classification?: string | null; level?: { label: string }; sumSkinfolds?: number; zones?: Zone[];
  predictions?: Estimate[]; extrapolated?: boolean; implausible?: boolean;
  splits?: { km: number; seconds: number; speedKph: number; vo2: number }[];
  floor?: { referenceKph: number; floorKph: number; walkRun: boolean; zones: Zone[] };
};
type Evaluation = {
  id: string; authorId: string; kind: 'run' | 'critical' | 'initial'; testedOn: string; version: string; results: Results;
  inputs: { weight?: number; height?: number; measurements?: Record<string, number> };
};
type DashboardData = {
  athlete: { name: string | null } | null; coach: boolean; permissions: CalculusPermissions;
  profile: { sex?: string | null; birthDate?: string | null; currentWeight?: number | null; heightCm?: number | null;
    availableDays?: string[]; calculusOfficialZones?: { assessmentId: string; version: string; approvedAt: string; zones: Zone[] } | null } | null;
  history: Evaluation[]; testReferences: { id: string; testedOn: string }[]; races: { id: string; name: string; date: string; distance: string }[];
};
type Preview = {
  draftId?: string; submitted?: boolean; warnings?: string[]; level?: string; initialKm?: number;
  weeks?: { number: number; phase: string; distanceKm: number; strongCount: number }[];
  workouts?: { date: string; title: string; description?: string; duration: number }[];
};
const evaluationLabels = { run: 'Teste de corrida', critical: 'Velocidade crítica', initial: 'Avaliação inicial' };

function ZoneTable({ zones }: { zones: Zone[] }) {
  return <div className="overflow-x-auto">
    <table className="w-full text-left text-sm">
      <thead className="text-muted-foreground"><tr>
        {['Zona', '% ref.', 'Pace', 'km/h', 'PSE', 'Objetivo', 'Locomoção'].map(label => <th key={label} className="p-2">{label}</th>)}
      </tr></thead>
      <tbody>{zones.map(z => <tr key={z.zone} className="border-t">
        <th scope="row" className="p-2">{z.zone}</th>
        <td className="p-2">{Math.round(z.fractionLow * 100)}–{Math.round(z.fractionHigh * 100)}%</td>
        <td className="whitespace-nowrap p-2">{formatCalculusTime(z.paceFast)}–{formatCalculusTime(z.paceSlow)} /km</td>
        <td className="whitespace-nowrap p-2">{z.speedLow.toFixed(1)}–{z.speedHigh.toFixed(1)}</td>
        <td className="p-2">{z.rpe.join('–')}</td><td className="p-2">{z.purpose}</td><td className="p-2">{z.movement}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function Predictions({ values }: { values: Estimate[] }) {
  return <div className="overflow-x-auto">
    <table className="w-full text-left text-sm">
      <caption className="pb-2 text-left text-muted-foreground">Estimativas matemáticas de desempenho</caption>
      <thead><tr>{['Distância', 'Tempo', 'Pace', 'Velocidade'].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
      <tbody>{values.map(value => <tr key={value.distanceKm} className="border-t">
        <th scope="row" className="p-2">{value.distanceKm} km</th><td className="p-2">{formatCalculusTime(value.seconds)} min</td>
        <td className="p-2">{formatCalculusTime(value.paceSeconds)} /km</td><td className="p-2">{value.speedKph.toFixed(1)} km/h</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function AssessmentResult({ row }: { row: Evaluation }) {
  const r = row.results;
  return <div className="space-y-3 text-sm">
    <dl className="flex flex-wrap gap-x-5 gap-y-2">
      {r.age != null && <div><dt>Idade na avaliação</dt><dd className="text-xl">{r.age} anos</dd></div>}
      {row.inputs.weight != null && <div><dt>Peso</dt><dd className="text-xl">{row.inputs.weight.toFixed(1)} kg</dd></div>}
      {row.inputs.height != null && <div><dt>Altura</dt><dd className="text-xl">{row.inputs.height.toFixed(1)} cm</dd></div>}
      {r.vdot != null && <div><dt>VDOT estimado</dt><dd className="text-xl">{r.vdot.toFixed(1)}</dd></div>}
      {r.vo2 != null && <div><dt>VO₂ estimado</dt><dd className="text-xl">{r.vo2.toFixed(1)} ml/kg/min</dd></div>}
      {r.criticalKph != null && <div><dt>Velocidade crítica</dt><dd className="text-xl">{r.criticalKph.toFixed(2)} km/h</dd></div>}
      {r.paceSeconds != null && <div><dt>Pace</dt><dd className="text-xl">{formatCalculusTime(r.paceSeconds)} /km</dd></div>}
      {r.speedKph != null && <div><dt>Velocidade média</dt><dd className="text-xl">{r.speedKph.toFixed(2)} km/h</dd></div>}
      {r.sumSkinfolds != null && <div><dt>Soma de dobras</dt><dd className="text-xl">{r.sumSkinfolds.toFixed(1)} mm</dd></div>}
      {r.classification && <div><dt>Classificação da planilha</dt><dd className="text-xl">{r.classification}</dd></div>}
      {r.level && <div><dt>Nível</dt><dd className="text-xl">{r.level.label}</dd></div>}
    </dl>
    {(r.extrapolated || r.implausible) && <p role="alert" className="text-destructive">Resultado fora da faixa operacional. Revise antes de prescrever.</p>}
    {r.splits && <ul>{r.splits.map(s => <li key={s.km}>{s.km} km · {formatCalculusTime(s.seconds)} min · {s.speedKph.toFixed(2)} km/h · VO₂ extrapolado {s.vo2.toFixed(1)}</li>)}</ul>}
    {row.inputs.measurements && Object.keys(row.inputs.measurements).length > 0 && <dl className={grid}>
      {Object.entries(measurementNames).map(([key, name], i) => row.inputs.measurements?.[key] == null ? null :
        <div key={key}><dt>{name}</dt><dd>{row.inputs.measurements[key].toFixed(1)} {i >= 10 ? 'mm' : 'cm'}</dd></div>)}
    </dl>}
    {r.zones && <ZoneTable zones={r.zones} />}
    {r.floor && <details><summary>Piso operacional · {r.floor.floorKph} km/h</summary>
      <p className="my-2">{r.floor.walkRun ? 'A faixa teórica pede transição entre caminhada e corrida.' : 'As faixas operacionais abaixo distinguem caminhada e corrida.'} Referência deste cálculo: {r.floor.referenceKph.toFixed(2)} km/h.</p>
      <ZoneTable zones={r.floor.zones} />
    </details>}
    {r.predictions && <Predictions values={r.predictions} />}
  </div>;
}

export function CalculusDashboard({ athleteId, data }: { athleteId: string; data: DashboardData }) {
  const ready = useClientReady();
  const { coach, permissions, profile, history } = data;
  const allowed = (key: keyof CalculusPermissions) => coach || permissions[key];
  const router = useRouter();
  const [kind, setKind] = useState<Evaluation['kind']>('run');
  const [test, setTest] = useState<RunTest>('personalizado');
  const [current, setCurrent] = useState<Evaluation | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [estimates, setEstimates] = useState<Simulation | null>(null);
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState({ section: '', message: '', error: false });
  const runHistory = history.filter(row => row.kind === 'run');
  const planRefs: { id: string; testedOn: string; results?: Results }[] = runHistory.length ? runHistory : data.testReferences;
  const trends = [
    { label: 'VDOT estimado', value: (row: Evaluation) => row.results.vdot },
    { label: 'Velocidade crítica (km/h)', value: (row: Evaluation) => row.results.criticalKph },
    { label: 'Peso (kg)', value: (row: Evaluation) => row.inputs.weight },
    { label: 'Soma de dobras (mm)', value: (row: Evaluation) => row.results.sumSkinfolds },
  ].map(({ label, value }) => ({ label, points: history.flatMap(row => {
    const amount = value(row);
    return amount == null ? [] : [{ id: row.id, date: row.testedOn, amount }];
  }).slice(0, 12).reverse() })).filter(trend => trend.points.length > 1);
  const [raceDate, setRaceDate] = useState('');
  const [phase, setPhase] = useState('');
  const [single, setSingle] = useState(!allowed('plans'));
  const protocol = runTests[test];
  async function task(section: string, fn: () => Promise<void>) {
    setBusy(section); setStatus({ section, message: '', error: false });
    try { await fn(); }
    catch (error) { setStatus({ section, message: (error as Error).message, error: true }); }
    finally { setBusy(''); }
  }
  const message = (section: string) => status.section === section && status.message
    ? <p role={status.error ? 'alert' : 'status'} className={status.error ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>{status.message}</p> : null;
  function evaluate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void task('assessment', async () => {
      const base = { kind, sex: form.get('sex'), date: form.get('date') };
      const input = kind === 'critical' ? { ...base, seconds: [duration(form.get('short')), duration(form.get('middle')), duration(form.get('long'))] }
        : kind === 'initial' ? { ...base, weight: numeric(form, 'weight'), height: numeric(form, 'height'), km: numeric(form, 'distance'),
          seconds: duration(form.get('time')), measurements: Object.fromEntries(Object.keys(measurementNames).map(key => [key, numeric(form, key)])) }
        : { ...base, test, km: 'km' in protocol ? undefined : numeric(form, 'distance'), seconds: 'seconds' in protocol ? undefined : duration(form.get('time')) };
      const result = await mutate<Evaluation>(athleteId, 'assessment', input);
      setCurrent(result); setStatus({ section: 'assessment', message: 'Avaliação registrada.', error: false }); router.refresh();
    });
  }
  function plan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const save = button?.value === 'save';
    void task('plan', async () => {
      if (form.getAll('days').length < 2) throw new Error('Selecione pelo menos dois dias de corrida.');
      const distanceDate = String(form.get('distanceDate') ?? '');
      const distanceOverride = numeric(form, 'distanceOverride');
      if (Boolean(distanceDate) !== (distanceOverride !== undefined)) {
        throw new Error('Informe a data da sessão e a distância fixa juntas.');
      }
      const result = await mutate<Preview>(athleteId, 'plan', {
        assessmentId: form.get('assessment'), goal: form.get('goal'), startDate: form.get('start'),
        ...(raceDate ? { raceDate } : {}), weeks: numeric(form, 'weeks'), days: form.getAll('days'), strengthDays: form.getAll('strength'),
        floorKph: numeric(form, 'floor'), single, save,
        ...(single ? { protocol: form.get('protocol'), singleKm: numeric(form, 'singleKm') } : {}),
        ...(phase ? { phaseOverrides: { [String(form.get('phaseWeek'))]: phase } } : {}),
        ...(!single && distanceDate ? { distanceOverrides: { [distanceDate]: distanceOverride } } : {}),
      });
      setPreview(result);
      setStatus({ section: 'plan', message: result.submitted ? 'Proposta enviada para revisão do coach.' : save ? 'Rascunho salvo na ficha do atleta.' : 'Prévia calculada.', error: false });
    });
  }
  if (!allowed('enabled')) return <section className={panel}>
    <h2 className="text-lg font-semibold">Calculus bloqueado</h2>
    <p>Peça a liberação ao seu coach. Seus treinos publicados estão disponíveis na área de treinos.</p>
    <Button asChild><Link href="/plano">Abrir meus treinos</Link></Button>
  </section>;

  return <div className="space-y-5">
    {coach && <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-semibold">{data.athlete?.name || 'Atleta'}</h2>
      <Link className="text-primary underline" href={'/coach/atletas/' + athleteId}>Voltar à ficha e ao calendário</Link>
    </div>}
    {coach && <CalculusPermissionsPanel athleteId={athleteId} permissions={permissions} />}
    {allowed('tests') && <section className={panel}>
      <h2 className="text-lg font-semibold">Avaliações e testes</h2>
      <form method="post" className="space-y-3" onSubmit={evaluate}>
        <div className={grid}>
          <Field name="Tipo"><select className={select} value={kind} onChange={event => { setKind(event.target.value as Evaluation['kind']); setCurrent(null); }}>
            {Object.entries(evaluationLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select></Field>
          <Field name="Data da avaliação"><Input type="date" name="date" defaultValue={now()} max={now()} required /></Field>
          <Field name="Referência da tabela"><select className={select} name="sex" defaultValue={profile?.sex ?? ''} required>
            <option value="" disabled>Selecione</option><option value="masculino">Masculina</option><option value="feminino">Feminina</option>
          </select></Field>
          {kind === 'run' && <>
            <Field name="Protocolo"><select className={select} value={test} onChange={event => setTest(event.target.value as RunTest)}>
              {Object.entries(runTests).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}
            </select></Field>
            {'km' in protocol ? <p className="self-end text-sm text-muted-foreground">Distância fixa: {protocol.km} km</p>
              : <Field name="Distância percorrida (km)"><Input name="distance" type="number" min=".01" max="100" step=".001" required /></Field>}
            {'seconds' in protocol ? <p className="self-end text-sm text-muted-foreground">Tempo fixo: {formatCalculusTime(protocol.seconds)} min</p>
              : <Field name="Tempo registrado"><TimeInput name="time" required /></Field>}
          </>}
          {kind === 'critical' && <>
            <p className="text-sm text-muted-foreground sm:col-span-2">Registre os três testes feitos em dias distintos. A velocidade crítica reproduz a fórmula da planilha com 400 m e 1.600 m.</p>
            <Field name="Tempo nos 400 m"><TimeInput name="short" required /></Field>
            <Field name="Tempo nos 1.600 m"><TimeInput name="middle" required /></Field>
            <Field name="Tempo nos 3.000 m"><TimeInput name="long" required /></Field>
          </>}
          {kind === 'initial' && <>
            {profile?.birthDate && <p className="self-end text-sm text-muted-foreground">Nascimento no cadastro: {shortDate(profile.birthDate)}</p>}
            <Field name="Peso (kg)"><Input type="number" name="weight" step=".1" defaultValue={profile?.currentWeight ?? ''} /></Field>
            <Field name="Altura (cm)"><Input type="number" name="height" step=".1" defaultValue={profile?.heightCm ?? ''} /></Field>
            <Field name="Distância no teste (km)"><Input type="number" name="distance" step=".001" /></Field>
            <Field name="Tempo no teste"><TimeInput name="time" /></Field>
            {Object.entries(measurementNames).map(([key, name], i) => <Field key={key} name={name + (i >= 10 ? ' (mm)' : ' (cm)')}>
              <Input name={key} type="number" min=".1" step=".1" />
            </Field>)}
          </>}
        </div>
        {kind === 'run' && <p className="text-sm text-muted-foreground">{'seconds' in protocol ? 'Informe a distância total percorrida dentro do tempo fixo.' : 'Informe o tempo total do percurso medido.'}</p>}
        <Button type="submit" disabled={!ready || Boolean(busy)}>Calcular e registrar</Button>
        {message('assessment')}
      </form>
      {current && <AssessmentResult row={current} />}
    </section>}
    {allowed('zones') && <section className={panel}>
      <h2 className="text-lg font-semibold">Zonas oficiais de corrida</h2>
      {profile?.calculusOfficialZones ? <>
        <p className="text-sm text-muted-foreground">Calculus · {profile.calculusOfficialZones.version} · {shortDate(profile.calculusOfficialZones.approvedAt)}</p>
        <ZoneTable zones={profile.calculusOfficialZones.zones} />
      </> : <p className="text-sm text-muted-foreground">As zonas calculadas ficam na avaliação até a aprovação.</p>}
      {message('zones')}
    </section>}
    {allowed('simulations') && <section className={panel}>
      <h2 className="text-lg font-semibold">Simular desempenho</h2>
      <form method="post" className="space-y-3" onSubmit={event => {
        event.preventDefault(); const form = new FormData(event.currentTarget);
        void task('simulate', async () => setEstimates(await mutate<Simulation>(athleteId, 'simulate', {
          km: numeric(form, 'distance'), seconds: duration(form.get('time')), sex: form.get('sex'),
        })));
      }}>
        <div className={grid}>
          <Field name="Distância de referência (km)"><Input name="distance" type="number" step=".001" min=".01" required /></Field>
          <Field name="Tempo de referência"><TimeInput name="time" required /></Field>
          <Field name="Referência da tabela"><select name="sex" className={select} defaultValue={profile?.sex ?? ''} required>
            <option value="">Selecione</option><option value="masculino">Masculina</option><option value="feminino">Feminina</option>
          </select></Field>
        </div>
        <Button type="submit" variant="secondary" disabled={!ready || Boolean(busy)}>Simular</Button>
        {message('simulate')}
      </form>
      {estimates && <div className="space-y-3">
        <p className="text-sm">{formatCalculusTime(estimates.paceSeconds)} /km · VO₂ extrapolado {estimates.vo2.toFixed(1)} · {estimates.classification}</p>
        <Predictions values={estimates.predictions} />
        <details><summary>Ritmos de referência da calculadora</summary>
          <ul className="mt-2 space-y-1 text-sm">{estimates.references.map(ref => <li key={ref.name}>
            {ref.name} · {formatCalculusTime(ref.paceSeconds)} /km · {ref.speedKph.toFixed(1)} km/h
            {ref.maxHeartRatePercent && ' · tabela de FC máx. ' + ref.maxHeartRatePercent}
          </li>)}</ul>
        </details>
      </div>}
    </section>}
    {(allowed('plans') || allowed('suggestions')) && <section className={panel}>
      <h2 className="text-lg font-semibold">Prescrição e periodização</h2>
      {coach && <p className="text-sm text-muted-foreground">Calculus usa o teste de corrida como referência. O motor estruturado do Gotri e a prescrição manual estão disponíveis na ficha do atleta.</p>}
      {planRefs.length ? <form method="post" className="space-y-4" onSubmit={plan}>
        <div className={grid}>
          <Field name="Teste de referência"><select className={select} name="assessment" required>
            {planRefs.map(row => <option value={row.id} key={row.id}>{shortDate(row.testedOn)}{row.results?.vdot != null ? ' · VDOT ' + row.results.vdot.toFixed(1) : ''}</option>)}
          </select></Field>
          <Field name="Objetivo"><select className={select} name="goal">{goalNames.map(value => <option key={value}>{value}</option>)}</select></Field>
          <Field name="Primeiro dia do plano"><Input name="start" type="date" defaultValue={now()} min={now()} required /></Field>
          <Field name="Semanas (4 a 24)"><Input name="weeks" type="number" min="4" max="24" defaultValue="12" required /></Field>
          {data.races.length > 0 && <Field name="Recuperar data de prova cadastrada"><select className={select} onChange={e => setRaceDate(e.target.value)}>
            <option value="">Selecione</option>{data.races.map(r => <option key={r.id} value={r.date.slice(0, 10)}>{r.name} · {shortDate(r.date)}</option>)}
          </select></Field>}
          <Field name="Data de prova (opcional)"><Input name="race" type="date" value={raceDate} onChange={e => setRaceDate(e.target.value)} /></Field>
          <Field name="Piso operacional de corrida (km/h)"><Input name="floor" type="number" min="3" max="15" step=".1" defaultValue="6" required /></Field>
          <Field name="Entrega"><select name="planType" className={select} value={single ? "single" : "plan"} onChange={event => setSingle(event.currentTarget.value === "single")}>
            {allowed('plans') && <option value="plan">Planejamento</option>}
            {allowed('suggestions') && <option value="single">Uma sessão</option>}
          </select></Field>
          {single && <>
            <Field name="Protocolo da sessão"><select name="protocol" className={select}>
              {Object.entries(workoutProtocols).filter(([code]) => code !== 'PROVA').map(([code, [type, variant, zone, , minutes]]) =>
                <option key={code} value={code}>{code} · {type} · {variant} · {zone}{minutes ? ' · ' + minutes + ' min' : ''}</option>)}
            </select></Field>
            <Field name="Distância total da sessão (km)"><Input name="singleKm" type="number" min="1" max="60" step=".1" defaultValue="5" required /></Field>
          </>}
        </div>
        <div className={grid}>
          {['days', 'strength'].map(group => <fieldset key={group}>
            <legend className="mb-2 text-sm font-medium">{group === 'days' ? 'Dias de corrida' : 'Dias com musculação'}</legend>
            <div className="flex flex-wrap gap-x-3 gap-y-1">{days.map(day => <label key={day} className="flex min-h-9 items-center gap-1 text-sm">
              <input type="checkbox" name={group} value={day} defaultChecked={group === 'days' && profile?.availableDays?.includes(day)} />{day}
            </label>)}</div>
          </fieldset>)}
        </div>
        {coach && !single && <details>
          <summary>Ajustar a fase de uma semana ou a distância de uma sessão</summary>
          <div className={grid}>
            <Field name="Semana"><Input name="phaseWeek" type="number" min="1" max="24" defaultValue="1" /></Field>
            <Field name="Fase"><select className={select} value={phase} onChange={event => setPhase(event.target.value)}>
              <option value="">Automática</option>{phaseNames.map(value => <option key={value}>{value}</option>)}
            </select></Field>
            <Field name="Data da sessão a ajustar"><Input name="distanceDate" type="date" /></Field>
            <Field name="Distância fixa da sessão (km)"><Input name="distanceOverride" type="number" min="1" max="60" step=".1" /></Field>
          </div>
        </details>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="intent" value="preview" variant="secondary" disabled={!ready || Boolean(busy)}>Calcular prévia</Button>
          {(coach || !permissions.approvePublication) && <Button type="submit" name="intent" value="save" disabled={!ready || Boolean(busy)}>{coach ? 'Salvar rascunho no coach' : 'Enviar ao coach'}</Button>}
        </div>
        {message('plan')}
      </form> : <p className="text-sm text-muted-foreground">Registre um teste de corrida para usar como referência.</p>}
      {preview?.draftId && <Button asChild><Link href={'/coach/atletas/' + athleteId + '?rascunho=' + preview.draftId}>Revisar rascunho</Link></Button>}
      {preview?.warnings?.map(warning => <p key={warning} role="alert" className="text-sm text-destructive">{warning}</p>)}
      {preview?.weeks && preview.weeks.length > 0 && <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="pb-2 text-left">Volume-alvo da planilha · {preview.level} · início com {preview.initialKm} km</caption>
          <thead><tr>{['Semana', 'Fase', 'Km-alvo', 'Máximo de sessões-chave'].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
          <tbody>{preview.weeks.map(week => <tr key={week.number} className="border-t"><td className="p-2">{week.number}</td>
            <td className="p-2">{week.phase}</td><td className="p-2">{week.distanceKm}</td><td className="p-2">{week.strongCount}</td></tr>)}</tbody>
        </table>
      </div>}
      {preview?.workouts?.map((workout, i) => <details key={workout.date + ':' + i} className="rounded-lg border p-2 text-sm">
        <summary>{shortDate(workout.date)} · {workout.title} · {workout.duration} min</summary>
        {workout.description && <p className="mt-2 whitespace-pre-line">{workout.description}</p>}
      </details>)}
    </section>}
    {allowed('evaluations') && <section className={panel}>
      <h2 className="text-lg font-semibold">Histórico e evolução</h2>
      {trends.map(trend => <div className="space-y-2" key={trend.label}>
        <h3 className="text-sm font-medium">{trend.label}</h3>
        {trend.points.map(point => <div className="grid grid-cols-[6rem_1fr_3rem] items-center gap-2 text-xs" key={point.id}>
          <span>{shortDate(point.date)}</span>
          <progress aria-label={trend.label + ' · ' + shortDate(point.date)} className="h-3 w-full accent-primary"
            max={Math.max(1, ...trend.points.map(item => item.amount))} value={point.amount} />
          <span>{point.amount.toFixed(1)}</span>
        </div>)}
      </div>)}
      {!history.length && <p className="text-sm text-muted-foreground">Nenhuma avaliação registrada.</p>}
      {history.map(row => <details key={row.id} className="space-y-2 rounded-lg border p-3">
        <summary>{shortDate(row.testedOn)} · {evaluationLabels[row.kind]}</summary>
        <p className="my-2 text-xs text-muted-foreground">{row.authorId === athleteId ? 'Registrado pelo atleta' : 'Registrado pelo coach'} · {row.version}</p>
        <AssessmentResult row={row} />
        {coach && row.results.zones && !row.results.implausible && !row.results.extrapolated && <Button variant="secondary" disabled={!ready || Boolean(busy)}
          onClick={() => void task('zones', async () => {
            await mutate(athleteId, 'approve-zones', row.id);
            setStatus({ section: 'zones', message: 'Zonas aprovadas no perfil do atleta.', error: false }); router.refresh();
          })}>Aprovar estas zonas</Button>}
      </details>)}
    </section>}
  </div>;
}
