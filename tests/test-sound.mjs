export function sound() {
  const rate = 16000;
  const frames = rate * 3;
  const data = Buffer.alloc(44 + frames * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(frames * 2, 40);
  let seed = 1;
  for (let n = 0; n < frames; n++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const t = n / rate;
    const elapsed = t < 1 ? t - 0.4 : t - 1;
    const volume = elapsed < 0 ? 0 : Math.exp(-elapsed * 7);
    data.writeInt16LE((seed / 4294967296 - 0.5) * volume * 10000, 44 + n * 2);
  }
  return { name: "tray.wav", mimeType: "audio/wav", buffer: data };
}
