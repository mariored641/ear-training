# custom-soundfont-v1 — Generator Guide

## Quick start
1. Add your family module in `generator/instruments/<family>.py` exposing:
   ```python
   from generator.instruments import Spec
   from generator.sf3 import Patch, Sample, Zone
   from generator import dsp

   INSTRUMENTS = {
       "0:33": Spec(build=build_finger_bass, name="Finger Bass", role="bass",
                    method="waveguide + body IR", budget_kb=400),
   }
   ```
2. Build & validate your packs (safe to run concurrently with other designers):
   ```bash
   PYTHONUTF8=1 python generator/build.py --only 0:33,0:34
   ```
3. Compare against REF (dry, exact unnormalised levels):
   ```bash
   PYTHONUTF8=1 python tools/compare.py 0:33
   ```
4. Listen in a real backing track:
   ```bash
   node tools/render.mjs --lib ours --style blues_slow --bars 16 --out .work/blues.wav
   ```

## Verified FluidSynth 2.4.6 behaviors & gotchas
- **Velocity → volume curve:** SF2 concave curve, `40 * log10(vel / 127)` dB (`vel=100 → -4.1 dB`, `90 → -5.9 dB`, `64 → -11.9 dB`, `50 → -16.1 dB`, `32 → -23.9 dB`).
- **Velocity → filter (`vel_to_cutoff_cents`):** Pass **negative** cents to darken at low velocity (e.g. `cutoff_hz=8000, vel_to_cutoff_cents=-3600` drops cutoff by 3 octaves toward `vel=1`). FluidSynth 2.4.6 applies no velocity-to-filter darkening by default (`cutoff_hz=None, vel_to_cutoff_cents=0` stays constant across velocities).
- **Normalisation compensation & attenuation cap:** `sf3.py` normalises every `Sample.data` before Vorbis encoding and compensates via `initialAttenuation` (divided by FluidSynth's `0.4` EMU import factor). Keep sample peaks near `0.5..0.95` and stay within the SF2 max effective attenuation of **57.6 dB** (`1440 * 0.4` cB). If `gain_db` + `data` peak requires `< 0 dB` attenuation, `sf3.py` shifts the entire patch down uniformly and warns.
- **Vorbis loop padding:** Ogg Vorbis uses 2048-sample MDCT blocks. Keep `loop_start >= 2048` and `len(data) - loop_end >= 2048` with a smooth fade on the outer tail (`make_periodic_loop` and `make_crossfade_loop` do this automatically) — otherwise codec edge ringing causes a ~20–25 dB click at the loop wrap! Use `quality >= 5.0` for clean sustained loops.
- **Stereo detuning:** Always detune stereo pairs symmetrically (`-2.0` and `+2.0` cents, not `0` and `+4`) to keep average pitch error ≤ 2 cents.
- **One-shot drums:** Set `one_shot=True` on drum zones (unlooped, long release ignores note-off while terminating naturally at sample end).

## dsp.py cheat sheet

- `midi_to_hz(midi: float) -> float` — MIDI note (A4=69 → 440 Hz) to frequency in Hz.
- `hz_to_midi(hz: float) -> float` — Frequency in Hz to fractional MIDI note number.
- `db_to_lin(db: float | np.ndarray) -> float | np.ndarray` — Decibels to linear amplitude.
- `lin_to_db(x: float | np.ndarray, floor_db: float = -120.0) -> float | np.ndarray` — Linear amplitude to dB, clamped at `floor_db`.
- `rms(x: np.ndarray) -> float` — Root-mean-square amplitude.
- `peak_normalize(x: np.ndarray, peak: float = 0.95) -> np.ndarray` — Scale signal so `max(|x|) == peak`.
- `dc_block(x: np.ndarray, sr: int = 44100, hz: float = 20.0) -> np.ndarray` — First-order high-pass DC blocker.
- `trim_leading_silence(x: np.ndarray, thresh_db: float = -60.0, pre_ms: float = 0.2, sr: int = 44100) -> np.ndarray` — Trim leading silence to keep onset within `pre_ms`.
- `exp_decay(n: int, t60_s: float, sr: int = 44100) -> np.ndarray` — Exponential decay curve reaching −60 dB at `t60_s`.
- `exp_env(n: int, attack_s: float, decay_s: float, sr: int = 44100, floor_db: float = -60.0) -> np.ndarray` — Cosine attack + exponential decay to `floor_db`.
- `adsr(n: int, attack_s: float, decay_s: float, sustain: float, release_s: float, sr: int = 44100, exp_curve: bool = True, gate_s: float | None = None) -> np.ndarray` — ADSR envelope (`sustain` in `[0, 1]`).
- `fade_in(x: np.ndarray, ms: float, sr: int = 44100, curve: str = 'cos') -> np.ndarray` — Fade-in (`'cos'`, `'linear'`, or `'exp'`).
- `fade_out(x: np.ndarray, ms: float, sr: int = 44100, curve: str = 'cos') -> np.ndarray` — Fade-out ending at exact zero.
- `apply_fades(x: np.ndarray, in_ms: float = 0.0, out_ms: float = 10.0, sr: int = 44100, curve: str = 'cos') -> np.ndarray` — Apply both fade-in and fade-out in ms.
- `oversample_shaper(x: np.ndarray, fn: Callable[[np.ndarray], np.ndarray], factor: int = 4) -> np.ndarray` — Polyphase oversampled nonlinear waveshaper with decimation.
- `soft_clip(x: np.ndarray, drive: float = 1.0, asym: float = 0.0, oversample: int = 4) -> np.ndarray` — Anti-aliased `tanh` soft clipper with optional even-harmonic asymmetry.
- `tube_drive(x: np.ndarray, drive: float = 2.0, bias: float = 0.15, oversample: int = 4) -> np.ndarray` — Anti-aliased asymmetric tube-style overdrive (DC-neutral).
- `biquad_coeffs(kind: str, hz: float, sr: int = 44100, q: float = 0.7071, gain_db: float = 0.0) -> tuple[np.ndarray, np.ndarray]` — RBJ biquad `(b, a)` for `'lp'|'hp'|'bp'|'notch'|'peak'|'lowshelf'|'highshelf'|'allpass'`.
- `biquad(x: np.ndarray, kind: str, hz: float, sr: int = 44100, q: float = 0.7071, gain_db: float = 0.0, zero_phase: bool = False) -> np.ndarray` — Filter with RBJ biquad (`lfilter` or zero-phase `filtfilt`).
- `lowpass(x: np.ndarray, hz: float, sr: int = 44100, order: int = 2, q: float | None = None) -> np.ndarray` — Butterworth SOS (or resonant biquad when `q` is set) low-pass filter.
- `highpass(x: np.ndarray, hz: float, sr: int = 44100, order: int = 2, q: float | None = None) -> np.ndarray` — Butterworth SOS (or resonant biquad when `q` is set) high-pass filter.
- `bandpass(x: np.ndarray, lo_hz: float, hi_hz: float, sr: int = 44100, order: int = 2) -> np.ndarray` — Butterworth SOS band-pass filter.
- `eq_zero_phase(x: np.ndarray, points: Sequence[tuple[float, float]], sr: int = 44100) -> np.ndarray` — Zero-phase FFT EQ interpolated in log-Hz / dB from `(hz, db)` points.
- `eq_minimum_phase(x: np.ndarray, points: Sequence[tuple[float, float]], sr: int = 44100, n_taps: int = 513) -> np.ndarray` — Causal minimum-phase FIR EQ from `(hz, db)` points (no attack pre-ringing).
- `white_noise(n: int, rng: np.random.Generator | None = None) -> np.ndarray` — Deterministic unit-variance Gaussian white noise.
- `pink_noise(n: int, rng: np.random.Generator | None = None) -> np.ndarray` — Deterministic 1/f pink noise normalised to unit RMS.
- `band_noise(n: int, lo_hz: float, hi_hz: float, sr: int = 44100, rng: np.random.Generator | None = None, slope_db_oct: float = 0.0) -> np.ndarray` — Band-limited shaped noise with optional spectral slope (dB/oct), unit RMS.
- `stiff_partials(f0: float, n_partials: int, B: float = 0.0, sr: int = 44100) -> np.ndarray` — Fletcher stiff-string partial frequencies `k*f0*sqrt(1 + B*k^2)`, anti-aliased `< 0.45*sr`.
- `additive(freqs, amps, decays_s, n: int, sr: int = 44100, phases=None, attack_s=0.001, pitch_env=None) -> np.ndarray` — Vectorised additive synth with per-partial T60 decay (`<=0` = steady) and anti-aliasing.
- `modal_bank(excitation: np.ndarray, freqs, t60s, gains, sr: int = 44100) -> np.ndarray` — Parallel 2-pole resonant modal filter bank driven by `excitation`.
- `waveguide_string(f0: float, n: int, sr: int = 44100, *, t60_s: float = 3.0, brightness: float = 0.5, pick_pos: float = 0.2, stiffness: float = 0.0, excitation=None, rng=None) -> np.ndarray` — Fast block-`lfilter` fractional-delay Karplus-Strong / waveguide string (< 0.1 cent pitch accuracy).
- `body_ir(modes: Sequence[tuple[float, float, float]], sr: int = 44100, dur_s: float = 0.15, direct: float = 0.5) -> np.ndarray` — Synthetic acoustic body IR from `(hz, q, gain_db)` modes + dry `direct` impulse.
- `convolve_body(x: np.ndarray, ir: np.ndarray, mix: float = 1.0, preserve_rms: bool = True) -> np.ndarray` — FFT convolution with a body IR and optional RMS preservation.
- `find_zero_crossing(x: np.ndarray, target: int, search_radius: int = 512, rising: bool = True) -> int` — Index of nearest rising (or falling) zero-crossing to `target`.
- `make_periodic_loop(freqs, amps, sr: int = 44100, loop_s: float = 1.0, f0: float | None = None, phases=None, pad_before: int = 2048, pad_after: int = 2048) -> tuple[np.ndarray, tuple[int, int]]` — Quantised-periodic seamless loop with Vorbis-safe outer padding.
- `make_crossfade_loop(x: np.ndarray, loop_start: int, loop_end: int, xfade: int | None = None, align_period_hz: float | None = None, sr: int = 44100, equal_power: bool = True, post_margin: int = 2048) -> tuple[np.ndarray, tuple[int, int]]` — Phase-aligned equal-power/correlation-aware crossfade loop with wrapped Vorbis-safe tail.
- `loop_quality(x: np.ndarray, loop: tuple[int, int], sr: int = 44100) -> dict` — Returns `{step_db, slope_db, rms_diff_db, click_db, ok}` on the wrapped loop seam.
- `resample(x: np.ndarray, src_sr: int, dst_sr: int) -> np.ndarray` — Rational polyphase resampling from `src_sr` to `dst_sr`.
- `k_weighted_loudness(x: np.ndarray, sr: int = 44100) -> float` — ITU-R BS.1770-4 K-weighted loudness (LUFS) for mono or stereo.
- `measure_f0_hz(x: np.ndarray, sr: int = 44100, expected_hz: float | None = None, fmin: float = 25.0, fmax: float = 4500.0) -> float | None` — FFT-accelerated YIN f0 estimator with parabolic lag refinement.
- `measure_f0_cents(x: np.ndarray, expected_hz: float, sr: int = 44100) -> float | None` — Pitch error in cents relative to `expected_hz`.
