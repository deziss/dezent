/* Runs beside the page: brings the microphone to 16,000 samples a second, whatever the machine's own rate is. A file of
   its own, because the page's rules let no script run that isn't the server's. */
const RATE = 16000;
const MOMENT = 640; // samples: 40 ms
registerProcessor('ear', class extends AudioWorkletProcessor {
  constructor() { super(); this.out = new Int16Array(MOMENT); this.n = 0; this.at = 0; this.sum = 0; this.count = 0; }
  process([[sound]]) {
    for (const s of sound ?? []) {
      this.sum += s; this.count++; this.at += RATE / sampleRate;
      if (this.at < 1) continue;
      this.at -= 1;
      this.out[this.n++] = Math.max(-1, Math.min(1, this.sum / this.count)) * 32767;
      this.sum = this.count = 0;
      if (this.n === MOMENT) { this.port.postMessage(this.out.slice().buffer); this.n = 0; }
    }
    return true;
  }
});
