import type { ReactNode } from "react";

const PATHS = {
  play: <path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none" />,
  pause: <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" stroke="none" />,
  restart: <><path d="M6 5v14" /><path d="M19 5.5v13L9 12z" fill="currentColor" stroke="none" /></>,
  stop: <rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" stroke="none" />,
  record: <circle cx="12" cy="12" r="6.5" fill="currentColor" stroke="none" />,
  undo: <path d="M8 5 4 9l4 4M4 9h9a6 6 0 0 1 0 12h-2" transform="translate(0 -1.5)" />,
  redo: <path d="m16 5 4 4-4 4M20 9h-9a6 6 0 0 0 0 12h2" transform="translate(0 -1.5)" />,
  download: <path d="M12 4v11m-4.5-4L12 15.5 16.5 11M5 20h14" />,
  metronome: <><path d="M9 4h6l3.5 16h-13zM7 15h10" /><path d="m12 15 6-9" /></>,
  settings: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></>,
  voice: <path d="M2.5 13c2 0 2.4-7 4.6-7s2.4 12 4.8 12 2.6-11 4.8-11 2 5 4.8 5" />,
  send: <path d="M5 12h13m-5.5-6L18.5 12l-6 6" />,
  sound: <><path d="M4 9.5v5h3.5L12 19V5L7.5 9.5z" fill="currentColor" /><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" /></>,
  muted: <><path d="M4 9.5v5h3.5L12 19V5L7.5 9.5z" fill="currentColor" /><path d="m16 9.5 5 5m0-5-5 5" /></>,
  solo: <><path d="M4.5 15v-2.5a7.5 7.5 0 0 1 15 0V15" /><rect x="3.5" y="14" width="4" height="6" rx="1.5" fill="currentColor" /><rect x="16.5" y="14" width="4" height="6" rx="1.5" fill="currentColor" /></>,
  chevron: <path d="m6 9.5 6 6 6-6" />,
  up: <path d="M12 19V5.500m-5.5 5L12 5l5.5 5.500" />,
  down: <path d="M12 5v13.500m-5.5-5L12 19l5.5-5.500" />,
  trash: <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10.5 10.5v6M13.5 10.5v6" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  keys: <><rect x="3.5" y="5" width="17" height="14" rx="1.5" /><path d="M9.2 12v7M14.8 12v7" /><path d="M7.7 5h3v7h-3zM13.3 5h3v7h-3z" fill="currentColor" /></>,
  pluck: <path d="M5 4c6 4 11 9 15 16M5 4v16h15M9 7.2V20M13 10.8V20M16.6 15V20" />,
  synth: <path d="M3 16 8 6v10l5-10v10l5-10v10l3-6" />,
  strings: <path d="M4 20 20 4M7 3c5 1 5 5 3.5 8S13 16 21 17M15.5 6.500l2 2" />,
  bass: <><path d="M7 9.5a4.7 4.7 0 0 1 9.4 0c0 5-3.4 8.5-9.4 11" /><circle cx="8.6" cy="9.8" r="1.7" fill="currentColor" stroke="none" /><circle cx="20" cy="7.5" r="1.3" fill="currentColor" stroke="none" /><circle cx="20" cy="12" r="1.3" fill="currentColor" stroke="none" /></>,
  drums: <><ellipse cx="12" cy="8.5" rx="8" ry="3.5" /><path d="M4 8.500v7c0 2 3.6 3.5 8 3.500s8-1.5 8-3.500v-7M7 11.500v6.6M12 12v7M17 11.500v6.6" /></>,
} satisfies Record<string, ReactNode>;
export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg className="icone" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}
