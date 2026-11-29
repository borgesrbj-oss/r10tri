import type { Prisma } from '@prisma/client';
import { prisma } from './db';
import type { Actor } from './coach-access';

export async function readAsAthleteOrCoach<T>(actor: Actor, read: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SET LOCAL ROLE gotri_scoped_reader`;
    await tx.$queryRaw`SELECT set_config('gotri.actor_id', ${actor.id}, true)`;
    return read(tx);
  }, { timeout: 15000 });
}

export async function assumePlanWriter(tx: Prisma.TransactionClient, actor: Actor) {
  await tx.$executeRaw`SET LOCAL ROLE gotri_scoped_writer`;
  await tx.$queryRaw`SELECT set_config('gotri.actor_id', ${actor.id}, true)`;
}

export const exportThresholds = {
  runThresholdPace: true,
  testRunPace: true,
  testRun3km: true,
  runPace: true,
  ftp: true,
  testFTP20min: true,
  testFTPEstimated: true,
} as const;
