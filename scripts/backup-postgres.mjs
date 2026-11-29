import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, realpath, rename, stat, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const { BACKUP_SSH_ALIAS: alias, BACKUP_AGE_RECIPIENT: recipient, BACKUP_OUTPUT_DIR: outputDir, BACKUP_AGE_BINARY: ageBinary = 'age' } = process.env;
const repository = await realpath(process.env.BACKUP_REPOSITORY_DIR || fileURLToPath(new URL('../', import.meta.url)));
if (!alias || !/^[a-z0-9][a-z0-9_.-]{0,120}$/i.test(alias) ||
    !recipient || !/^age1[a-z0-9]{58}$/.test(recipient) ||
    !outputDir || !isAbsolute(outputDir)) {
  console.error('Configure BACKUP_SSH_ALIAS, BACKUP_AGE_RECIPIENT e BACKUP_OUTPUT_DIR.');
  process.exit(1);
}

function outsideRepository(folder) {
  const path = relative(repository, folder);
  return path === '..' || path.startsWith('..' + sep) || isAbsolute(path);
}

function completed(child) {
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() : reject(new Error('Processo terminou com erro.')));
  });
}

async function* verifyArchive(source) {
  let prefix = Buffer.alloc(0);
  let verified = false;
  for await (const chunk of source) {
    if (verified) {
      yield chunk;
      continue;
    }
    prefix = Buffer.concat([prefix, chunk]);
    if (prefix.length < 5) continue;
    if (prefix.subarray(0, 5).toString('ascii') !== 'PGDMP') throw new Error('Formato do dump inválido.');
    verified = true;
    yield prefix;
    prefix = Buffer.alloc(0);
  }
  if (!verified) throw new Error('Dump vazio.');
}

let partial;
let ssh;
let age;
try {
  if (!outsideRepository(outputDir)) throw new Error('Destino dentro do projeto.');
  await mkdir(outputDir, { recursive: true, mode: 0o700 });
  const folder = await realpath(outputDir);
  if (!outsideRepository(folder)) throw new Error('Destino redirecionado para dentro do projeto.');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const finalPath = join(folder, 'gotri-' + stamp + '-' + randomUUID() + '.pgdump.age');
  partial = finalPath + '.partial';

  // O pg_dump roda junto ao Postgres no Railway. Apenas o fluxo no túnel e o
  // processo age recebem o dump em claro. O arquivo no computador nasce cifrado.
  const remoteDump = 'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump --format=custom --no-password --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"';
  ssh = spawn('ssh', ['-T', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes', '-oConnectTimeout=15', alias, remoteDump], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  age = spawn(ageBinary, ['-r', recipient], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const connection = completed(ssh);
  const encryption = completed(age);
  const encrypt = pipeline(verifyArchive(ssh.stdout), age.stdin);
  const save = pipeline(age.stdout, createWriteStream(partial, { mode: 0o600, flags: 'wx' }));
  try {
    await Promise.all([connection, encryption, encrypt, save]);
  } catch (error) {
    ssh.kill();
    age.kill();
    await Promise.allSettled([connection, encryption, encrypt, save]);
    throw error;
  }
  if ((await stat(partial)).size < 128) throw new Error('Backup incompleto.');
  await rename(partial, finalPath);
  console.log('Backup cifrado concluído em ' + stamp + '.');
} catch {
  if (partial) await unlink(partial).catch(() => {});
  console.error('Backup incompleto. Confira o alias SSH, o acesso ao serviço Postgres, o age e o destino local.');
  process.exitCode = 1;
}
