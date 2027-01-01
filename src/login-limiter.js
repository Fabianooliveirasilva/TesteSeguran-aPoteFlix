const WINDOW_MS = 5 * 60 * 1000;
const MAX_PER_ACCOUNT = 10;
const MAX_PER_IP = 30;
const PRUNE_SIZE = 1000;

// A tentativa é contada antes de verificar a senha, para valer também em pedidos simultâneos.
// A conta é limitada por IP: assim, ninguém bloqueia o acesso de outra máquina.
export function createLoginLimiter({ now = Date.now } = {}) {
  const entries = new Map();

  function read(key) {
    const entry = entries.get(key);
    if (entry && entry.resetAt > now()) return entry;
    entries.delete(key);
    return null;
  }

  function add(key) {
    const entry = read(key) ?? { count: 0, resetAt: now() + WINDOW_MS };
    entry.count += 1;
    entries.set(key, entry);
  }

  return {
    // Devolve os segundos de espera, ou 0 se a tentativa foi aceita.
    take(ip, email) {
      if (entries.size > PRUNE_SIZE) for (const key of [...entries.keys()]) read(key);
      const account = read(`${ip} ${email}`);
      const address = read(ip);
      const waits = [];
      if (account && account.count >= MAX_PER_ACCOUNT) waits.push(account.resetAt - now());
      if (address && address.count >= MAX_PER_IP) waits.push(address.resetAt - now());
      if (waits.length > 0) return Math.ceil(Math.max(...waits) / 1000);
      add(`${ip} ${email}`);
      add(ip);
      return 0;
    },
    // Login correto: libera a conta e devolve a tentativa ao IP.
    succeed(ip, email) {
      entries.delete(`${ip} ${email}`);
      const address = read(ip);
      if (address) address.count = Math.max(0, address.count - 1);
    },
  };
}
