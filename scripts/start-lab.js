import { spawn } from 'node:child_process';
import { LAB_FLAGS, LAB_USAGE } from '../src/labs.js';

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

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
