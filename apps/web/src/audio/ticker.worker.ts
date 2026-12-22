// O relógio fica em um Worker porque o navegador atrasa setInterval em abas de fundo.
let timer: ReturnType<typeof setInterval> | undefined;
self.onmessage = (event: MessageEvent<number>) => {
  clearInterval(timer);
  if (event.data > 0) timer = setInterval(() => self.postMessage(0), event.data);
};
