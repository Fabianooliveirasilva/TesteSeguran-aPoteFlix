import { spawn } from 'node:child_process';
import { LAB_FLAGS, LAB_USAGE } from '../src/labs.js';
import { onParentExit } from '../src/parent.js';

const lab = process.argv[2];
if (!lab || !Object.hasOwn(LAB_FLAGS, lab)) {
  console.error(LAB_USAGE);
  process.exit(1);
}

const child = spawn(
  process.execPath,
  ['--disable-warning=ExperimentalWarning', 'server.js', `--lab=${lab}`],
  { stdio: 'inherit' },
);

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
for (const name of SIGNALS) process.on(name, () => child.kill(name));
onParentExit(() => child.kill('SIGTERM'));

child.on('exit', (code, signal) => {
  if (signal) {
    for (const name of SIGNALS) process.removeAllListeners(name);
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
