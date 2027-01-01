import { networkInterfaces } from 'node:os';
import { startServer } from './src/app.js';
import { HOST, PORT, databasePath } from './src/config.js';
import { applyLabMode } from './src/labs.js';
import { onParentExit } from './src/parent.js';
import { checkBind, isLoopback } from './src/network.js';

let mode;
try {
  const args = process.argv.slice(2);
  mode = applyLabMode(args, process.env);
  checkBind(HOST, args, mode.lab);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

if (!isLoopback(HOST)) {
  console.warn('ATENÇÃO: laboratório exposto na rede, com senhas públicas e sem criptografia.');
}

// Um servidor com falha ligada não pode continuar ativo sem ninguém saber.
if (mode.lab) onParentExit(() => process.exit(1));

let server;
try {
  ({ server } = startServer({ dbPath: databasePath(mode.lab) }));
} catch (error) {
  console.error(`Não foi possível iniciar o Flix de Pote: ${error.message}`);
  process.exit(1);
}

function printMode() {
  if (mode.ignored.length > 0) {
    console.warn(`Variáveis ignoradas: ${mode.ignored.join(', ')}. Use npm run start:<exercício>.`);
  }
  console.log(mode.lab
    ? `ATENÇÃO: Falha ligada neste servidor: ${mode.lab}`
    : 'Modo seguro: nenhuma falha de laboratório ligada.');
}

function lanUrls(port) {
  const urls = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== 'IPv4') continue;
      urls.push(`http://${entry.address}:${port}`);
    }
  }
  return urls;
}

server.on('listening', () => {
  printMode();
  if (HOST === '0.0.0.0' || HOST === '::') {
    console.log(`Flix de Pote disponível na rede local, porta ${PORT}`);
    for (const url of lanUrls(PORT)) console.log(url);
    return;
  }
  console.log(`Flix de Pote disponível em http://${HOST.includes(':') ? `[${HOST}]` : HOST}:${PORT}`);
});

server.on('error', (error) => {
  console.error(`Não foi possível iniciar o Flix de Pote: ${error.message}`);
  process.exitCode = 1;
});
