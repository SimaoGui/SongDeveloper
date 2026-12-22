import type { ComponentProps } from "react";

type Props = Omit<ComponentProps<"button">, "disabled" | "aria-disabled"> & { off?: boolean | undefined };

/**
 * Botão que continua com o foco quando fica indisponível.
 * Com `disabled` de verdade o navegador tira o foco, e quem usa o teclado volta para o começo da página.
 */
export function Button({ off = false, onClick, ...rest }: Props) {
  return <button type="button" {...rest} aria-disabled={off || undefined} onClick={(event) => { if (off) event.preventDefault(); else onClick?.(event); }} />;
}
