const FADE = 3; // seconds

/*
 * Matching the tempo of two tracks must not change their pitch. So each voice reads its loop
 * at the original speed, and whenever that has drifted too far from the beat it jumps to the
 * most similar spot near the beat, hidden in a short crossfade.
 */
const DRIFT = 0.004, REACH = 0.012, SPLICE = 0.018; // seconds
const ROUGH = 8; // samples per step of the first, coarse search

const wrap = (x, len) => (x >= len ? x - len : x < 0 ? x + len : x);

/* Plays loops at any speed, forwards or backwards, like records under a hand. */
class Scratch extends AudioWorkletProcessor {
  constructor() {
    super();
    // The last voice is the current track, the ones before it are fading out.
    this.voices = [];
    this.fade = 0; // change of `mix` per sample
    this.beat = this.from = 1; // samples per beat, shared by every voice
    this.rate = this.target = 0;
    this.pop = 0;
    this.port.onmessage = ({ data }) => {
      if (data.loop) this.add(data);
      else if (data.rate !== undefined) this.target = data.rate;
    };
  }
  add({ loop, len, bar, beat }) {
    const [l, r] = loop;
    // A small mono copy to find similar spots with.
    const rough = new Float32Array(Math.floor(len / ROUGH));
    for (let i = 0; i < rough.length; i++) for (let k = 0; k < ROUGH; k++) rough[i] += l[i * ROUGH + k] + r[i * ROUGH + k];
    // pos: where the beat is. head: what is heard. tail: what was heard before the last jump, fading out.
    const v = { l, r, rough, len, bar, start: beat, pos: 0, head: 0, tail: 0, splice: 1, curve: 0, mix: 1 };
    const old = this.voices.reduce((a, b) => (a && a.mix > b.mix ? a : b), null);
    if (old) {
      // Beatmatch: come in at the same point of the bar the old track is at.
      const bars = (old.pos - old.start) / old.bar;
      v.pos = (v.start + (bars - Math.floor(bars)) * v.bar) % len;
      v.mix = 0;
      this.from = this.beat;
    } else this.beat = this.from = bar / 4;
    v.head = v.pos;
    this.fade = 1 / (sampleRate * FADE);
    this.voices.push(v);
    // Skipping through tracks quickly: let go of whatever is hardly audible.
    if (this.voices.length > 4) this.voices.splice(this.voices.indexOf(this.voices.slice(0, -1).reduce((a, b) => (a.mix < b.mix ? a : b))), 1);
  }
  /** Jumps back to the beat, or as near to it as the sound carries on smoothly. */
  jump(v, drift) {
    const { l, r, rough, len } = v, n = rough.length;
    const here = Math.floor(v.head), beat = Math.floor(v.pos + Math.sign(drift) * sampleRate * DRIFT); // it drifts on, so aim a bit ahead
    // How alike the sound is around two spots, from -1 to 1.
    const alike = (at, a, b, size, half, step) => {
      let ab = 0, aa = 1e-9, bb = 1e-9;
      for (let i = -half; i < half; i += step) {
        const x = at((((a + i) % size) + size) % size), y = at((((b + i) % size) + size) % size);
        ab += x * y; aa += x * x; bb += y * y;
      }
      return ab / Math.sqrt(aa * bb);
    };
    const coarse = (i) => rough[i], fine = (i) => l[i] + r[i];
    const a = Math.round(here / ROUGH), b = Math.round(beat / ROUGH), reach = Math.round((sampleRate * REACH) / ROUGH);
    let best = 0, score = -2;
    for (let d = -reach; d <= reach; d++) {
      // Among equals, the spot nearest to the beat wins.
      const s = alike(coarse, a, b + d, n, 128, 1) - 0.1 * (d / reach) ** 2;
      if (s > score) { score = s; best = d; }
    }
    const around = beat + best * ROUGH;
    let to = around;
    score = -2;
    for (let d = -ROUGH; d <= ROUGH; d++) {
      const s = alike(fine, here, around + d, len, 512, 2);
      if (s > score) { score = s; to = around + d; }
    }
    v.tail = v.head;
    v.head = wrap(to + v.head - here, len);
    v.splice = 0;
    v.curve = Math.max(0, Math.min(1, score)); // alike sounds add up, others need more level
  }
  process(_, [out]) {
    const L = out[0], R = out[1] || out[0];
    const slew = 1 - Math.exp(-1 / (sampleRate * 0.018));
    for (const v of this.voices) {
      let drift = v.pos - v.head;
      drift -= Math.round(drift / v.len) * v.len;
      if (v.splice >= 1 && Math.abs(drift) > sampleRate * DRIFT) this.jump(v, drift);
    }
    const step = 1 / (sampleRate * SPLICE);
    for (let i = 0; i < L.length; i++) {
      this.rate += (this.target - this.rate) * slew;
      if (Math.abs(this.target - this.rate) < 1e-4) this.rate = this.target;
      // Real cartridges go quiet when the record stops.
      const gain = Math.min(1, Math.abs(this.rate) * 2.5);
      const now = this.voices[this.voices.length - 1];
      let l = 0, r = 0, power = 0, done = false;
      if (now) {
        // The tempo glides from the old track to the new one, so the beats stay locked all the way.
        now.mix = Math.min(1, now.mix + this.fade);
        this.beat = this.from + (now.bar / 4 - this.from) * now.mix;
      }
      for (const v of this.voices) {
        if (v !== now && (v.mix -= this.fade) <= 0) { done = true; continue; }
        const g = Math.sin(v.mix * Math.PI * 0.5);
        power += g * g;
        const k = Math.floor(v.head), f = v.head - k;
        let a = v.l[k] + (v.l[k + 1] - v.l[k]) * f, b = v.r[k] + (v.r[k + 1] - v.r[k]) * f;
        if (v.splice < 1) {
          const s = 0.5 - 0.5 * Math.cos(Math.PI * v.splice), j = Math.floor(v.tail), e = v.tail - j;
          const level = g / Math.sqrt(s * s + (1 - s) * (1 - s) + 2 * s * (1 - s) * v.curve);
          a = (a * s + (v.l[j] + (v.l[j + 1] - v.l[j]) * e) * (1 - s)) * level;
          b = (b * s + (v.r[j] + (v.r[j + 1] - v.r[j]) * e) * (1 - s)) * level;
          v.tail = wrap(v.tail + this.rate, v.len);
          v.splice += step;
        } else { a *= g; b *= g; }
        l += a;
        r += b;
        v.head = wrap(v.head + this.rate, v.len);
        v.pos = wrap(v.pos + (this.rate * v.bar) / 4 / this.beat, v.len);
      }
      if (done) this.voices = this.voices.filter((v) => v === now || v.mix > 0);
      if (Math.random() < 0.00005 * Math.abs(this.rate)) this.pop = (Math.random() - 0.5) * 0.05;
      this.pop *= 0.86;
      // Always equally loud, however many tracks are fading at once.
      const level = 1 / Math.sqrt(power || 1);
      L[i] = (l * level + this.pop) * gain;
      if (R !== L) R[i] = (r * level + this.pop) * gain;
    }
    return true;
  }
}
registerProcessor("scratch", Scratch);
