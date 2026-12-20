#!/usr/bin/env python3
"""
Multi-voice choral & rhythmic chanting synthesizer for Nasdaqia Tactics Online.

Synthesizes realistic stacked vocal ensembles (Bass, Baritone, Tenor, Alto, Soprano)
using:
  - Soft LF-inspired additive/filtered glottal pulse excitation + aspiration breath
  - Per-voice delayed vibrato, slow pitch drift, micro-detune, and onset humanization
  - Register-tuned vocal-tract formant filter banks (F1-F5 including singer's formant)
    for vowels 'ah', 'oh', 'oo', 'eh', 'ih', and nasal hum 'm'
  - Consonant/plosive/fricative/nasal attack & coda articulation for epic Latin-style
    rhythmic chanting (e.g., "NAS-DA-QI-A", "DE-US", "BEL-LUM", "FOR-GE", "AU-RUM")
  - Stereo cathedral/hall impulse-response convolution reverb via scipy.signal.fftconvolve

Designed to layer seamlessly with FluidSynth GM Choir Aahs (52) / Voice Oohs (53).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Sequence

import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt

SR = 44100


# ---------------------------------------------------------------------------
# Formant Tables: (F1, F2, F3, F4, F5), bandwidths, and relative gains
# Base values are tenor/adult male; register scaling adjusts formant positions.
# F4/F5 include the ~2.8-3.4 kHz "singer's formant" for orchestral projection.
# ---------------------------------------------------------------------------

FORMANTS_BASE: dict[str, tuple[list[float], list[float], list[float]]] = {
    "ah": ([710, 1180, 2550, 3200, 3950], [75, 95, 130, 170, 220], [1.00, 0.56, 0.28, 0.20, 0.08]),
    "oh": ([460, 820, 2450, 3150, 3900], [60, 80, 125, 165, 220], [1.00, 0.42, 0.16, 0.15, 0.06]),
    "oo": ([320, 660, 2320, 3050, 3850], [50, 75, 120, 165, 220], [1.00, 0.26, 0.10, 0.10, 0.04]),
    "eh": ([560, 1780, 2580, 3250, 4000], [65, 105, 135, 175, 230], [0.95, 0.58, 0.25, 0.18, 0.07]),
    "ih": ([310, 2150, 2860, 3450, 4150], [55, 110, 150, 185, 235], [0.90, 0.42, 0.24, 0.16, 0.06]),
    "m":  ([260, 1150, 2250, 3100, 3900], [80, 140, 180, 210, 250], [0.90, 0.14, 0.06, 0.04, 0.02]),
}

# Register profiles: formant scale factor, default voice count, vibrato Hz, breathiness, pan spread
REGISTER_PROFILES: dict[str, dict[str, float]] = {
    "bass":     {"fscale": 0.90, "vib_rate": 4.9, "vib_depth_cents": 12.0, "breath": 0.045, "bright": 0.85, "pan_center": -0.35, "pan_spread": 0.35},
    "baritone": {"fscale": 0.96, "vib_rate": 5.2, "vib_depth_cents": 14.0, "breath": 0.050, "bright": 0.95, "pan_center": -0.12, "pan_spread": 0.42},
    "tenor":    {"fscale": 1.02, "vib_rate": 5.5, "vib_depth_cents": 16.0, "breath": 0.055, "bright": 1.05, "pan_center":  0.14, "pan_spread": 0.42},
    "alto":     {"fscale": 1.13, "vib_rate": 5.7, "vib_depth_cents": 17.0, "breath": 0.070, "bright": 1.00, "pan_center":  0.34, "pan_spread": 0.40},
    "soprano":  {"fscale": 1.24, "vib_rate": 6.0, "vib_depth_cents": 19.0, "breath": 0.085, "bright": 1.10, "pan_center":  0.00, "pan_spread": 0.65},
}


def midi_to_hz(note: float) -> float:
    return 440.0 * (2.0 ** ((note - 69.0) / 12.0))


def classify_register(midi_note: float) -> str:
    if midi_note < 46:
        return "bass"
    if midi_note < 53:
        return "baritone"
    if midi_note < 60:
        return "tenor"
    if midi_note < 68:
        return "alto"
    return "soprano"


def _resonator_sos(freq: float, bw: float, sr: int = SR) -> np.ndarray:
    """Single second-order bandpass resonator (constant peak gain = 1.0)."""
    freq = float(np.clip(freq, 60.0, sr * 0.46))
    bw = float(np.clip(bw, 25.0, sr * 0.25))
    r = math.exp(-math.pi * bw / sr)
    theta = 2.0 * math.pi * freq / sr
    b0 = (1.0 - r * r) * 0.5
    b = np.array([b0, 0.0, -b0], dtype=np.float64)
    a = np.array([1.0, -2.0 * r * math.cos(theta), r * r], dtype=np.float64)
    return np.array([[b[0], b[1], b[2], a[0], a[1], a[2]]], dtype=np.float64)


def _apply_formant_bank(signal: np.ndarray, vowel: str, fscale: float, bright: float = 1.0, sr: int = SR) -> np.ndarray:
    """Filter excitation signal through parallel 5-band vocal tract resonators."""
    freqs, bws, gains = FORMANTS_BASE.get(vowel, FORMANTS_BASE["ah"])
    out = np.zeros_like(signal, dtype=np.float64)
    for idx, (f, bw, g) in enumerate(zip(freqs, bws, gains)):
        # Upper formants scale slightly less aggressively than F1/F2 for natural singer tone
        scale = fscale if idx < 2 else (1.0 + (fscale - 1.0) * 0.55)
        f_adj = min(f * scale, sr * 0.44)
        bw_adj = bw * (1.0 + 0.12 * max(0.0, fscale - 1.0))
        g_adj = g * (bright if idx >= 2 else 1.0)
        sos = _resonator_sos(f_adj, bw_adj, sr)
        out += g_adj * sosfilt(sos, signal)
    return out


_GLOTTAL_WT_SIZE = 4096
_GLOTTAL_WT_CACHE: dict[tuple[int, int], np.ndarray] = {}
_SOS_CACHE: dict[tuple[str, float, float, int], np.ndarray] = {}


def _get_cached_bp(lo: float, hi: float, sr: int = SR) -> np.ndarray:
    key = ("bp", round(lo, 1), round(hi, 1), sr)
    sos = _SOS_CACHE.get(key)
    if sos is None:
        sos = butter(2, [lo / (sr * 0.5), min(hi / (sr * 0.5), 0.96)], btype="bandpass", output="sos")
        _SOS_CACHE[key] = sos
    return sos


def _get_glottal_wavetable(f0_hz: float, sr: int = SR) -> np.ndarray:
    # Quantize f0 into half-octave buckets for crisp anti-aliasing & instant reuse
    bucket_hz = int(round(2.0 ** (round(math.log2(max(f0_hz, 45.0)) * 2.0) / 2.0)))
    max_harm = max(3, min(36, int((sr * 0.42) / max(bucket_hz, 45))))
    key = (max_harm, bucket_hz)
    wt = _GLOTTAL_WT_CACHE.get(key)
    if wt is None:
        ph = np.linspace(0.0, 2.0 * math.pi, _GLOTTAL_WT_SIZE, endpoint=False, dtype=np.float64)
        src = np.zeros(_GLOTTAL_WT_SIZE, dtype=np.float64)
        for k in range(1, max_harm + 1):
            amp = (1.0 / (k ** 1.08)) * (1.0 + 0.14 * math.exp(-((k - 1.0) ** 2) / 3.0))
            if k > 2:
                amp *= math.exp(-((k * bucket_hz) / 5200.0) ** 2)
            src += amp * np.sin(ph * k)
        rms = float(np.sqrt(np.mean(src * src))) + 1e-9
        wt = (src / rms) * 0.45
        _GLOTTAL_WT_CACHE[key] = wt
    return wt


def _generate_glottal_source(
    n_samples: int,
    f0_hz: float,
    rng: np.random.Generator,
    vib_rate: float = 5.4,
    vib_depth_cents: float = 15.0,
    breath: float = 0.055,
    sr: int = SR,
) -> np.ndarray:
    """
    Generate a band-limited LF-inspired glottal excitation using cached wavetables
    with delayed vibrato, slow human pitch drift, onset scoop, and aspiration breath.
    """
    if n_samples <= 0:
        return np.zeros(0, dtype=np.float64)

    t = np.arange(n_samples, dtype=np.float64) / sr

    # Delayed vibrato onset ramp (~0.18s)
    vib_delay = rng.uniform(0.10, 0.28)
    vib_env = np.clip((t - vib_delay) / 0.25, 0.0, 1.0)
    vib_env = vib_env * vib_env * (3.0 - 2.0 * vib_env)
    vib_phase0 = rng.uniform(0.0, 2.0 * math.pi)
    vib_rate_j = vib_rate * rng.uniform(0.91, 1.09)
    vib_cents = vib_depth_cents * vib_env * np.sin(2.0 * math.pi * vib_rate_j * t + vib_phase0)

    # Very slow pitch wander (±3.5 cents) for organic ensemble chorus
    drift_knots = max(3, int(n_samples / (sr * 0.35)) + 2)
    drift_vals = rng.normal(0.0, 3.2, size=drift_knots)
    drift_x = np.linspace(0.0, n_samples - 1, drift_knots)
    drift_cents = np.interp(np.arange(n_samples), drift_x, drift_vals)

    # Small onset scoop (real singers approach target pitch from ~25 cents flat in first 45ms)
    scoop_env = np.exp(-t / rng.uniform(0.025, 0.055))
    scoop_cents = -rng.uniform(10.0, 28.0) * scoop_env

    # Instantaneous frequency and phase -> fast wavetable lookup
    inst_f = f0_hz * (2.0 ** ((vib_cents + drift_cents + scoop_cents) / 1200.0))
    phase0 = rng.uniform(0.0, 1.0)
    phase = (phase0 + np.cumsum(inst_f) / sr) % 1.0

    wt = _get_glottal_wavetable(f0_hz, sr)
    pos = phase * _GLOTTAL_WT_SIZE
    i0 = pos.astype(np.int32)
    frac = pos - i0
    i0 &= _GLOTTAL_WT_SIZE - 1
    i1 = (i0 + 1) & (_GLOTTAL_WT_SIZE - 1)
    src = wt[i0] * (1.0 - frac) + wt[i1] * frac

    # Aspiration breath noise (modulated slightly by glottal phase for naturalness)
    if breath > 0.0:
        noise = rng.normal(0.0, 1.0, size=n_samples)
        asp = sosfilt(_get_cached_bp(900.0, 4800.0, sr), noise)
        src = src + asp * (breath * 0.65) * (0.65 + 0.35 * np.maximum(0.0, wt[i0]))

    return src


def _consonant_burst(cons: str, f0_hz: float, fscale: float, rng: np.random.Generator, sr: int = SR) -> np.ndarray:
    """Synthesize subtle choral consonant bursts for realistic rhythmic chanting."""
    c = cons.lower()
    if not c:
        return np.zeros(0, dtype=np.float64)

    if c in ("s", "sh", "z", "f", "v"):
        dur = 0.058 if c in ("s", "sh") else 0.045
        n = int(dur * sr)
        raw = rng.normal(0.0, 1.0, n)
        if c in ("s", "z"):
            lo, hi, gain = 3600.0, 8200.0, 0.24
        elif c == "sh":
            lo, hi, gain = 2000.0, 5600.0, 0.28
        else:
            lo, hi, gain = 1400.0, 6200.0, 0.16
        burst = sosfilt(_get_cached_bp(lo, hi, sr), raw) * gain
        env = np.sin(np.linspace(0.0, math.pi, n)) ** 1.3
        out = burst * env
        if c in ("z", "v"):
            t = np.arange(n) / sr
            out += 0.12 * np.sin(2.0 * math.pi * f0_hz * t) * env
        return out

    if c in ("b", "d", "g", "p", "t", "k", "q"):
        voiced = c in ("b", "d", "g")
        dur = 0.032 if not voiced else 0.036
        n = int(dur * sr)
        t = np.arange(n) / sr
        raw = rng.normal(0.0, 1.0, n)
        if c in ("t", "d"):
            lo, hi, gain = 1800.0, 5800.0, 0.30
        elif c in ("k", "q", "g"):
            lo, hi, gain = 950.0, 3400.0, 0.34
        else:  # p, b
            lo, hi, gain = 350.0, 1800.0, 0.30
        burst = sosfilt(_get_cached_bp(lo, hi, sr), raw) * gain
        env = np.exp(-t / 0.008) * np.minimum(1.0, t / 0.002)
        out = burst * env
        if voiced:
            out += 0.22 * np.sin(2.0 * math.pi * f0_hz * t) * np.exp(-t / 0.018)
        return out

    if c in ("m", "n", "l", "r"):
        dur = 0.052 if c in ("m", "n") else 0.042
        n = int(dur * sr)
        src = _generate_glottal_source(n, f0_hz, rng, vib_depth_cents=4.0, breath=0.02, sr=sr)
        vow = "m" if c in ("m", "n") else "oh"
        out = _apply_formant_bank(src, vow, fscale, bright=0.6, sr=sr)
        env = np.sin(np.linspace(0.0, math.pi * 0.85, n))
        return out * env * 0.62

    return np.zeros(0, dtype=np.float64)


def _pan_stereo(mono: np.ndarray, pan: float) -> np.ndarray:
    """Equal-power stereo panning; pan in [-1, 1]. Returns shape (N, 2)."""
    p = float(np.clip(pan, -1.0, 1.0))
    angle = (p + 1.0) * (math.pi * 0.25)
    left = mono * math.cos(angle)
    right = mono * math.sin(angle)
    return np.stack([left, right], axis=1)


def _adsr_envelope(n: int, attack_s: float, release_s: float, accent: float = 1.0, sr: int = SR) -> np.ndarray:
    env = np.ones(n, dtype=np.float64)
    na = min(max(1, int(attack_s * sr)), max(1, n // 2))
    nr = min(max(1, int(release_s * sr)), max(1, n // 2))
    # Raised cosine attack and release for zero clicks
    env[:na] = 0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, na))
    env[-nr:] *= 0.5 + 0.5 * np.cos(np.linspace(0.0, math.pi, nr))
    if accent > 1.0:
        t = np.arange(n, dtype=np.float64) / sr
        env *= 1.0 + (accent - 1.0) * np.exp(-t / 0.11)
    return env


def parse_syllable(syll: str) -> tuple[str, str, str]:
    """Parse a stylized Latin/epic syllable token into (onset, vowel_key, coda)."""
    s = syll.strip().upper()
    vowel_map = {
        "AA": "ah", "AH": "ah", "A": "ah",
        "OH": "oh", "O": "oh", "AU": "oh",
        "OO": "oo", "U": "oo", "OU": "oo",
        "EH": "eh", "AE": "eh", "E": "eh",
        "IH": "ih", "EE": "ih", "IA": "ih", "I": "ih",
        "MM": "m", "HM": "m",
    }
    # Quick phonetic table for canonical Nasdaqia / Latin epic words
    explicit = {
        "NAS": ("n", "ah", "s"),
        "DA": ("d", "ah", ""),
        "QI": ("k", "ih", ""),
        "A": ("", "ah", ""),
        "DE": ("d", "eh", ""),
        "US": ("", "oo", "s"),
        "BEL": ("b", "eh", "l"),
        "LUM": ("l", "oo", "m"),
        "REX": ("r", "eh", "k"),
        "SAN": ("s", "ah", "n"),
        "CTUS": ("k", "oo", "s"),
        "IN": ("", "ih", "n"),
        "DEX": ("d", "eh", "k"),
        "VAL": ("v", "ah", "l"),
        "OR": ("", "oh", "r"),
        "FOR": ("f", "oh", "r"),
        "GE": ("g", "eh", ""),
        "VIX": ("v", "ih", "k"),
        "CA": ("k", "ah", ""),
        "PI": ("p", "ih", ""),
        "TAL": ("t", "ah", "l"),
        "AU": ("", "oh", ""),
        "RUM": ("r", "oo", "m"),
        "NOCT": ("n", "oh", "k"),
        "ES": ("", "eh", "s"),
        "GLOR": ("g", "oh", "r"),
        "IA": ("", "ih", ""),
        "FER": ("f", "eh", "r"),
        "IR": ("", "ih", "r"),
        "AE": ("", "ah", ""),
        "LEX": ("l", "eh", "k"),
        "JU": ("d", "oo", ""),
        "DIC": ("d", "ih", "k"),
        "UM": ("", "oo", "m"),
        "CLO": ("k", "oh", ""),
        "SING": ("s", "ih", "n"),
        "MAG": ("m", "ah", "g"),
        "NA": ("n", "ah", ""),
        "VOX": ("v", "oh", "k"),
        "OM": ("", "oh", "m"),
        "NI": ("n", "ih", ""),
        "PAX": ("p", "ah", "k"),
        "LUX": ("l", "oo", "k"),
        "MO": ("m", "oh", ""),
        "NO": ("n", "oh", ""),
        "PO": ("p", "oh", ""),
        "LI": ("l", "ih", ""),
        "SUB": ("s", "oo", "b"),
        "POE": ("p", "eh", ""),
        "HY": ("", "ih", ""),
        "PER": ("p", "eh", "r"),
        "SCA": ("s", "ah", ""),
        "LE": ("l", "eh", ""),
        "SI": ("s", "ih", ""),
        "CON": ("k", "oh", "n"),
        "TA": ("t", "ah", ""),
        "KE": ("k", "eh", ""),
        "O": ("", "oh", ""),
        "VER": ("v", "eh", "r"),
        "TI": ("t", "ih", ""),
        "CKER": ("k", "eh", "r"),
        "BUL": ("b", "oo", "l"),
        "BEAR": ("b", "eh", "r"),
        "MAR": ("m", "ah", "r"),
        "KET": ("k", "eh", "t"),
        "AL": ("", "ah", "l"),
        "PHA": ("f", "ah", ""),
        "VI": ("v", "ih", ""),
    }
    if s in explicit:
        return explicit[s]
    if s.lower() in vowel_map:
        return ("", vowel_map[s.lower()], "")
    if s.lower() in FORMANTS_BASE:
        return ("", s.lower(), "")

    # Fallback heuristic parser
    vowels = "AEIOU"
    i = 0
    while i < len(s) and s[i] not in vowels:
        i += 1
    onset = s[:i].lower()[:1]
    j = i
    while j < len(s) and s[j] in vowels:
        j += 1
    v_str = s[i:j] or "A"
    coda = s[j:].lower()[:1]
    v_key = vowel_map.get(v_str, vowel_map.get(v_str[0], "ah"))
    return (onset, v_key, coda)


def build_cathedral_ir(rt60: float = 2.6, predelay_ms: float = 34.0, seed: int = 42, sr: int = SR) -> np.ndarray:
    """
    Create a warm, decorrelated stereo cathedral/concert-hall impulse response
    with early reflections and frequency-damped diffuse exponential tail.
    Returns shape (N, 2).
    """
    rng = np.random.default_rng(seed)
    total_len = int((rt60 + predelay_ms / 1000.0 + 0.12) * sr)
    ir = np.zeros((total_len, 2), dtype=np.float64)
    pd = int(predelay_ms * 0.001 * sr)

    # Distinct stereo early reflections (stone vaults & side colonnades)
    early_l = [(14, 0.38), (23, -0.31), (37, 0.25), (49, 0.19), (66, -0.15), (83, 0.12)]
    early_r = [(17, -0.36), (29, 0.29), (41, -0.24), (56, 0.18), (71, -0.14), (89, 0.11)]
    for ms, g in early_l:
        idx = min(total_len - 1, pd + int(ms * 0.001 * sr))
        ir[idx, 0] += g
    for ms, g in early_r:
        idx = min(total_len - 1, pd + int(ms * 0.001 * sr))
        ir[idx, 1] += g

    # Diffuse tail with faster high-frequency decay (warm cathedral stone absorption)
    tail_n = max(1, total_len - pd)
    t = np.arange(tail_n, dtype=np.float64) / sr
    # Attack bloom of diffuse field (~35ms)
    bloom = 1.0 - np.exp(-t / 0.032)
    decay_low = np.exp(-6.91 * t / max(rt60, 0.4))
    decay_high = np.exp(-6.91 * t / max(rt60 * 0.42, 0.2))

    sos_lp = butter(2, 2200.0 / (sr * 0.5), btype="lowpass", output="sos")
    sos_hp = butter(2, 2200.0 / (sr * 0.5), btype="highpass", output="sos")

    for ch in (0, 1):
        raw = rng.normal(0.0, 1.0, tail_n)
        low_band = sosfilt(sos_lp, raw) * decay_low * bloom
        high_band = sosfilt(sos_hp, raw) * decay_high * bloom * 0.48
        ir[pd:, ch] += (low_band + high_band) * 0.085

    # Gentle high-cut above 7.5kHz so reverb stays silky, never metallic
    sos_air = butter(2, 7200.0 / (sr * 0.5), btype="lowpass", output="sos")
    ir[:, 0] = sosfilt(sos_air, ir[:, 0])
    ir[:, 1] = sosfilt(sos_air, ir[:, 1])

    # Normalize IR energy
    norm = np.sqrt(np.mean(ir * ir)) * 12.0 + 1e-9
    ir /= norm
    return ir


def apply_stereo_reverb(stereo: np.ndarray, wet: float = 0.36, rt60: float = 2.6, predelay_ms: float = 34.0, seed: int = 42, sr: int = SR) -> np.ndarray:
    """Convolve a stereo buffer (N, 2) with the cathedral IR, preserving exact length."""
    if stereo.shape[0] == 0 or wet <= 0.0:
        return stereo.copy()
    ir = build_cathedral_ir(rt60=rt60, predelay_ms=predelay_ms, seed=seed, sr=sr)
    n = stereo.shape[0]
    rev_l = fftconvolve(stereo[:, 0], ir[:, 0], mode="full")[:n]
    rev_r = fftconvolve(stereo[:, 1], ir[:, 1], mode="full")[:n]
    # Add subtle cross-channel hall bleed for cohesive cathedral image
    wet_l = 0.84 * rev_l + 0.16 * rev_r
    wet_r = 0.84 * rev_r + 0.16 * rev_l
    out = np.empty_like(stereo)
    out[:, 0] = stereo[:, 0] * (1.0 - wet * 0.45) + wet_l * wet
    out[:, 1] = stereo[:, 1] * (1.0 - wet * 0.45) + wet_r * wet
    return out


@dataclass
class ChoirEvent:
    start_s: float
    duration_s: float
    midi_notes: Sequence[float]
    syllable: str = "ah"
    gain: float = 1.0
    voices_per_note: int = 4
    accent: float = 1.0
    attack_s: float = 0.08
    release_s: float = 0.14
    register_override: str | None = None
    consonants: bool = False


class ChoirEnsemble:
    """Renders sustained choral pads, crescendos, and rhythmic chanting into stereo stems."""

    def __init__(self, sr: int = SR, seed: int = 1337):
        self.sr = sr
        self.rng = np.random.default_rng(seed)

    def render_event(self, ev: ChoirEvent) -> tuple[int, np.ndarray]:
        """Render a single ChoirEvent to (start_sample_offset, stereo_array)."""
        sr = self.sr
        n = max(128, int(round(ev.duration_s * sr)))
        onset_c, vowel, coda_c = parse_syllable(ev.syllable) if ev.consonants else ("", ev.syllable.lower() if ev.syllable.lower() in FORMANTS_BASE else parse_syllable(ev.syllable)[1], "")

        # Prepend subtle consonant anticipation so vowel lands tightly on the beat
        lead_samples = int(0.028 * sr) if onset_c else 0
        tail_samples = int(0.048 * sr) if coda_c else 0
        total_n = lead_samples + n + tail_samples
        buf = np.zeros((total_n, 2), dtype=np.float64)

        env = _adsr_envelope(n, ev.attack_s, ev.release_s, accent=ev.accent, sr=sr)

        for midi_note in ev.midi_notes:
            reg_name = ev.register_override or classify_register(midi_note)
            reg = REGISTER_PROFILES[reg_name]
            base_hz = midi_to_hz(midi_note)
            n_voices = max(1, int(ev.voices_per_note))

            for v_idx in range(n_voices):
                # Spread voices evenly in pitch (-detune..+detune) + jitter, pan, and onset delay
                frac = (v_idx / max(1, n_voices - 1)) - 0.5 if n_voices > 1 else 0.0
                detune_cents = frac * 16.0 + self.rng.normal(0.0, 2.8)
                v_hz = base_hz * (2.0 ** (detune_cents / 1200.0))
                fscale = reg["fscale"] * self.rng.uniform(0.96, 1.04)

                # Micro-timing offset (tighter when rhythmic chanting)
                max_delay_ms = 9.0 if ev.consonants else 24.0
                delay_s = int(self.rng.uniform(0.0, max_delay_ms) * 0.001 * sr)
                v_len = max(64, n - delay_s)

                src = _generate_glottal_source(
                    v_len,
                    v_hz,
                    self.rng,
                    vib_rate=reg["vib_rate"],
                    vib_depth_cents=reg["vib_depth_cents"] * (0.65 if ev.consonants else 1.0),
                    breath=reg["breath"],
                    sr=sr,
                )
                voiced = _apply_formant_bank(src, vowel, fscale, bright=reg["bright"], sr=sr)
                voiced *= env[:v_len]

                pan = reg["pan_center"] + frac * reg["pan_spread"] + self.rng.normal(0.0, 0.05)
                v_gain = (ev.gain / math.sqrt(len(ev.midi_notes) * n_voices)) * 0.62
                stereo_v = _pan_stereo(voiced * v_gain, pan)
                pos = lead_samples + delay_s
                buf[pos:pos + v_len] += stereo_v

                # Add subtle onset/coda consonant bursts on subset of voices (sounds natural, not lispy)
                if ev.consonants and onset_c and v_idx < min(3, n_voices):
                    burst = _consonant_burst(onset_c, v_hz, fscale, self.rng, sr=sr)
                    b_start = max(0, lead_samples + delay_s - int(len(burst) * 0.68))
                    b_end = min(total_n, b_start + len(burst))
                    if b_end > b_start:
                        buf[b_start:b_end] += _pan_stereo(burst[:b_end - b_start] * v_gain * 1.15, pan)

                if ev.consonants and coda_c and v_idx < min(2, n_voices):
                    cburst = _consonant_burst(coda_c, v_hz, fscale, self.rng, sr=sr)
                    c_start = min(total_n - 1, lead_samples + n - int(len(cburst) * 0.35))
                    c_end = min(total_n, c_start + len(cburst))
                    if c_end > c_start:
                        buf[c_start:c_end] += _pan_stereo(cburst[:c_end - c_start] * v_gain * 0.72, pan)

        start_sample = int(round(ev.start_s * sr)) - lead_samples
        return start_sample, buf

    def render_events(
        self,
        events: Sequence[ChoirEvent],
        total_duration_s: float,
        reverb_wet: float = 0.38,
        rt60: float = 2.6,
        wrap_loop: bool = True,
        hp_hz: float = 115.0,
        lp_hz: float = 7800.0,
    ) -> np.ndarray:
        """Render a list of ChoirEvents into a mastered stereo stem of exact length."""
        sr = self.sr
        total_n = int(round(total_duration_s * sr))
        out = np.zeros((total_n, 2), dtype=np.float64)

        for ev in events:
            start_idx, chunk = self.render_event(ev)
            chunk_n = chunk.shape[0]
            if wrap_loop:
                for i in range(0, chunk_n, total_n):
                    seg = chunk[i:min(chunk_n, i + total_n)]
                    seg_len = seg.shape[0]
                    dst_start = (start_idx + i) % total_n
                    first = min(seg_len, total_n - dst_start)
                    out[dst_start:dst_start + first] += seg[:first]
                    if first < seg_len:
                        out[:seg_len - first] += seg[first:]
            else:
                dst_a = max(0, start_idx)
                src_a = max(0, -start_idx)
                copy_n = min(chunk_n - src_a, total_n - dst_a)
                if copy_n > 0:
                    out[dst_a:dst_a + copy_n] += chunk[src_a:src_a + copy_n]

        # EQ cleanup: clear sub-bass mud and tame harsh top sibilance
        if hp_hz > 20.0:
            sos_hp = butter(2, hp_hz / (sr * 0.5), btype="highpass", output="sos")
            out[:, 0] = sosfilt(sos_hp, out[:, 0])
            out[:, 1] = sosfilt(sos_hp, out[:, 1])
        if lp_hz < sr * 0.45:
            sos_lp = butter(2, lp_hz / (sr * 0.5), btype="lowpass", output="sos")
            out[:, 0] = sosfilt(sos_lp, out[:, 0])
            out[:, 1] = sosfilt(sos_lp, out[:, 1])

        if reverb_wet > 0.0:
            if wrap_loop:
                # Render slightly doubled tail then wrap for seamless loop reverb!
                padded = np.concatenate([out, out[:min(total_n, int(rt60 * 0.7 * sr))]], axis=0)
                wet_padded = apply_stereo_reverb(padded, wet=reverb_wet, rt60=rt60, seed=int(self.rng.integers(1, 9999)), sr=sr)
                out = wet_padded[:total_n].copy()
                tail = wet_padded[total_n:]
                # Cross-add reverb wrap cleanly into start of loop
                t_len = tail.shape[0]
                if t_len > 0:
                    fade = np.linspace(1.0, 0.0, t_len)[:, None]
                    out[:t_len] = out[:t_len] * (1.0 - 0.15 * fade) + (tail - padded[total_n:]) * 0.65 * fade
            else:
                out = apply_stereo_reverb(out, wet=reverb_wet, rt60=rt60, seed=int(self.rng.integers(1, 9999)), sr=sr)

        # Gentle soft saturation warmth (prevents spiky peaks before mixing)
        peak = np.max(np.abs(out)) + 1e-9
        if peak > 0.92:
            out = np.tanh(out / peak * 1.15) / math.tanh(1.15) * 0.90
        return out.astype(np.float32)


def make_chant_bar(
    start_s: float,
    bpm: float,
    syllables: Sequence[str],
    beats_per_syll: Sequence[float],
    chord_notes: Sequence[float],
    gain: float = 1.0,
    voices_per_note: int = 5,
    accent_pattern: Sequence[float] | None = None,
    register_override: str | None = None,
) -> list[ChoirEvent]:
    """Helper to turn a rhythmic phrase of Latin/epic syllables into ChoirEvents."""
    spb = 60.0 / bpm
    t = start_s
    evs: list[ChoirEvent] = []
    for idx, (syll, dur_b) in enumerate(zip(syllables, beats_per_syll)):
        dur_s = dur_b * spb * 0.94  # tiny crisp separation between chanted syllables
        acc = accent_pattern[idx] if (accent_pattern and idx < len(accent_pattern)) else (1.35 if idx % 2 == 0 else 1.0)
        evs.append(
            ChoirEvent(
                start_s=t,
                duration_s=max(0.08, dur_s),
                midi_notes=list(chord_notes),
                syllable=syll,
                gain=gain * (1.12 if acc > 1.2 else 0.96),
                voices_per_note=voices_per_note,
                accent=acc,
                attack_s=0.022 if dur_b <= 0.75 else 0.045,
                release_s=0.055 if dur_b <= 0.75 else 0.11,
                register_override=register_override,
                consonants=True,
            )
        )
        t += dur_b * spb
    return evs


def make_pad_chord(
    start_s: float,
    duration_s: float,
    midi_notes: Sequence[float],
    vowel: str = "ah",
    gain: float = 0.75,
    voices_per_note: int = 4,
    attack_s: float = 0.28,
    release_s: float = 0.42,
) -> ChoirEvent:
    """Helper for lush sustained choral harmonic pads."""
    return ChoirEvent(
        start_s=start_s,
        duration_s=duration_s,
        midi_notes=list(midi_notes),
        syllable=vowel,
        gain=gain,
        voices_per_note=voices_per_note,
        accent=1.0,
        attack_s=attack_s,
        release_s=release_s,
        consonants=False,
    )


if __name__ == "__main__":
    print("choir_synth.py module loaded successfully.")
