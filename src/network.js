import { isIP, isIPv4 } from 'node:net';

export function isLoopback(host) {
  return host === 'localhost' || host === '::1' || (isIPv4(host) && host.startsWith('127.'));
}

// A confirmação é um argumento, e não uma variável, para não ser herdada do terminal.
export function checkBind(host, args, lab) {
  if (isLoopback(host)) return;
  if (lab) {
    throw new Error(`HOST=${host} recusado: um servidor com falha ligada só pode escutar em localhost.`);
  }
  if (!args.includes('--allow-lan')) {
    throw new Error(
      `HOST=${host} expõe o laboratório na rede, com senhas públicas e sem criptografia.\n`
      + 'Para continuar mesmo assim, use npm start -- --allow-lan.',
    );
  }
}

// DNS rebinding depende de um nome de domínio, então endereços IP são aceitos.
export function isAllowedHost(header, boundHost) {
  const match = /^(?:\[([^\]]+)\]|([a-z0-9._-]+))(?::\d+)?$/i.exec(header ?? '');
  if (!match) return false;
  const name = (match[1] ?? match[2]).toLowerCase();
  if (match[1]) return isIP(name) === 6;
  return isIPv4(name) || name === 'localhost' || name === boundHost.toLowerCase();
}
