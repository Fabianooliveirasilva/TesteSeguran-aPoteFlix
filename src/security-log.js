const REPEAT_MS = 60 * 1000;
const MAX_TRACKED = 1000;
const lastSeen = new Map();

// Recusas podem chegar em massa e sem login: no máximo uma linha por minuto, por evento e IP.
function isRepeated(event, ip) {
  const key = `${event} ${ip}`;
  const now = Date.now();
  if (now - (lastSeen.get(key) ?? -Infinity) < REPEAT_MS) return true;
  if (lastSeen.size >= MAX_TRACKED) lastSeen.clear();
  lastSeen.set(key, now);
  return false;
}

// Não registre senha, token nem o e-mail digitado: às vezes alguém digita a senha no campo errado.
export function logEvent(req, event, userId = null) {
  console.log(JSON.stringify({
    data: new Date().toISOString(), evento: event, ip: req.socket.remoteAddress, usuario: userId,
  }));
}

export function logRefusal(req, event) {
  if (!isRepeated(event, req.socket.remoteAddress)) logEvent(req, event);
}
