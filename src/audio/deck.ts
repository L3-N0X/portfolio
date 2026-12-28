import { LOOPS, SIDE_A } from "../content.ts";
import workletUrl from "./scratch-worklet.js?url&no-inline";

/** Cutoff of the lowpass filter in Hz. */
const OPEN = 19000, MUFFLED = 650;

/** Cuts out the loop and bends its last 3 ms towards its first sample, so it repeats without a click. */
function seamless(src: Float32Array, from: number, len: number, gain: number) {
  const out = new Float32Array(len + 1);
  const fade = Math.min(len, 132), jump = src[from] - src[from + len - 1];
  for (let i = 0; i < len; i++) out[i] = (src[from + i] + jump * Math.max(0, (i - len + 1 + fade) / fade)) * gain;
  out[len] = out[0]; // The worklet reads one sample ahead.
  return out;
}

/** The sound system. Nothing is created or downloaded until the visitor turns the sound on. */
export class Deck {
  on = false;
  private ctx?: AudioContext;
  private node?: AudioWorkletNode;
  private filter?: BiquadFilterNode;
  private volume?: GainNode;
  private files = new Map<number, Promise<ArrayBuffer>>();
  private track = 0;
  private loaded = -1;
  private open = true;
  private rate = NaN;

  /**
   * Switches the sound system on, silent until the needle is down in `landing` seconds.
   * How fast the record turns, if at all, is up to setRate.
   */
  async start(landing = 0) {
    this.on = true;
    if (!this.ctx) {
      const ctx = (this.ctx = new AudioContext({ latencyHint: "playback" }));
      await ctx.audioWorklet.addModule(workletUrl);
      this.node = new AudioWorkletNode(ctx, "scratch", { numberOfInputs: 0, outputChannelCount: [2] });
      this.filter = new BiquadFilterNode(ctx, { type: "lowpass", frequency: this.open ? OPEN : MUFFLED, Q: 0.5 });
      this.node.connect(this.filter).connect((this.volume = new GainNode(ctx, { gain: 0 }))).connect(ctx.destination);
      this.volume.gain.setTargetAtTime(0.7, ctx.currentTime + landing, 0.012);
    }
    this.wake();
    this.rate = NaN;
    await this.load();
  }

  /** Cuts the sound at once, for when the page goes to the background. */
  sleep() { void this.ctx?.suspend(); }
  wake() { void this.ctx?.resume(); }

  /** Track -1 keeps the last record running. Muffled sounds as if it played next door. */
  play(track: number, muffled: boolean) {
    if (track >= 0) this.track = track;
    this.open = !muffled;
    if (this.ctx) this.filter?.frequency.setTargetAtTime(this.open ? OPEN : MUFFLED, this.ctx.currentTime, 0.3);
    if (this.on) this.load().catch((e) => console.warn("Could not load the track.", e));
  }

  setRate(rate: number) {
    const r = Math.abs(rate - 1) < 0.004 ? 1 : Math.abs(rate) < 0.004 ? 0 : Math.max(-5, Math.min(5, rate));
    if (!this.on || !this.node || r === this.rate) return;
    this.rate = r;
    this.node.port.postMessage({ rate: r });
  }

  private file(i: number) {
    let f = this.files.get(i);
    if (!f) {
      f = fetch(`${import.meta.env.BASE_URL}music/${LOOPS[SIDE_A[i].id].file}`).then((r) => {
        if (!r.ok) throw new Error(`${r.status} for ${SIDE_A[i].id}`);
        return r.arrayBuffer();
      });
      f.catch(() => this.files.delete(i));
      this.files.set(i, f);
    }
    return f;
  }

  private async load() {
    const want = this.track;
    if (!this.ctx || !this.node || want === this.loaded) return;
    const audio = await this.ctx.decodeAudioData((await this.file(want)).slice(0));
    if (want !== this.track || want === this.loaded) return;
    this.loaded = want;
    const { beats, seconds, lead, beat, gain } = LOOPS[SIDE_A[want].id];
    const from = Math.round(lead * audio.sampleRate);
    const len = Math.min(Math.round(seconds * audio.sampleRate), audio.length - from);
    const loop = [0, 1].map((c) => seamless(audio.getChannelData(c % audio.numberOfChannels), from, len, 10 ** (gain / 20)));
    const bar = (len / beats) * 4;
    this.node.port.postMessage({ loop, len, bar, beat: beat * audio.sampleRate }, loop.map((c) => c.buffer));
    if (want + 1 < SIDE_A.length) void this.file(want + 1).catch(() => {});
  }
}
