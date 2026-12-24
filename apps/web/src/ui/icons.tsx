/** Desenhos de 24 × 24, todos em linha. */
const PATHS = {
  restart: "M6 5v14M19 6l-9 6 9 6z",
  play: "M8 5.500v13l10.500-6.500z",
  pause: "M8 6h2.500v12H8zM13.500 6H16v12h-2.500z",
  stop: "M7 7h10v10H7z",
  record: "M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z",
  metronome: "M9 3h6l4 18H5zM7 14h10M12 14l6-9",
  undo: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  redo: "M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3",
  download: "M12 4v11M7 11l5 5 5-5M5 20h14",
  open: "M4 19V6h6l2 2.500h8V19z",
  settings: "M4 8h9M19 8h1M4 16h1M11 16h9M16 5.500v5M8 13.500v5",
  down: "M6 9l6 6 6-6",
  next: "M9 6l6 6-6 6",
  go: "M5 12h14M13 6l6 6-6 6",
  back: "M19 12H5M11 6l-6 6 6 6",
  raise: "M12 19V5M6 11l6-6 6 6",
  lower: "M12 5v14M6 13l6 6 6-6",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
  close: "M6 6l12 12M18 6L6 18",
  check: "M5 12.500l4.500 4.500L19 7.500",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  repeat: "M4 12v-2a4 4 0 0 1 4-4h12M17 3l3 3-3 3M20 12v2a4 4 0 0 1-4 4H4M7 21l-3-3 3-3",
  sections: "M3 8h4.500v8H3zM10.500 8H21v8H10.500z",
  warning: "M12 8v5M12 16.500v.1M12 3l10 18H2z",
  mic: "M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3",
  solo: "M4 15v-2a8 8 0 0 1 16 0v2M4 15h3v5H5a1 1 0 0 1-1-1zM20 15h-3v5h2a1 1 0 0 0 1-1z",
  sound: "M4 9.500h3.500L12 5.500v13l-4.500-4H4zM15.500 9.500a4 4 0 0 1 0 5M18 7a7.500 7.500 0 0 1 0 10",
  muted: "M4 9.500h3.500L12 5.500v13l-4.500-4H4zM16 9.500l5 5M21 9.500l-5 5",
  piano: "M4 5h16v14H4zM9.300 5v8M14.700 5v8M9.300 13v6M14.700 13v6",
  electric_piano: "M3 8h18v9H3zM8 8v5M12 8v5M16 8v5",
  organ: "M5 20V9M9.500 20V5M14.500 20V5M19 20V9M3 20h18",
  pluck: "M20 4l-7 7M13.500 9A4.500 4.500 0 0 0 8 11.500a3 3 0 0 1-2 1.500 4 4 0 1 0 5 5 3 3 0 0 1 1.500-2A4.500 4.500 0 0 0 15 10.500zM10 14v.1",
  synth_lead: "M3 15l4-7v7l4-7v7l4-7v7l4-7v7",
  synth_pad: "M3 9c3-3 6-3 9 0s6 3 9 0M3 15c3-3 6-3 9 0s6 3 9 0",
  strings: "M7 4v16M11 4v16M15 4v16M19 4v16M4 15l17-5",
  voices: "M8 5a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5zM16 5a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5zM3 19c0-3.500 2-6 5-6s5 2.500 5 6M14.500 13.200c.500-.130 1-.2 1.500-.2 3 0 5 2.500 5 6",
  flute: "M3.500 17.500L18 3l3 3L6.500 20.500zM11 13v.1M13.500 10.500v.1M16 8v.1",
  saxophone: "M3.500 5.500L8 3.500l3 9.500a2.500 2.500 0 0 0 4.800-.8L16 9l-2-1.500 7-2-1 7a7 7 0 0 1-13.300 2.500L4.500 7",
  brass: "M3 12h12l6-5v10l-6-5M6 12v3.500a2 2 0 0 0 2 2h3a2 2 0 0 0 2-2V12M8 9v3M10.500 9v3",
  woodwinds: "M12 3v14M9 21l1.500-4h3L15 21zM10.500 3h3M12 7h2.500M12 10.500h2.500M12 14h2.500",
  bass_synth: "M3 12h3V6h6v12h6v-6h3",
  bass_electric: "M6 9.500a4 4 0 1 1 8 0c0 5-3 8-8 10.500M18.500 8v.1M18.500 13v.1",
  drum_kit: "M4 9c0-2 3.600-3 8-3s8 1 8 3-3.600 3-8 3-8-1-8-3zM4 9v7c0 2 3.600 3 8 3s8-1 8-3V9",
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name, filled = false }: { name: IconName; filled?: boolean }) {
  return <svg className="ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={PATHS[name]} fill={filled ? "currentColor" : undefined} /></svg>;
}

/** A onda da voz: a marca do app e o botão Cantar. */
export function VoiceIcon({ wide = false }: { wide?: boolean }) {
  return <svg className="ic" style={wide ? { width: 30 } : undefined} viewBox="0 0 28 20" aria-hidden="true" focusable="false"><path d="M2 11c2.500 0 3-8 6-8s3 14 6 14 3.500-11 6-11 2.500 5 6 5" /></svg>;
}
