/**
 * Procedural Web Audio foley synthesizer. Zero downloaded audio assets.
 */

export function createAudioFoley3D(masterGainValue = 0.22) {
  let ctx = null;
  let masterGain = null;
  let muted = false;
  let unlocked = false;

  function ensureContext() {
    if (muted || unlocked) return ctx;
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    try {
      ctx = new AudioCtor();
      masterGain = ctx.createGain();
      masterGain.gain.value = Math.max(0, Math.min(0.8, Number(masterGainValue)));
      masterGain.connect(ctx.destination);
      unlocked = true;
    } catch {
      return null;
    }
    return ctx;
  }

  function playTone(freqStart, freqEnd, durationSec, type = "triangle", gainPeak = 0.2) {
    if (muted || !ctx || !masterGain || ctx.state !== "running") return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + durationSec);
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(env);
    env.connect(masterGain);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  return {
    unlock() {
      const c = ensureContext();
      if (c && c.state === "suspended") {
        c.resume().catch(() => {});
      }
    },
    toggleMute() {
      muted = !muted;
      if (masterGain && ctx) {
        masterGain.gain.setTargetAtTime(muted ? 0 : Math.max(0, Number(masterGainValue)), ctx.currentTime, 0.03);
      }
      return muted;
    },
    isMuted() {
      return muted;
    },
    onEvent(eventName) {
      if (eventName === "jump") playTone(180, 340, 0.14, "sine", 0.22);
      else if (eventName === "land") playTone(125, 52, 0.11, "triangle", 0.24);
      else if (eventName === "cell_removed") playTone(280, 95, 0.09, "square", 0.12);
      else if (eventName === "cell_placed") playTone(240, 420, 0.08, "triangle", 0.16);
      else if (eventName === "mode_switch") playTone(320, 520, 0.18, "sine", 0.16);
    },
  };
}
