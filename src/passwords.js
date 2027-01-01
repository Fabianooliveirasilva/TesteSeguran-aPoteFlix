import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const KEY_LENGTH = 32;
// O Node divide poucas threads entre scrypt e leitura de arquivos. O limite deixa sobra para as páginas.
const MAX_RUNNING = 2;
const MAX_WAITING = 50;
const scryptAsync = promisify(scrypt);

let running = 0;
const waiting = [];

async function deriveKey(password, salt) {
  if (running < MAX_RUNNING) {
    running += 1;
  } else {
    if (waiting.length >= MAX_WAITING) {
      throw Object.assign(new Error('Fila de login cheia.'), { code: 'LOGIN_BUSY' });
    }
    // Quem termina passa a vaga adiante, então running não muda aqui.
    await new Promise((resolve) => { waiting.push(resolve); });
  }
  try {
    return await scryptAsync(password, salt, KEY_LENGTH);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

// O token já é aleatório, então um hash rápido basta para que o banco não sirva como sessão.
export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, KEY_LENGTH).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const actual = await deriveKey(password, salt);
  const expected = Buffer.from(hash, 'hex');
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(actual, expected);
}
