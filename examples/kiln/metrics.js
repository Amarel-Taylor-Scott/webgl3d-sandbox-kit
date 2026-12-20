// Opaque, display-referred 8-bit RGBA from WebGL. Ignore alpha.
export function rgbError(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) ||
      a.length !== b.length || !a.length || a.length % 4) throw Error("Expected matching RGBA8 frames");
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  }
  return sum / (a.length / 4 * 3);
}

export function summarize(frames) {
  if (frames.length !== 240) throw Error("Expected a complete orbit");
  const errors = {128: 0, 256: 0, 512: 0};
  for (let i = 0; i < frames.length; i++) {
    const row = frames[i];
    if (row.index !== i) throw Error("Frame sequence changed");
    for (const size of Object.keys(errors)) {
      const err = row[size];
      if (!Number.isFinite(err) || err < 0 || err > 255) throw Error("Invalid RGB error");
      errors[size] += err;
    }
  }
  for (const size of Object.keys(errors)) errors[size] /= frames.length;
  // One-sided non-inferiority. A better result also passes the numeric check.
  const cutoff = errors[512] * 1.05;
  const candidates = [128,256,512].filter(n => errors[n] <= cutoff);
  return { errors, cutoff, candidates, needsVisualReview: true };
}
