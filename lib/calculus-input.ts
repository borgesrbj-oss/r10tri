import { z } from 'zod';
import { runTests } from './calculus-math';

const sex = z.enum(['masculino', 'feminino']);
const distance = z.number().positive().max(100);
const seconds = z.number().positive().max(86400);
const date = z.iso.date();
export const calculusPermissions = z.object({
  enabled: z.boolean(), tests: z.boolean(), zones: z.boolean(), evaluations: z.boolean(),
  simulations: z.boolean(), suggestions: z.boolean(), plans: z.boolean(),
  approveZones: z.boolean(), approvePublication: z.boolean(),
});
export type CalculusPermissions = z.infer<typeof calculusPermissions>;
export const defaultCalculusPermissions: CalculusPermissions = {
  enabled: false, tests: false, zones: false, evaluations: false,
  simulations: false, suggestions: false, plans: false, approveZones: true, approvePublication: true,
};
export const measurementNames = {
  shoulders: 'Ombros', flexedArm: 'Braço contraído', chest: 'Tórax', waist: 'Cintura', abdomen: 'Abdome',
  hip: 'Quadril', thighProximal: 'Coxa proximal', thighMedial: 'Coxa medial', thighDistal: 'Coxa distal',
  calves: 'Panturrilhas', triceps: 'Tríceps', subscapular: 'Subescapular', suprailiac: 'Suprailíaca', abdominal: 'Abdominal',
} as const;
const measure = z.number().positive().max(300).optional();
const measurementSchema = z.object(Object.fromEntries(Object.keys(measurementNames).map(name => [name, measure])) as Record<keyof typeof measurementNames, typeof measure>);
export const calculusAssessment = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('run'), test: z.enum(Object.keys(runTests) as [keyof typeof runTests, ...(keyof typeof runTests)[]]),
    sex, date, km: distance.optional(), seconds: seconds.optional() }),
  z.object({ kind: z.literal('critical'), sex, date, seconds: z.tuple([seconds, seconds, seconds]) }),
  z.object({ kind: z.literal('initial'), sex, date, weight: z.number().positive().max(400).optional(),
    height: z.number().positive().max(260).optional(), measurements: measurementSchema,
    km: distance.optional(), seconds: seconds.optional() }).refine(value => Boolean(value.km) === Boolean(value.seconds),
    { message: 'Informe distância e tempo juntos no teste de corrida.', path: ['seconds'] }),
]);
export const calculusPlanRequest = z.object({
  assessmentId: z.string().min(1).max(128), goal: z.string().min(1).max(36), startDate: date,
  raceDate: date.optional(), weeks: z.number().int().min(4).max(24),
  days: z.array(z.enum(['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'])).min(2).max(7),
  strengthDays: z.array(z.enum(['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'])).max(7).optional(),
  phaseOverrides: z.record(z.string().regex(/^(?:[1-9]|1[0-9]|2[0-4])$/), z.enum(['Base','Desenvolvimento','Específica','Choque','Manutenção','Regenerativa','Polimento'])).optional(),
  floorKph: z.number().min(3).max(15).default(6), single: z.boolean().default(false), save: z.boolean().default(false),
  protocol: z.string().regex(/^[A-Z]{1,3}[0-9]{2}$/).optional(),
  singleKm: z.number().min(1).max(60).optional(),
  distanceOverrides: z.record(z.iso.date(), z.number().min(1).max(60)).refine(value => Object.keys(value).length <= 168).optional(),
});
