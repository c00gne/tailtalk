// Noise gate: silences the mic when it is quieter than the threshold.
class Gate extends AudioWorkletProcessor {
  constructor() {
    super();
    this.threshold = -55; // dBFS; -100 turns the gate off
    this.gain = 0;
    this.hold = 0;
    this.frames = 0;
    this.peak = -100;
    this.port.onmessage = (e) => { this.threshold = e.data; };
  }

  process([input], [output]) {
    const mic = input[0];
    if (!mic) return true;
    let sum = 0;
    for (const s of mic) sum += s * s;
    const db = Math.max(-100, 10 * Math.log10(sum / mic.length + 1e-10));

    if (this.threshold <= -100 || db >= this.threshold) this.hold = sampleRate * 0.25;
    else this.hold -= mic.length;
    const target = this.hold > 0 ? 1 : 0;
    // Fast attack (5 ms) so words are not clipped, slower release (60 ms) to avoid clicks.
    const k = 1 - Math.exp(-1 / (sampleRate * (target ? 0.005 : 0.06)));
    for (let i = 0; i < mic.length; i++) {
      this.gain += (target - this.gain) * k;
      for (const channel of output) channel[i] = mic[i] * this.gain;
    }

    this.peak = Math.max(this.peak, db);
    if (++this.frames === 20) { // level meter, about 18 times a second
      this.port.postMessage(this.peak);
      this.frames = 0;
      this.peak = -100;
    }
    return true;
  }
}
registerProcessor('gate', Gate);
