import { CalculusInputError, calculusVersion, danielsSpeed, formatCalculusTime, paceZones, trainingLevel, type ReferenceSex } from './calculus-math';
import { easierProtocol, goalRules, workoutProtocols, workoutsByPhase } from './calculus-tables';
import { calendarDay, describeStructure, distributionForSteps } from './training-structure';
import type { GeneratedWorkout, TrainingPhase, TrainingStep, TrainingZone, WorkoutStructure } from './training-types';

export const calculusGoals = Object.keys(goalRules);
export const calculusDays = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'] as const;
type Day = typeof calculusDays[number];

const model = [
  { base: .45, specific: .20, progress: .05, strong: [0, 1, 1] },
  { base: .35, specific: .30, progress: .07, strong: [1, 1, 2] },
  { base: .30, specific: .35, progress: .08, strong: [1, 2, 2] },
  { base: .25, specific: .40, progress: .08, strong: [1, 2, 2] },
];
const phases = {
  Base: [1, 1, 'base'],
  Desenvolvimento: [1, 1, 'build'],
  Específica: [1, .5, 'peak'],
  Choque: [1.05, .5, 'peak'],
  Manutenção: [1, .4, 'build'],
  Regenerativa: [.75, 0, 'transition'],
  Polimento: [1, 0, 'race'],
} satisfies Record<string, [number, number, TrainingPhase]>;
type Phase = keyof typeof phases;
const taperReductions = [[.45], [.30, .50], [.20, .35, .55]];
const technique: Record<string, { name: string; cue: string }> = {
  TEC01: { name: 'Skipping', cue: 'Eleve os joelhos com passos curtos e postura estável.' },
  TEC02: { name: 'Anfersen', cue: 'Faça passos curtos aproximando alternadamente o calcanhar do glúteo.' },
  TEC03: { name: 'Educativos de corrida', cue: 'Alterne exercícios de coordenação com trote fácil.' },
  TEC04: { name: 'Acelerações progressivas', cue: 'Aumente o ritmo de forma gradual e desacelere com controle.' },
};
const distanceByRace: Record<string, number> = { '5 km': 5, '10 km': 10, '21 km': 21.1, '42 km': 42.2 };
const dayMs = 86400000;
const indexOfDay = (date: Date) => (date.getUTCDay() + 6) % 7;
const dateAt = (start: Date, offset: number) => new Date(start.getTime() + offset * dayMs);
const keyOf = (date: Date) => date.toISOString().slice(0, 10);

export interface CalculusPlanInput {
  vdot: number;
  sex: ReferenceSex;
  goal: string;
  startDate: string;
  raceDate?: string;
  weeks: number;
  days: readonly Day[];
  strengthDays?: readonly Day[];
  phaseOverrides?: Partial<Record<number, Phase>>;
  floorKph: number;
  distanceOverrides?: Record<string, number>;
}

export function calculusCalendar(input: CalculusPlanInput) {
  const start = calendarDay(input.startDate);
  const race = input.raceDate ? calendarDay(input.raceDate) : null;
  const goal = Object.prototype.hasOwnProperty.call(goalRules, input.goal) ? goalRules[input.goal] : null;
  const days = [...new Set(input.days)];
  if (!start || (input.raceDate && (!race || race <= start)) || !goal || days.length < 2) {
    throw new CalculusInputError('Informe objetivo, início válido e pelo menos dois dias de corrida. A prova deve ser posterior ao início.');
  }
  const [isRace, taper, ceiling, strongCap, generalBase, afterBase, minTwoStrong, goalVolumeFactor, longWeight, longShare, longMinutes] = goal;
  const level = trainingLevel(input.vdot, input.sex);
  const rule = model[level.index];
  const raceWeeks = race ? Math.ceil((race.getTime() - start.getTime()) / (7 * dayMs)) : null;
  const weeks = Math.max(4, Math.min(24, raceWeeks ?? input.weeks));
  const taperCount = !isRace ? 0 : weeks < 8 ? 1 : input.goal === '42 km' && weeks >= 14 ? 3 : taper;
  const preTaper = weeks - taperCount;
  const baseWeeks = Math.min(preTaper, Math.max(1, Math.round(preTaper * (isRace ? rule.base : generalBase ?? .4))));
  const specificWeeks = isRace ? Math.min(preTaper - baseWeeks, Math.max(1, Math.round(preTaper * rule.specific))) : 0;
  const referenceKph = danielsSpeed(input.vdot);
  const initialKm = Math.round(level.volumeFactor * [18, 36, 54, 72][level.index] * (1 + goalVolumeFactor) *
    Math.max(.7, Math.min(1.2, 1 + .1 * (days.length - [3, 4, 5, 6][level.index]))));
  const warnings: string[] = [];
  if (raceWeeks !== null && (raceWeeks > 24 || raceWeeks < 4)) warnings.push('Data da prova fora da janela de 4 a 24 semanas.');
  if (input.goal === '42 km' && (level.index === 0 || weeks < 12)) warnings.push('Maratona para iniciante ou com menos de 12 semanas: requer revisão profissional.');
  if (input.goal === '21 km' && weeks < 8) warnings.push('Meia maratona com menos de oito semanas: requer revisão profissional.');
  if (days.length < [2, 3, 4, 5][level.index]) warnings.push('Frequência abaixo do mínimo da tabela para este nível.');
  const rows = Array.from({ length: weeks }, (_, index) => {
    const number = index + 1;
    const microcycle = index % 4 + 1;
    const intendedPhase: Phase = isRace
      ? number > preTaper ? 'Polimento'
        : microcycle === 4 && number < preTaper ? 'Regenerativa'
          : number <= baseWeeks ? 'Base'
            : number <= preTaper - specificWeeks ? 'Desenvolvimento'
              : microcycle === 3 && level.index >= 2 ? 'Choque' : 'Específica'
      : number === weeks || microcycle === 4 ? 'Regenerativa' : number <= baseWeeks ? 'Base' : (afterBase as Phase ?? 'Desenvolvimento');
    return { number, microcycle, intendedPhase, phase: input.phaseOverrides?.[number] ?? intendedPhase };
  });
  const progressionUnits = rows.filter(w => w.number >= 2 && w.number <= (isRace ? preTaper - 2 : weeks))
    .reduce((sum, w) => sum + phases[w.phase][1], 0);
  const growth = progressionUnits > 0 ? Math.min(rule.progress, ceiling ** (1 / progressionUnits) - 1) : rule.progress;
  let unadjustedKm = initialKm;
  let taperIndex = 0;
  const calendar = rows.map(week => {
    const [factor, growthFactor, phase] = phases[week.phase];
    if (week.number > 1) unadjustedKm = Math.min(ceiling * initialKm, unadjustedKm * (1 + growth * growthFactor));
    const reduction = week.phase === 'Polimento'
      ? (taperReductions[Math.min(3, Math.max(taperCount, ++taperIndex)) - 1][Math.min(2, taperIndex - 1)] ?? 0)
      : 1 - factor;
    const baseStrong = ({ Base: rule.strong[0], Desenvolvimento: rule.strong[1], Específica: rule.strong[2],
      Choque: 2, Manutenção: 1, Regenerativa: 0, Polimento: 1 })[week.phase];
    const strongCount = Math.min(baseStrong, days.length < minTwoStrong ? 1 : 2, strongCap);
    const raw = workoutsByPhase[input.goal + '|' + week.phase] ?? ['R01', 'R01', 'R01', 'L01', 'R01'];
    const easier = (code: string) => easierProtocol[code]?.[0] ?? code;
    const quality = (code: string) => level.index === 0 ? easier(easier(code)) : code;
    const [a, b, q2, long, easy] = raw;
    const distanceKm = Math.min(Math.max(1, Math.round(unadjustedKm * (1 - reduction))),
      !isRace && longWeight === 0 ? days.length * Math.round(.7 * referenceKph) : 9999);
    return {
      ...week, date: keyOf(dateAt(start, (week.number - 1) * 7)), phaseKey: phase, distanceKm,
      strongCount, q1: quality(week.microcycle === 1 ? a : b), q2: quality(q2),
      long: quality(long), easy: level.index === 0 && (week.number <= 4 || easy === 'R05') ? 'R01' : easy,
      reduction, unadjustedKm,
    };
  });
  return { start, race, calendar, referenceKph, initialKm, days, level, growth, warnings,
    noLong: !isRace && longWeight === 0, longShare, longMinutes };
}

function pickDays(days: readonly Day[], strengthDays: readonly Day[]) {
  const run = (day: number) => Number(days.includes(calculusDays[(day + 7) % 7]));
  const strength = (day: number) => Number(strengthDays.includes(calculusDays[(day + 7) % 7]));
  const options = calculusDays.map((_, index) => index).filter(run);
  const longScore = (d: number) => 100 + 20 * Number(d >= 5) + 15 * (1 - run(d - 1))
    + 10 * (1 - run(d + 1)) - 60 * strength(d) - 25 * strength(d - 1) + (d + 1) / 100;
  const long = [...options].sort((a, b) => longScore(b) - longScore(a))[0];
  const distance = (a: number, b: number) => Math.min(Math.abs(a - b), 7 - Math.abs(a - b));
  const qScore = (d: number) => strength(d) * 30 + run(d - 1) * 18 + run(d + 1) * 10
    + strength(d - 1) * 12 + strength(d + 1) * 10 + (d === 0 ? 28 : d === 6 ? 20 : 0) + Math.abs(d - 3) * 2;
  const q1 = options.filter(d => distance(d, long) >= 2).sort((a, b) => qScore(a) - qScore(b))[0] ?? -1;
  const q2Score = (d: number) => strength(d) * 30 + Math.abs(distance(d, q1) - 3) * 3 + Math.abs(d - 3);
  const q2 = days.length < 4 || q1 < 0 ? -1 : options.filter(d => distance(d, long) >= 2 && distance(d, q1) >= 2)
    .sort((a, b) => q2Score(a) - q2Score(b))[0] ?? -1;
  return { long, q1, q2 };
}

function allocateDistance(codes: string[], target: number, longLimit: number, regenerationLimit: number, noLong: boolean, overrides: (number | undefined)[]) {
  const types = codes.map(code => workoutProtocols[code]?.[6] ?? 0);
  const hasLong = types.includes(5);
  const pool = Math.max(1, target - longLimit);
  const weights = types.map(type => [0, 1, .8, .65, .9, 0][type]);
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const ideal = weights.map(weight => weightSum ? pool * weight / weightSum : 0);
  const capped = ideal.map((km, i) => types[i] === 3 ? Math.min(km, regenerationLimit) : km);
  const released = ideal.reduce((sum, value, i) => sum + value - capped[i], 0);
  const recipientWeight = weights.reduce((sum, weight, i) => sum + (types[i] === 3 ? 0 : weight), 0);
  const redistributed = recipientWeight ? capped.map((km, i) => types[i] === 3 ? km : km + released * weights[i] / recipientWeight) : ideal;
  const limit = hasLong ? noLong ? longLimit : Math.max(1, longLimit - 1) : Infinity;
  const regCount = types.filter(type => type === 3).length;
  const overflow = redistributed.reduce((sum, km, i) => sum + (types[i] === 3 ? 0 : Math.max(0, km - limit)), 0);
  const final = redistributed.map((km, i) => types[i] === 3 ? km + overflow / regCount : Math.min(km, limit));
  const result = final.map(Math.floor);
  let remainder = Math.max(0, pool - result.reduce((sum, km) => sum + km, 0));
  const rank = final.map((km, i) => ({ i, score: km - result[i] - i / 1000 })).filter(x => final[x.i] > 0).sort((a, b) => b.score - a.score);
  for (const { i } of rank) {
    if (remainder-- <= 0) break;
    result[i]++;
  }
  const allocated = result.map((km, i) => types[i] === 5 ? Math.max(1, target - result.reduce((sum, x) => sum + x, 0)) : km);
  const locked = overrides.reduce<number>((total, km) => total + (km ?? 0), 0);
  const available = Math.max(0, target - locked);
  const sum = allocated.reduce((total, km, i) => total + (overrides[i] === undefined ? km : 0), 0);
  const scaled = allocated.map((km, i) => overrides[i] ?? (sum > 0 ? Math.round(available * km / sum) : 0));
  const last = codes.reduce((index, code, i) => code && overrides[i] === undefined ? i : index, -1);
  if (last >= 0 && locked <= target) scaled[last] += target - scaled.reduce((total, km) => total + km, 0);
  return scaled;
}

function plannedSession(code: string, date: string, week: number, phase: TrainingPhase, distanceKm: number, weeklyKm: number,
  referenceKph: number, level: number, floorKph: number, replaceLong: boolean): GeneratedWorkout {
  const [category, variant, targetZone, recoveryZone, work, recovery, type] = workoutProtocols[code];
  const zones = paceZones(referenceKph, floorKph);
  const majorZone = (value: string): TrainingZone => (value.match(/Z[1-5]/g)?.at(-1) ?? 'Z2') as TrainingZone;
  const steps: TrainingStep[] = [];
  const walkRun = level === 0 && referenceKph * .9 < floorKph;
  const title = code === 'PROVA' ? 'Prova-alvo' : technique[code]?.name ?? (code.startsWith('RP') ? 'Ritmo de prova · ' + code.slice(2) + ' km' : type === 5 ? replaceLong ? 'Rodagem' : code === 'L02' ? 'Longão leve' : 'Longão'
    : type === 3 ? 'Rodagem regenerativa' : variant.startsWith('Progressivo') ? 'Corrida progressiva'
      : category === 'Força' ? 'Repetições em subida' : category === 'Rodagem' ? 'Rodagem' : category);
  function paceBand(band: string) {
    const [first, last = first] = band.match(/Z[1-5]/g) ?? ['Z2'];
    const low = zones[Number(first[1]) - 1];
    const high = zones[Number(last[1]) - 1];
    const min = band === 'Z2 alta' ? (low.speedLow + low.speedHigh) / 2 : low.speedLow;
    const max = band === 'Z4-Z5' ? referenceKph * 1.03 : high.speedHigh;
    const midpoint = band === 'Z4-Z5' ? referenceKph : band === 'Z5' ? referenceKph * 1.03 : (min + max) / 2;
    return { min, max, midpoint };
  }
  function add(km: number, zone: TrainingZone, kind: TrainingStep['kind'], label: string, exactSeconds?: number, specificKph?: number, band = zone as string) {
    if (km <= 0 || (exactSeconds !== undefined && exactSeconds <= 0)) return;
    const range = paceBand(band);
    const fast = 3600 / (specificKph ?? range.max);
    const slow = 3600 / (specificKph ?? range.min);
    const movement = !specificKph && range.max < floorKph && Number(zone[1]) <= 3 ? 'Caminhada · ' : '';
    steps.push({
      kind, label: movement + label, zone, rest: kind === 'recuperacao' ? 'ativo' : null,
      durationSeconds: Math.max(1, Math.round(exactSeconds ?? 3600 * km / (specificKph ?? range.midpoint))),
      distanceMeters: Math.max(1, Math.round(km * 1000)),
      target: { basis: 'run_threshold', unit: 's/km', low: fast, high: slow,
        text: formatCalculusTime(fast) + '–' + formatCalculusTime(slow) + ' min/km', source: 'Calculus · ' + (specificKph ? 'piso operacional' : 'referência VDOT') },
    });
  }
  const kilometersAt = (seconds: number, band: string) => seconds / 3600 * paceBand(band).midpoint;
  const warmRaw = (distanceKm < 5 ? 5 : 10) / 60 * .7 * referenceKph;
  const coolRaw = (distanceKm < 5 ? 3 : 5) / 60 * .7 * referenceKph;
  const scale = Math.min(1, distanceKm * .6 / (warmRaw + coolRaw));
  let warm = Math.round(warmRaw * scale * 10) / 10;
  let cool = Math.round(coolRaw * scale * 10) / 10;
  const mainZone = majorZone(targetZone);
  const easyBand = recoveryZone === '—' ? 'Z1' : recoveryZone;
  const easyZone = majorZone(easyBand);

  if (walkRun && code !== 'PROVA') {
    const walkSpeed = referenceKph * .65;
    warm = Math.min(warm, distanceKm / 4);
    cool = Math.min(cool, distanceKm / 4);
    add(warm, 'Z1', 'aquecimento', 'Aquecimento caminhando');
    let remaining = distanceKm - warm - cool;
    while (remaining > .001 && steps.length < 390) {
      const runKm = Math.min(remaining, floorKph / 60);
      add(runKm, 'Z2', 'principal', 'Corrida no piso operacional', runKm / floorKph * 3600, floorKph);
      remaining -= runKm;
      const walkKm = Math.min(remaining, walkSpeed / 30);
      add(walkKm, 'Z1', 'recuperacao', 'Recuperação caminhando');
      remaining -= walkKm;
    }
    add(cool + Math.max(0, remaining), 'Z1', 'desaquecimento', 'Volta à calma caminhando');
  } else if (code === 'PROVA' || type === 3 || code === 'L02') {
    add(distanceKm, code === 'PROVA' ? 'Z3' : 'Z1', 'principal', title);
  } else {
    warm = Math.max(.01, Math.min(warm, distanceKm / 3));
    cool = Math.max(.01, Math.min(cool, distanceKm / 3));
    add(warm, 'Z1', 'aquecimento', 'Aquecimento');
    let main = distanceKm - warm - cool;
    function take(km: number, zone: TrainingZone, kind: TrainingStep['kind'], label: string, seconds?: number, band = zone as string) {
      const used = Math.min(km, main);
      if (used <= .00001) return;
      add(used, zone, kind, label, seconds === undefined ? undefined : seconds * used / km, undefined, band);
      main -= used;
    }
    if (work !== null && recovery !== null) {
      const effort = category === 'Força' ? Math.min(8, .05 * weeklyKm) : category === 'Intervalado'
        ? Math.min(10, .08 * weeklyKm) : Math.max(.1 * weeklyKm, kilometersAt(900, targetZone));
      const workKm = kilometersAt(work * 60, targetZone);
      const restKm = kilometersAt(recovery * 60, easyBand);
      const repeats = Math.max(1, Math.min(12, Math.floor((main + restKm) / (workKm + restKm)), Math.max(3, Math.floor(effort / workKm))));
      for (let i = 1; i <= repeats; i++) {
        take(workKm, mainZone, 'principal', 'Repetição ' + i, work * 60, targetZone);
        if (i < repeats) take(restKm, easyZone, 'recuperacao', 'Trote entre repetições', recovery * 60, easyBand);
      }
    } else if (category === 'Tempo Run' && work !== null) {
      take(Math.min(kilometersAt(work * 60, targetZone), Math.max(.1 * weeklyKm, kilometersAt(900, targetZone))), mainZone, 'principal', 'Ritmo sustentado', undefined, targetZone);
    } else if (category === 'Fartlek' || code === 'L04' || code === 'R05' || code === 'TEC04') {
      const fast = code === 'F03' ? [60, 120, 180, 120, 60] : code === 'L04' ? [300] : code === 'R05' || code === 'TEC04' ? [20] : [60, 120, 180];
      const recoveryTime = code === 'L04' ? 600 : 60;
      const times = code === 'R05' || code === 'TEC04' ? [4, 5, 6, 6][level] : 30;
      const fastBand = code === 'F01' || code === 'L04' ? 'Z3' : code === 'F04' ? 'Z3-Z4' : 'Z4';
      const slowBand = code === 'F01' ? 'Z2' : code === 'L04' || code === 'R05' || code === 'TEC04' ? 'Z1' : 'Z1-Z2';
      const pyramid = ['Z3', 'Z4', 'Z5', 'Z4', 'Z3'];
      for (let i = 0; i < times; i++) {
        const time = fast[i % fast.length];
        const band = code === 'F03' ? pyramid[i % pyramid.length] : fastBand;
        const rest = kilometersAt(recoveryTime, slowBand);
        const effort = kilometersAt(time, band);
        if (main < effort + rest) break;
        if (code === 'L04') take(rest, 'Z1', 'recuperacao', 'Trecho leve', recoveryTime, slowBand);
        take(effort, majorZone(band), 'principal', 'Trecho rápido ' + (i + 1), time, band);
        if (code !== 'L04') take(rest, majorZone(slowBand), 'recuperacao', 'Trecho leve', recoveryTime, slowBand);
      }
    } else if (technique[code]) {
      const technicalSeconds = work === null ? 45 : work * 60;
      take(kilometersAt(technicalSeconds, 'Z1'), 'Z1', 'principal', technique[code].name, technicalSeconds);
    } else if (code === 'L03') {
      take(main * .8, 'Z2', 'principal', 'Ritmo confortável');
      take(main, 'Z3', 'principal', 'Final progressivo');
    } else if (variant.startsWith('Progressivo')) {
      const first = variant === 'Progressivo invertido' ? 'Z3' : 'Z1';
      const last = first === 'Z3' ? 'Z1' : 'Z3';
      const third = main / 3;
      take(third, first, 'principal', 'Primeiro bloco');
      take(third, 'Z2', 'principal', 'Segundo bloco');
      take(main, last, 'principal', 'Terceiro bloco');
    }
    take(main, 'Z2', 'principal', type === 5 ? 'Rodagem contínua' : 'Corrida confortável', undefined, code === 'R06' ? 'Z2 alta' : 'Z2');
    add(cool, 'Z1', 'desaquecimento', 'Volta à calma');
  }
  // Fecha a distância prescrita depois de converter cada bloco em metros inteiros.
  const nominalMeters = Math.round(distanceKm * 1000);
  const distanceError = nominalMeters - steps.reduce((sum, step) => sum + (step.distanceMeters ?? 0), 0);
  const longest = steps.reduce((winner, part) =>
    (part.distanceMeters ?? 0) > (winner?.distanceMeters ?? 0) ? part : winner, undefined as TrainingStep | undefined);
  if (longest?.distanceMeters && distanceError) longest.distanceMeters += distanceError;
  const distribution = distributionForSteps(steps, 'corrida');
  const structure: WorkoutStructure = {
    version: 1, origin: 'coach', method: { source: 'calculus', version: calculusVersion, protocol: code },
    modality: 'corrida', phase, prescriptionMode: 'distancia', thresholdReference: { basis: 'run_threshold', value: 3600 / referenceKph },
    steps, distribution, durationSeconds: distribution.totalSeconds, warnings: [],
    requiresCoachReview: false,
  };
  const description = describeStructure(structure) + (technique[code] ? '\n\nTécnica: ' + technique[code].cue : '');
  return { date, title, description, modality: 'corrida', phase, weekNumber: week,
    targetZone: steps.find(s => s.kind === 'principal')?.zone ?? null, duration: Math.ceil(distribution.totalSeconds / 60), tssEstimate: null, structure };
}

export function generateCalculusPlan(input: CalculusPlanInput) {
  const info = calculusCalendar(input);
  const { long, q1, q2 } = pickDays(info.days, input.strengthDays ?? []);
  const firstDay = indexOfDay(info.start);
  const warnings = [...info.warnings];
  const overrides = new Map(Object.entries(input.distanceOverrides ?? {}));
  const workouts = info.calendar.flatMap(week => {
    const start = dateAt(info.start, (week.number - 1) * 7);
    const raceIndex = week.number === info.calendar.length && distanceByRace[input.goal]
      ? info.race ? Math.round((info.race.getTime() - start.getTime()) / dayMs) : (long - firstDay + 7) % 7
      : -1;
    const codes = Array.from({ length: raceIndex === 7 ? 8 : 7 }, (_, offset) => {
      const day = (firstDay + offset) % 7;
      if (raceIndex === offset) return 'PROVA';
      if ((raceIndex >= 0 && (offset > raceIndex || (info.race && offset === raceIndex - 1))) ||
          !info.days.includes(calculusDays[day])) return '';
      if (day === long || (raceIndex >= 0 && offset === raceIndex - 1)) return raceIndex >= 0 ? 'R02' : week.long;
      const quality = day === q1 && week.strongCount > 0 ? week.q1 : day === q2 && week.strongCount > 1 ? week.q2 : null;
      if (quality) return input.strengthDays?.includes(calculusDays[day]) ? easierProtocol[quality]?.[0] ?? quality : quality;
      const prev = (day + 6) % 7;
      const afterHard = prev === long || (week.strongCount > 0 && prev === q1) || (week.strongCount > 1 && prev === q2);
      return afterHard ? info.level.index <= 1 || week.phase === 'Regenerativa' || week.phase === 'Polimento' ? 'R02' : 'R01' : week.easy;
    });
    const frequency = codes.filter(Boolean).length || 1;
    const share = Math.min(frequency <= 3 ? .35 : info.longShare, (input.goal === '42 km' ? 1.6 : 1.3) / frequency);
    const limit = (input.goal === '42 km' && info.level.index >= 2 ? 1.2 : 1) * info.longMinutes / 60 * .7 * info.referenceKph;
    const removedAfterRace = raceIndex >= 0
      ? info.days.filter(day => (calculusDays.indexOf(day) - firstDay + 7) % 7 > raceIndex).length
      : 0;
    const target = removedAfterRace ? Math.round(week.distanceKm * Math.max(1, frequency - 1) /
      (Math.max(1, frequency - 1) + removedAfterRace)) : week.distanceKm;
    const longLimit = info.noLong ? Math.max(1, Math.min(Math.round(.7 * info.referenceKph), Math.round(target / frequency)))
      : Math.max(1, Math.round(Math.min(Math.max(target * share, target * 1.3 / (frequency - 1 + 1.3)), target * .55, limit)));
    const regenerationLimit = Math.max(1, Math.round((info.level.index === 0 ? 30 : 40) / 60 * .65 * info.referenceKph));
    const manualKm = codes.map((code, offset) => {
      if (!code || code === 'PROVA') return undefined;
      const date = keyOf(dateAt(start, offset));
      const km = overrides.get(date);
      overrides.delete(date);
      return km;
    });
    if (manualKm.reduce<number>((sum, km) => sum + (km ?? 0), 0) > target) {
      warnings.push('As distâncias fixadas ultrapassam o volume-alvo da semana ' + week.number + '.');
    }
    const km = allocateDistance(codes, target, longLimit, regenerationLimit, info.noLong, manualKm);
    return codes.flatMap((code, offset) => {
      const distance = code === 'PROVA' ? distanceByRace[input.goal] : km[offset];
      if (!code || distance <= 0) return [];
      return [plannedSession(code, keyOf(dateAt(start, offset)), week.number, week.phaseKey,
        distance, target, info.referenceKph, info.level.index, input.floorKph, info.noLong)];
    });
  });
  if (overrides.size) throw new CalculusInputError('A distância manual deve apontar para um dia de corrida do plano, fora da prova.');
  return { weeks: info.calendar, initialKm: info.initialKm, growth: info.growth, level: info.level.label, warnings, workouts };
}


export function generateCalculusSession(input: CalculusPlanInput, code: string, distanceKm: number) {
  if (!Object.prototype.hasOwnProperty.call(workoutProtocols, code) || code === 'PROVA' ||
      !Number.isFinite(distanceKm) || distanceKm < 1 || distanceKm > 60) {
    throw new CalculusInputError('Selecione um protocolo e informe a distância entre 1 e 60 km.');
  }
  const info = calculusCalendar(input);
  const week = info.calendar[0];
  return plannedSession(code, input.startDate, 1, week.phaseKey, distanceKm, distanceKm,
    info.referenceKph, info.level.index, input.floorKph, false);
}
