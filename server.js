import { networkInterfaces } from 'node:os';
import { startServer } from './src/app.js';
import { HOST, PORT } from './src/config.js';
import { applyLabMode } from './src/labs.js';

let mode;
try {
  mode = applyLabMode(process.argv.slice(2), process.env);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const { server } = startServer();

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
  if (HOST === '0.0.0.0') {
    console.log(`Flix de Pote disponível na rede local, porta ${PORT}`);
    for (const url of lanUrls(PORT)) console.log(url);
    return;
  }
  console.log(`Flix de Pote disponível em http://${HOST}:${PORT}`);
});

server.on('error', (error) => {
  console.error(`Não foi possível iniciar o Flix de Pote: ${error.message}`);
  process.exitCode = 1;
});
