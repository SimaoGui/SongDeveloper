import { renderSound, type Sound } from "./tones.ts";

self.onmessage = ({ data }: MessageEvent<Sound>) => {
  const samples = renderSound(data);
  self.postMessage({ sound: data, samples }, { transfer: [samples.buffer] });
};
