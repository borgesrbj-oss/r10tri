export const calculusVersion = 'calculus-v11.1' as const;
export type ReferenceSex = 'masculino' | 'feminino';
export type RunTest = keyof typeof runTests;

export const runTests = {
  personalizado: { label: 'Personalizado' },
  cincoMin: { label: '5 minutos', seconds: 300 },
  cooper: { label: 'Cooper · 12 minutos', seconds: 720 },
  trintaMin: { label: '30 minutos', seconds: 1800 },
  umKm: { label: '1 km', km: 1 },
  milha: { label: '1 milha · 1,6 km na planilha', km: 1.6 },
  tresKm: { label: '3 km', km: 3 },
  cincoKm: { label: '5 km', km: 5 },
} as const;

const classifications = {
  masculino: [28, 34.1, 42.1, 52.0001],
  feminino: [24, 31, 39, 49],
};
const levelBounds = { masculino: [22, 38, 48, 58, 72], feminino: [19.8, 34.2, 43.2, 52.2, 64.8] };
const labels = ['Muito fraco', 'Fraco', 'Aceitável', 'Bom', 'Excelente'];
export const levels = ['Iniciante', 'Intermediário', 'Avançado', 'Elite'];
export const zoneNames = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5'] as const;
const zoneBounds = [0.6, 0.7, 0.8, 0.9, 1, 1.1];
const rpe = [[2, 3], [3, 4], [5, 6], [7, 8], [9, 10]];
const zoneGoals = ['Recuperação', 'Resistência aeróbica', 'Ritmo sustentado', 'Intensidade alta', 'Esforços curtos'];
const forecastFactors = [[3, 1], [5, 1], [10, 1.05], [15, 1.1], [21, 1.15], [42, 1.17]];

export class CalculusInputError extends Error {}

function positive(value: number | undefined, label: string): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    throw new CalculusInputError(label + ' deve ser maior que zero.');
  }
  return value;
}

export function classify(value: number, sex: ReferenceSex) {
  return labels[classifications[sex].filter(bound => value >= bound).length];
}

export function trainingLevel(value: number, sex: ReferenceSex) {
  const index = levelBounds[sex].slice(1, 4).filter(bound => value >= bound).length;
  const [low, high] = levelBounds[sex].slice(index, index + 2);
  return { index, label: levels[index], volumeFactor: 0.75 + 0.25 * Math.max(0, Math.min(1, (value - low) / (high - low))) };
}

/** TESTE DE CORRIDA P12 e TREINOS PRONTOS AB1. */
export function danielsSpeed(vdot: number) {
  positive(vdot, 'VDOT');
  return (-0.182258 + Math.sqrt(0.182258 ** 2 + 4 * 0.000104 * (vdot + 4.6))) / (2 * 0.000104) * 0.06;
}

export function paceZones(referenceKph: number, floorKph = 6) {
  positive(referenceKph, 'Velocidade de referência');
  positive(floorKph, 'Piso de corrida');
  return zoneNames.map((zone, index) => {
    const fractionLow = zoneBounds[index];
    const fractionHigh = zoneBounds[index + 1];
    const speedLow = referenceKph * fractionLow;
    const speedHigh = referenceKph * fractionHigh;
    return {
      zone, fractionLow, fractionHigh, speedLow, speedHigh,
      paceFast: 3600 / speedHigh, paceSlow: 3600 / speedLow,
      purpose: zoneGoals[index], rpe: rpe[index],
      movement: speedHigh < floorKph ? (index >= 3 ? 'Blocos de corrida' : 'Caminhada')
        : speedLow < floorKph ? 'Transição caminhada/corrida' : 'Corrida',
      operationalRunLow: Math.max(speedLow, floorKph),
    };
  });
}

/** PISO CORRIDA B5, F3 e A15. Mantém a referência própria da aba. */
export function runningFloor(vo2: number, floorKph = 6) {
  if (!Number.isFinite(vo2) || vo2 <= 3.5) {
    throw new CalculusInputError('O VO₂ precisa ser superior a 3,5 para calcular o piso.');
  }
  const referenceKph = (vo2 - 3.5) / 3.333;
  return {
    referenceKph, floorKph, zones: paceZones(referenceKph, floorKph),
    walkRun: referenceKph * 0.9 < floorKph,
    walkRunExample: referenceKph < floorKph ? { runSeconds: 60, walkSeconds: 120 } : null,
  };
}

export function raceEstimates(km: number, seconds: number) {
  const pace = positive(seconds, 'Tempo') / positive(km, 'Distância');
  return forecastFactors.map(([distanceKm, factor]) => ({
    distanceKm, factor, seconds: pace * factor * distanceKm,
    paceSeconds: pace * factor, speedKph: 3600 / (pace * factor),
  }));
}

/** TESTE DE CORRIDA C8. Os oito protocolos alimentam a mesma fórmula nesta planilha. */
export function runAssessment(test: RunTest, sex: ReferenceSex, enteredKm?: number, enteredSeconds?: number) {
  const protocol = runTests[test];
  const km = positive('km' in protocol ? protocol.km : enteredKm, 'Distância');
  const seconds = positive('seconds' in protocol ? protocol.seconds : enteredSeconds, 'Tempo');
  const minutes = seconds / 60;
  const speedMpm = km * 1000 / minutes;
  const vdot = (-4.6 + 0.182258 * speedMpm + 0.000104 * speedMpm ** 2)
    / (0.8 + 0.1894393 * Math.exp(-0.012778 * minutes) + 0.2989558 * Math.exp(-0.1932605 * minutes));
  if (!Number.isFinite(vdot) || vdot <= 0) {
    throw new CalculusInputError('O teste não produziu uma estimativa positiva. Confira a distância e o tempo.');
  }
  const referenceKph = danielsSpeed(vdot);
  return {
    test, km, seconds, vdot, classification: classify(vdot, sex), level: trainingLevel(vdot, sex),
    paceSeconds: seconds / km, speedKph: km * 3600 / seconds,
    referenceKph, zones: paceZones(referenceKph), predictions: raceEstimates(km, seconds),
    extrapolated: vdot < levelBounds[sex][0] || vdot > levelBounds[sex][4] || seconds < 240,
  };
}

/** AVALIAÇÃO INICIAL B34 e VC B9/D9/F9 extrapolam a distância para 12 minutos. */
export function extrapolatedCooper(km: number, seconds: number) {
  return (positive(km, 'Distância') * 1000 * 720 / positive(seconds, 'Tempo') - 504.9) / 44.73;
}

export function criticalAssessment(seconds: readonly [number, number, number], sex: ReferenceSex) {
  const distances = [0.4, 1.6, 3];
  const splits = distances.map((km, index) => {
    const paceSeconds = positive(seconds[index], 'Tempo do teste') / km;
    const vo2 = extrapolatedCooper(km, seconds[index]);
    return { km, seconds: seconds[index], paceSeconds, speedKph: 3600 / paceSeconds, vo2, classification: classify(vo2, sex) };
  });
  if (seconds[1] <= seconds[0] || seconds[2] <= seconds[1]) {
    throw new CalculusInputError('Os tempos devem aumentar com a distância.');
  }
  // B13 utiliza somente 400 m e 1.600 m. O terceiro resultado fica no histórico.
  const criticalKph = (distances[1] - distances[0]) / ((seconds[1] - seconds[0]) / 3600);
  return {
    criticalKph, paceSeconds: 3600 / criticalKph, splits, zones: paceZones(criticalKph),
    predictions: raceEstimates(1, 3600 / criticalKph),
    implausible: criticalKph >= splits[0].speedKph || criticalKph >= splits[1].speedKph,
  };
}

export function formatCalculusTime(seconds: number) {
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  return minutes + ':' + String(total % 60).padStart(2, '0');
}


/** TEMPO DE CORRIDA B6/B8/B9 e I12:I23, que usam referência diferente do teste. */
export function raceCalculator(km: number, seconds: number, sex: ReferenceSex) {
  const predictions = raceEstimates(km, seconds);
  const paceSeconds = seconds / km;
  // MINUTE/SECOND em Excel descartam horas e a fração restante de segundo.
  const displayPace = Math.trunc(paceSeconds + 1e-9) % 3600;
  const speedKph = displayPace ? 3600 / displayPace : null;
  const vo2 = extrapolatedCooper(km, seconds);
  const bands = [
    ['Fácil', .8, '59–74%', '65–79%'],
    ['Maratona', .9, '75–84%', '80–90%'],
    ['Limiar', 1, '83–88%', '88–92%'],
    ['Intervalado', 1.15, '97–100%', '98–100%'],
    ['Repetições', 1.2, null, null],
  ] as const;
  return {
    paceSeconds, speedKph, vo2, classification: classify(vo2, sex), predictions,
    references: speedKph ? bands.map(([name, factor, vo2Percent, maxHeartRatePercent]) => ({
      name, factor, vo2Percent, maxHeartRatePercent, speedKph: speedKph * factor, paceSeconds: 3600 / (speedKph * factor),
    })) : [],
  };
}
