import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import expected from './fixtures/calculus-excel.json';
import expectedIntervals from './fixtures/calculus-excel-intervals.json';
import { Decoder, Stream } from '@garmin/fitsdk';
import { buildFit } from '../lib/export-builders';
import { criticalAssessment, extrapolatedCooper, raceCalculator, raceEstimates, runAssessment, runningFloor, type ReferenceSex, type RunTest } from '../lib/calculus-math';
import { calculusCalendar, calculusDays, generateCalculusPlan, generateCalculusSession } from '../lib/calculus-plan';
import { workoutProtocols } from '../lib/calculus-tables';
import { readWorkoutStructure } from '../lib/training-structure';

function near(actual: number, value: number, epsilon = 1e-8) {
  assert.ok(Math.abs(actual - value) <= epsilon, 'Obtido: ' + actual + ' · esperado: ' + value);
}
const tests: RunTest[] = ['personalizado', 'cincoMin', 'cincoKm', 'cooper'];

for (const [i, row] of expected.runs.entries()) {
  test('Cálculo de corrida no Excel recalculado · ' + tests[i], () => {
    const [sex, , km, minutes, seconds] = row.inputs as [string, string, number, number, number];
    const result = runAssessment(tests[i], sex.toLowerCase() as ReferenceSex, km, minutes * 60 + seconds);
    near(result.vdot, row.vdot);
    assert.equal(result.classification, row.class);
    near(result.paceSeconds, row.paceSeconds);
    near(result.speedKph, row.speedKph);
    near(result.referenceKph, row.referenceKph);
    near(result.zones[0].speedLow, row.z1low);
    near(result.zones[4].speedHigh, row.z5high);
    near(result.predictions[5].seconds, row.marathonSeconds);
  });
}

test('Avaliação inicial e velocidade crítica reproduzem as células ativas do Excel', () => {
  near(extrapolatedCooper(2.5, 720), expected.initial.cooper);
  near(720 / 2.5, expected.initial.paceSeconds);
  const result = criticalAssessment([80, 360, 750], 'masculino');
  near(result.criticalKph, expected.critical.kph);
  result.splits.forEach((split, i) => near(split.vo2, expected.critical.vo2[i]));
  assert.equal(criticalAssessment([80, 360, 850], 'masculino').criticalKph, result.criticalKph);
});

test('Todos os protocolos respeitam a restrição de tempo ou distância da planilha', () => {
  for (const test of ['cincoMin', 'cooper', 'trintaMin'] as const) {
    assert.ok(runAssessment(test, 'feminino', 3).seconds > 0);
  }
  for (const test of ['umKm', 'milha', 'tresKm', 'cincoKm'] as const) {
    assert.ok(runAssessment(test, 'masculino', undefined, test === 'umKm' ? 300 : 960).km > 0);
  }
  assert.equal(runAssessment('milha', 'masculino', 3, 420).km, 1.6);
});

test('O motor rejeita campos vazios, zero, tempos invertidos e referências não finitas', () => {
  assert.throws(() => runAssessment('personalizado', 'masculino', 2, 0));
  assert.throws(() => runAssessment('personalizado', 'masculino', undefined, 720));
  assert.throws(() => criticalAssessment([90, 90, 300], 'feminino'));
  assert.throws(() => extrapolatedCooper(Infinity, 720));
  assert.throws(() => runningFloor(3.5));
  assert.throws(() => raceEstimates(0, 300));
});

test('O piso preserva a velocidade de referência e diferencia locomoção de intensidade', () => {
  const floor = runningFloor(20);
  near(floor.referenceKph, (20 - 3.5) / 3.333);
  assert.equal(floor.walkRun, true);
  assert.deepEqual(floor.walkRunExample, { runSeconds: 60, walkSeconds: 120 });
  near(floor.zones[0].speedLow, floor.referenceKph * .6);
  assert.equal(floor.zones[0].operationalRunLow, 6);
  assert.equal(floor.zones[0].movement, 'Caminhada');
});

for (const reference of expected.plans) {
  test('Calendário V11 contra Excel · ' + reference.id, () => {
    const inputs = {
      sex: reference.sex as ReferenceSex, goal: reference.goal, vdot: reference.vdot, weeks: reference.weeks, floorKph: 6,
      days: reference.days.map(day => calculusDays[day - 1]), startDate: '2027-01-04',
    };
    const plan = generateCalculusPlan(inputs);
    assert.deepEqual(generateCalculusPlan(inputs), plan);
    assert.equal(plan.initialKm, reference.initialKm);
    near(plan.growth, reference.growth);
    assert.deepEqual(plan.weeks.map(w => [w.phase, w.distanceKm, w.strongCount, w.q1, w.q2, w.long, w.easy]), reference.calendar);
    const sessions = plan.workouts.map(w => [w.weekNumber, (new Date(w.date).getUTCDay() + 6) % 7, w.structure.method?.protocol,
      w.structure.steps.reduce((sum, step) => sum + (step.distanceMeters ?? 0), 0) / 1000]);
    assert.deepEqual(sessions, reference.sessions);
    for (const workout of plan.workouts) {
      assert.ok(readWorkoutStructure(workout.structure), workout.date + ' · ' + workout.title);
      if (workout.structure.steps.some(s => s.zone === 'Z4' || s.zone === 'Z5')) {
        assert.ok(workout.structure.steps.some(s => s.kind === 'aquecimento'));
        assert.ok(workout.structure.steps.some(s => s.kind === 'desaquecimento'));
      }
    }
  });
}

test('Data real da prova prevalece sobre semanas informadas e aparece na data certa', () => {
  const days = ['seg', 'qua', 'sex', 'dom'] as const;
  const input = { vdot: 48, sex: 'masculino', goal: '21 km', startDate: '2027-01-04',
    raceDate: '2027-03-29', weeks: 16, days, floorKph: 6 } as const;
  const result = generateCalculusPlan(input);
  assert.equal(result.weeks.length, 12);
  assert.equal(result.workouts.find(w => w.structure.method?.protocol === 'PROVA')?.date, '2027-03-29');
  assert.equal(result.weeks.at(-1)?.phase, 'Polimento');
  assert.equal(calculusCalendar({ ...input, raceDate: '2027-01-11' }).warnings.length, 2);
});


test('Calculadora de desempenho mantém os cinco multiplicadores independentes da tabela VDOT', () => {
  const result = raceCalculator(2.5, 720, 'masculino');
  near(result.vo2, 44.6031746031746);
  assert.equal(result.speedKph, 12.5);
  assert.deepEqual(result.references.map(r => r.factor), [.8, .9, 1, 1.15, 1.2]);
  near(result.predictions[5].seconds, 14152.32);
  near(result.references[3].speedKph, 14.375);
});

test('Os 44 protocolos de sessão geram distância e estrutura exportáveis no formato do Gotri', () => {
  const config = { vdot: 48, sex: 'masculino', goal: 'Condicionamento', startDate: '2027-01-04',
    weeks: 8, days: ['seg', 'qua', 'sab'], floorKph: 6 } as const;
  const codes = Object.keys(workoutProtocols).filter(code => code !== 'PROVA');
  assert.equal(codes.length, 44);
  for (const code of codes) {
    const workout = generateCalculusSession(config, code, 5);
    assert.equal(workout.structure.method?.protocol, code);
    assert.equal(workout.structure.steps.reduce((sum, step) => sum + (step.distanceMeters ?? 0), 0), 5000);
    assert.ok(readWorkoutStructure(workout.structure));
  }
  assert.throws(() => generateCalculusSession(config, 'PROVA', 5));
});

test('A distância travada redistribui os quilômetros livres como a primeira semana da planilha', () => {
  const config = {
    vdot: 38.193134133427854, sex: 'masculino', goal: 'Condicionamento', startDate: '2027-01-04',
    weeks: 8, days: ['seg', 'qua', 'sab'], floorKph: 6,
  } as const;
  const plan = generateCalculusPlan({ ...config, distanceOverrides: { '2027-01-04': 10 } });
  const firstWeek = plan.workouts.filter(w => w.weekNumber === 1);
  assert.deepEqual(firstWeek.map(w => w.structure.steps.reduce((sum, step) => sum + (step.distanceMeters ?? 0), 0)), [10000, 6000, 8000]);
  assert.throws(() => generateCalculusPlan({ ...config, distanceOverrides: { '2027-01-05': 10 } }));
  assert.ok(generateCalculusPlan({ ...config, distanceOverrides: { '2027-01-04': 30 } }).warnings.length);
});

test('Os intervalos do Calculus preservam as duas pontas das faixas mistas', () => {
  const config = { vdot: 48, sex: 'masculino', goal: 'Condicionamento', startDate: '2027-01-04',
    weeks: 8, days: ['seg', 'qua', 'sab'], floorKph: 6 } as const;
  const intervals = generateCalculusSession(config, 'I03', 10).structure;
  const referencePace = intervals.thresholdReference!.value;
  const repeats = intervals.steps.filter(step => step.label.startsWith('Repetição'));
  assert.ok(repeats.length >= 2);
  for (const step of repeats) {
    assert.equal(step.durationSeconds, 120);
    near(step.target.low, referencePace / 1.03);
    near(step.target.high, referencePace / .9);
  }
  const recovery = generateCalculusSession(config, 'IE01', 10).structure.steps.find(step => step.kind === 'recuperacao')!;
  near(recovery.target.low, referencePace / .8);
  near(recovery.target.high, referencePace / .6);
});

test('O fartlek em pirâmide sobe de Z3 a Z5 e retorna a Z3', () => {
  const config = { vdot: 48, sex: 'masculino', goal: 'Condicionamento', startDate: '2027-01-04',
    weeks: 8, days: ['seg', 'qua', 'sab'], floorKph: 6 } as const;
  const workout = generateCalculusSession(config, 'F03', 10);
  const fast = workout.structure.steps.filter(step => step.label.startsWith('Trecho rápido')).slice(0, 5);
  assert.deepEqual(fast.map(step => [step.zone, step.durationSeconds]),
    [['Z3', 60], ['Z4', 120], ['Z5', 180], ['Z4', 120], ['Z3', 60]]);
  assert.equal(workout.structure.steps.find(step => step.kind === 'recuperacao')?.durationSeconds, 60);
});

test('Parâmetros de 14 sessões intervaladas correspondem ao recálculo das fórmulas do Excel', () => {
  for (const item of expectedIntervals) {
    if (!item.intervals.length) continue;
    const reference = expected.plans.find(plan => plan.id === item.id)!;
    const plan = generateCalculusPlan({
      sex: reference.sex as ReferenceSex, goal: reference.goal, vdot: reference.vdot, weeks: reference.weeks, floorKph: 6,
      days: reference.days.map(day => calculusDays[day - 1]), startDate: '2027-01-04',
    });
    for (const value of item.intervals) {
      const workout = plan.workouts.find(w => w.weekNumber === value.week && (new Date(w.date).getUTCDay() + 6) % 7 === value.day)!;
      assert.equal(workout.structure.method?.protocol, value.code);
      const fast = workout.structure.steps.filter(step => step.label.startsWith('Repetição '));
      const rest = workout.structure.steps.filter(step => step.kind === 'recuperacao');
      assert.equal(fast.length, value.reps);
      assert.equal(rest.length, value.reps - 1);
      for (const step of fast) near(step.distanceMeters!, value.fastMeters, 2);
      for (const step of rest) near(step.distanceMeters!, value.restMeters, 2);
      near(workout.structure.steps[0].distanceMeters!, value.warmMeters, 2);
      near(workout.structure.steps.at(-1)!.distanceMeters!, value.coolMeters, 2);
    }
  }
});

test('FIT do Calculus preserva as etapas, distâncias e faixas de pace do treino prescrito', () => {
  const config = { vdot: 48, sex: 'masculino', goal: 'Condicionamento', startDate: '2027-01-04',
    weeks: 8, days: ['seg', 'qua', 'sab'], floorKph: 6 } as const;
  for (const protocol of ['I03', 'IE01', 'F03']) {
    const workout = generateCalculusSession(config, protocol, 10);
    const decoder = new Decoder(Stream.fromByteArray(buildFit(workout)));
    assert.equal(decoder.isFIT(), true);
    assert.equal(decoder.checkIntegrity(), true);
    const { messages, errors } = decoder.read({ applyScaleAndOffset: false, expandSubFields: false, mergeHeartRates: false });
    assert.deepEqual(errors, []);
    const steps = messages.workoutStepMesgs ?? [];
    assert.equal(steps.length, workout.structure.steps.length);
    for (const [index, step] of steps.entries()) {
      const source = workout.structure.steps[index];
      assert.equal(step.targetType, 'speed');
      assert.equal(step.durationType, 'distance');
      assert.equal(step.durationValue, source.distanceMeters! * 100);
      assert.equal(step.customTargetValueLow, Math.round(1e6 / source.target.high));
      assert.equal(step.customTargetValueHigh, Math.round(1e6 / source.target.low));
    }
  }
});
