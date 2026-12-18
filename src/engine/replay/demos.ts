import latentSpace from '../demos/latent-space.jsonc?raw';
import concurrency from '../demos/concurrency.jsonc?raw';
import { parseReplay, type Replay } from './format';

const files: Record<string, string> = {
  'latent-space': latentSpace,
  concurrency,
};
const parsed = new Map<string, Replay>();

export function demo(demoId: string): Replay {
  let replay = parsed.get(demoId);
  if (!replay) {
    const text = files[demoId];
    if (!text) throw new Error('DEMO_NOT_FOUND');
    replay = parseReplay(text);
    parsed.set(demoId, replay);
  }
  return replay;
}
export function demos() {
  return Object.keys(files).map((demoId) => ({
    demoId,
    title: demo(demoId).title,
  }));
}
