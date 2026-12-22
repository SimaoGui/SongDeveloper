// Fica em public/ porque audioWorklet.addModule precisa de um arquivo servido como está.
// Cada mensagem leva o número do quadro da primeira amostra: é o que alinha a gravação ao loop.
const TAMANHO = 1024;

class Captura extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bloco = new Float32Array(TAMANHO);
    this.cheio = 0;
    this.quadro = 0;
    this.ligado = true;
    // Sem isto o navegador mantém o processador vivo mesmo com o microfone fechado.
    this.port.onmessage = () => { this.ligado = false; };
  }

  process([entrada]) {
    const canais = entrada && entrada.length > 0 ? entrada : null;
    const total = canais ? canais[0].length : 128;
    for (let i = 0; i < total; i++) {
      if (this.cheio === 0) this.quadro = currentFrame + i;
      let soma = 0;
      if (canais) for (const canal of canais) soma += canal[i];
      this.bloco[this.cheio++] = canais ? soma / canais.length : 0;
      if (this.cheio === TAMANHO) {
        this.port.postMessage({ quadro: this.quadro, amostras: this.bloco }, [this.bloco.buffer]);
        this.bloco = new Float32Array(TAMANHO);
        this.cheio = 0;
      }
    }
    return this.ligado;
  }
}

registerProcessor("captura", Captura);
