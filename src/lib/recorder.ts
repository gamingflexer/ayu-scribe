// Records the microphone and cuts it into short WAV chunks at natural pauses.
// Each chunk is 16 kHz mono PCM, which every speech-to-text API accepts and
// stays small (about 32 KB a second).

export type CutReason = "pause" | "soft_max" | "hard_max" | "stop";

export interface Chunk {
  index: number;
  wav: Blob;
  durationMs: number;
  speechMs: number;
  cutReason: CutReason;
  startedAtMs: number; // offset from the start of the recording
}

export interface RecorderOptions {
  onChunk: (chunk: Chunk) => void;
  onLevel?: (db: number, speaking: boolean) => void;
  onSilentTooLong?: (silent: boolean) => void;
}

const TARGET_RATE = 16000;
const MIN_CHUNK_MS = 5000; // never cut before 5 s
const SOFT_MAX_MS = 20000; // after 20 s, cut at the first short dip
const HARD_MAX_MS = 28000; // never let a chunk run past 28 s
const PAUSE_MS = 450; // quiet this long = a pause
const DIP_MS = 150; // after the soft max, a shorter dip is enough
const MIN_SPEECH_MS = 300; // chunks with less speech than this are not sent
const SILENT_WARNING_MS = 6000;

export class PauseRecorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private buffers: Float32Array[] = [];
  private chunkSamples = 0;
  private speechSamples = 0;
  private quietSamples = 0;
  private sinceVoiceSamples = 0;
  private totalSamples = 0;
  private chunkStartSample = 0;
  private index = 0;
  private noiseFloorDb = -60;
  private silentFlag = false;

  constructor(private opts: RecorderOptions) {}

  private element: MediaElementAudioSourceNode | null = null;
  private mute: GainNode | null = null;

  /** Record the microphone, or play `sample` (an <audio> element) through the same pipeline. */
  async start(sample?: HTMLAudioElement): Promise<void> {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new Ctx();
    this.node = this.ctx.createScriptProcessor(4096, 1, 1);
    this.node.onaudioprocess = (e) => this.handle(e.inputBuffer.getChannelData(0));
    // The processor must reach the destination to run; route it through a silent gain.
    this.mute = this.ctx.createGain();
    this.mute.gain.value = 0;
    this.node.connect(this.mute);
    this.mute.connect(this.ctx.destination);
    if (sample) {
      this.element = this.ctx.createMediaElementSource(sample);
      this.element.connect(this.node);
      this.element.connect(this.ctx.destination); // let the visitor hear the sample
      await sample.play();
      return;
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.source.connect(this.node);
  }

  async stop(): Promise<void> {
    if (this.chunkSamples > 0) this.cut("stop");
    this.node?.disconnect();
    this.source?.disconnect();
    this.element?.disconnect();
    this.mute?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    await this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }

  private get rate() {
    return this.ctx?.sampleRate ?? 48000;
  }

  private ms(samples: number) {
    return (samples / this.rate) * 1000;
  }

  private handle(input: Float32Array) {
    const frame = new Float32Array(input); // the browser reuses its buffer
    this.buffers.push(frame);
    this.chunkSamples += frame.length;
    this.totalSamples += frame.length;

    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    const db = 10 * Math.log10(sum / frame.length + 1e-12);

    // Track a slow noise floor so a fan or AC does not count as speech.
    if (db < this.noiseFloorDb + 6) this.noiseFloorDb = this.noiseFloorDb * 0.95 + db * 0.05;
    const speaking = db > Math.max(-50, this.noiseFloorDb + 10);

    if (speaking) {
      this.speechSamples += frame.length;
      this.quietSamples = 0;
      this.sinceVoiceSamples = 0;
    } else {
      this.quietSamples += frame.length;
      this.sinceVoiceSamples += frame.length;
    }
    this.opts.onLevel?.(db, speaking);

    const silent = this.ms(this.sinceVoiceSamples) > SILENT_WARNING_MS;
    if (silent !== this.silentFlag) {
      this.silentFlag = silent;
      this.opts.onSilentTooLong?.(silent);
    }

    const len = this.ms(this.chunkSamples);
    const quiet = this.ms(this.quietSamples);
    if (len >= HARD_MAX_MS) this.cut("hard_max");
    else if (len >= SOFT_MAX_MS && quiet >= DIP_MS) this.cut("soft_max");
    else if (len >= MIN_CHUNK_MS && quiet >= PAUSE_MS) this.cut("pause");
  }

  private cut(reason: CutReason) {
    const samples = this.chunkSamples;
    const speechMs = this.ms(this.speechSamples);
    const startedAtMs = this.ms(this.chunkStartSample);
    const merged = new Float32Array(samples);
    let off = 0;
    for (const b of this.buffers) {
      merged.set(b, off);
      off += b.length;
    }
    this.buffers = [];
    this.chunkSamples = 0;
    this.speechSamples = 0;
    this.quietSamples = 0;
    this.chunkStartSample = this.totalSamples;

    if (speechMs < MIN_SPEECH_MS) return; // pure silence: nothing to pay for
    const pcm = downsample(merged, this.rate, TARGET_RATE);
    this.opts.onChunk({
      index: this.index++,
      wav: encodeWav(pcm, TARGET_RATE),
      durationMs: (pcm.length / TARGET_RATE) * 1000,
      speechMs,
      cutReason: reason,
      startedAtMs,
    });
  }
}

export function downsample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

export function encodeWav(pcm: Float32Array, rate: number): Blob {
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + pcm.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}
