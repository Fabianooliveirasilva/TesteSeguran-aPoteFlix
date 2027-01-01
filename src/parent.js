const CHECK_MS = 500;

// Quando o processo que nos iniciou morre, o sistema nos entrega a outro pai.
// Cobre os casos em que nenhum sinal chega até aqui, como um SIGKILL no pai.
export function onParentExit(callback) {
  const parent = process.ppid;
  const timer = setInterval(() => {
    if (process.ppid === parent) return;
    clearInterval(timer);
    callback();
  }, CHECK_MS);
  timer.unref();
}
