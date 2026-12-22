import type { ReactNode } from "react";

interface Props { on: boolean; onChange: (on: boolean) => void; plain?: boolean; children: ReactNode }

export function Switch({ on, onChange, plain = false, children }: Props) {
  return <button type="button" className="chave" role="switch" aria-checked={on} onClick={() => onChange(!on)}>{plain ? <span>{children}</span> : <strong>{children}</strong>}<i aria-hidden="true" /></button>;
}
