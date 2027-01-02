// Stack only during the shutter delay. Keep subpixel intensity differences
// until the final stretch, independently of the live preview's red gain.
export function nightStack(width, height) {
  const sums = new Uint32Array(width * height);
  let count = 0;
  function add(data) {
    for (let i = 0, p = 0; i < sums.length; i++, p += 4) {
      sums[i] += 77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2];
    }
    count++;
  }

  function compose(data) {
    if (!count) return;
    const histogram = new Uint32Array(256);
    const divisor = count * 256;
    for (const sum of sums) histogram[Math.round(sum / divisor)]++;
    let background = 0;
    for (let n = 0; background < 255; background++) {
      n += histogram[background];
      if (n >= sums.length / 2) break;
    }
    // Compress highlights and reserve contrast for faint sources just above sky.
    const curve = new Uint8Array(1021);
    for (let i = 0; i < curve.length; i++) {
      const luma = i / 4;
      const signal = Math.max(0, luma - background - 1);
      curve[i] = Math.min(245, 6 + luma * .28 + 230 * signal / (signal + 6));
    }
    for (let i = 0, p = 0; i < sums.length; i++, p += 4) {
      const red = curve[Math.round(sums[i] * 4 / divisor)];
      sums[i] = red;
      data[p] = red;
      data[p + 1] = data[p + 2] = 0;
      data[p + 3] = 255;
    }
    // A small symmetric halo helps isolated light points survive JPEG subsampling.
    for (let i = 2 * width + 2; i < sums.length - 2 * width - 2; i++) {
      const peak = sums[i];
      if (peak < 80 || i % width < 2 || i % width >= width - 2 ||
          peak <= sums[i - 1] || peak < sums[i + 1] || peak <= sums[i - width] || peak < sums[i + width]) continue;
      for (let y = -2; y <= 2; y++) {
        for (let x = -2; x <= 2; x++) {
          const pixel = (i + y * width + x) * 4;
          const weight = Math.max(0, 1 - .13 * (x * x + y * y));
          data[pixel] = Math.max(data[pixel], peak * weight);
        }
      }
    }
  }
  return { add, compose, get count() { return count; } };
}
