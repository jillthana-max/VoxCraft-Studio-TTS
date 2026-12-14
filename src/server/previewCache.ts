/**
 * Free voice previews (spec §5.4.3): each sample is synthesized once, stored server-only in
 * Storage `voice-previews/`, and shared. Concurrent misses on one object synthesize once.
 */
const SAFE = /^[a-zA-Z0-9_-]{1,128}$/;

function safe(part: string, what: string): string {
  if (typeof part !== 'string' || !SAFE.test(part)) throw new Error(`Invalid ${what} for preview path.`);
  return part;
}

export function previewObjectPath(voiceRef: string, lang: string, gender: string, ownerUid?: string): string {
  if (ownerUid !== undefined) {
    return `voice-previews/custom/${safe(ownerUid, 'owner')}/${safe(voiceRef, 'voice')}_${safe(lang, 'language')}_${safe(gender, 'gender')}_v2.wav`;
  }
  return `voice-previews/prebuilt/${safe(voiceRef, 'voice')}_${safe(lang, 'language')}_${safe(gender, 'gender')}_v2.wav`;
}

export interface PreviewDeps {
  read(path: string): Promise<Buffer | null>;
  write(path: string, wav: Buffer): Promise<void>;
  synth(voiceRef: string, text: string): Promise<{ wav: Buffer; usage: { estimatedCostThb: number } }>;
}

export interface PreviewResult {
  wav: Buffer;
  cached: boolean;
  usage?: { estimatedCostThb: number };
}

const inFlight = new Map<string, Promise<PreviewResult>>();

export function getOrCreatePreview(deps: PreviewDeps, path: string, voiceRef: string, text: string): Promise<PreviewResult> {
  const running = inFlight.get(path);
  if (running) return running;
  const work = (async (): Promise<PreviewResult> => {
    const hit = await deps.read(path);
    if (hit) return { wav: hit, cached: true };
    const { wav, usage } = await deps.synth(voiceRef, text);
    try {
      await deps.write(path, wav);
    } catch (err) {
      console.error('[previews] Could not store preview:', err instanceof Error ? err.message : err);
    }
    return { wav, cached: false, usage };
  })().finally(() => inFlight.delete(path));
  inFlight.set(path, work);
  return work;
}
