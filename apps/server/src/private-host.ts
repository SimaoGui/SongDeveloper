// O Vite também lê este arquivo ao abrir, então ele não importa nada.

/**
 * Endereço do Tailscale pelo qual o celular da pessoa entra, tirado de SONGDEV_PRIVATE_HOST.
 * Só vale um nome completo .ts.net: esse domínio é do Tailscale, então ninguém de fora consegue
 * apontá-lo para cá, e ele só abre nos aparelhos da rede da pessoa.
 */
export function privateHost(env: Record<string, string | undefined>): string | undefined {
  const typed = env.SONGDEV_PRIVATE_HOST?.trim();
  if (!typed) return undefined;
  // Quem copia do terminal ou do navegador traz junto o https:// e a barra do fim.
  const url = URL.parse(typed.includes("://") ? typed : `https://${typed}`);
  if (!url || !/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(url.hostname)) {
    throw new Error(`SONGDEV_PRIVATE_HOST precisa ser o endereço que o Tailscale mostra, como meu-pc.exemplo.ts.net, e está como "${typed}".`);
  }
  return url.hostname;
}
