#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1 — Studio SFX Synthesizer & Mastering Pipeline

Generates 44 crisp, distinct, studio-mastered sound effects spanning all cues in
`multiplayer_and_audio_plan.md` (Part 2B-E) plus extra tactile UI/event cues.
Combines:
  - Real FluidSynth SoundFont renders (Choir Aahs, Voice Oohs, Orchestra Hit,
    Tubular Bells, Glockenspiel, Brass, Timpani, Harp, Marimba, Strings)
  - Custom NumPy/SciPy DSP synthesis (modal brass NYSE bells, granular glass
    shatter, cash-register cha-ching, supersaw swells, wooden tabletop physics,
    FM laser/siege impacts, katana slash, glitch stutter, FFT convolution reverb)
  - FFmpeg Opus (.ogg, 64 kbps) + MP3 (.mp3, 96 kbps) dual encoding

Temporary WAV/MIDI files are written to the designated scratch directory
(outside the repository). Final cues are exported to `public/assets/audio/sfx/`
and indexed in `public/data/sfx_manifest.json` with relative paths.
"""

from __future__ import annotations

import json
import math
import os
import subprocess
import sys
import wave
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

import mido
import numpy as np
from scipy import signal

SR = 48000
RNG = np.random.default_rng(20261219)

REPO_ROOT = Path("/home/antigravity/spiritus5150/nasdaqia-tactics-online")
OUT_SFX_DIR = REPO_ROOT / "public" / "assets" / "audio" / "sfx"
MANIFEST_PATH = REPO_ROOT / "public" / "data" / "sfx_manifest.json"
SCRATCH_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/sfx_build"
)

SOUNDFONT_CANDIDATES = [
    Path("/usr/share/sounds/sf2/FluidR3_GM.sf2"),
    Path("/usr/share/sounds/sf3/MuseScore_General_Full.sf3"),
    Path("/usr/share/sounds/sf2/TimGM6mb.sf2"),
]


def find_soundfont() -> Path:
    for sf in SOUNDFONT_CANDIDATES:
        if sf.exists():
            return sf
    raise FileNotFoundError("No GM SoundFont (.sf2/.sf3) found in /usr/share/sounds/")


SOUNDFONT_PATH = find_soundfont()


# ---------------------------------------------------------------------------
# Core Audio Utilities
# ---------------------------------------------------------------------------

def ensure_stereo(x: np.ndarray) -> np.ndarray:
    arr = np.asarray(x, dtype=np.float64)
    if arr.ndim == 1:
        return np.stack([arr, arr], axis=1)
    if arr.shape[1] == 1:
        return np.repeat(arr, 2, axis=1)
    return arr[:, :2]


def pan_stereo(mono: np.ndarray, pan: float) -> np.ndarray:
    """Constant-power pan in [-1.0 (left), +1.0 (right)]."""
    angle = (np.clip(pan, -1.0, 1.0) + 1.0) * (math.pi / 4.0)
    return np.stack([mono * math.cos(angle), mono * math.sin(angle)], axis=1)


def pad_or_trim(arr: np.ndarray, length: int) -> np.ndarray:
    arr = ensure_stereo(arr)
    if arr.shape[0] == length:
        return arr
    if arr.shape[0] > length:
        return arr[:length].copy()
    out = np.zeros((length, 2), dtype=np.float64)
    out[: arr.shape[0]] = arr
    return out


def mix_into(dest: np.ndarray, src: np.ndarray, offset_sec: float = 0.0, gain: float = 1.0) -> None:
    s = ensure_stereo(src) * gain
    idx = int(round(offset_sec * SR))
    if idx >= dest.shape[0]:
        return
    if idx < 0:
        s = s[-idx:]
        idx = 0
    end = min(dest.shape[0], idx + s.shape[0])
    dest[idx:end] += s[: end - idx]


def t_vec(dur_sec: float) -> np.ndarray:
    return np.arange(int(round(dur_sec * SR)), dtype=np.float64) / SR


def exp_env(t: np.ndarray, attack: float, decay: float) -> np.ndarray:
    att = np.clip(t / max(attack, 1e-5), 0.0, 1.0)
    dec = np.exp(-np.maximum(t - attack, 0.0) / max(decay, 1e-5))
    return att * dec


def highpass(x: np.ndarray, cutoff_hz: float, order: int = 2) -> np.ndarray:
    if cutoff_hz <= 10:
        return x
    sos = signal.butter(order, min(cutoff_hz, SR * 0.45), btype="highpass", fs=SR, output="sos")
    return signal.sosfiltfilt(sos, ensure_stereo(x), axis=0)


def lowpass(x: np.ndarray, cutoff_hz: float, order: int = 2) -> np.ndarray:
    sos = signal.butter(order, min(cutoff_hz, SR * 0.45), btype="lowpass", fs=SR, output="sos")
    return signal.sosfiltfilt(sos, ensure_stereo(x), axis=0)


def bandpass(x: np.ndarray, low_hz: float, high_hz: float, order: int = 2) -> np.ndarray:
    lo = max(20.0, low_hz)
    hi = min(SR * 0.46, max(lo + 40.0, high_hz))
    sos = signal.butter(order, [lo, hi], btype="bandpass", fs=SR, output="sos")
    return signal.sosfiltfilt(sos, ensure_stereo(x), axis=0)


def sweep_bandpass(noise: np.ndarray, f_start: float, f_end: float, q: float = 2.0) -> np.ndarray:
    """Time-varying resonant bandpass via overlapping grain filtering (smooth & fast)."""
    n = len(noise)
    out = np.zeros(n, dtype=np.float64)
    hop = 512
    win_len = 2048
    win = np.hanning(win_len)
    padded = np.pad(noise, (0, win_len))
    for start in range(0, n, hop):
        frac = start / max(1, n - 1)
        fc = f_start * ((f_end / max(f_start, 20.0)) ** frac)
        fc = float(np.clip(fc, 60.0, SR * 0.44))
        b, a = signal.iirpeak(fc, q, fs=SR)
        chunk = padded[start : start + win_len]
        filtered = signal.lfilter(b, a, chunk) * win
        end = min(n, start + win_len)
        out[start:end] += filtered[: end - start]
    mx = np.max(np.abs(out))
    if mx > 1e-8:
        out /= mx
    return out


def make_reverb_ir(dur_sec: float, rt60: float, predelay_ms: float = 12.0, brightness: float = 0.65) -> np.ndarray:
    n = int(round(dur_sec * SR))
    pre = int(round(predelay_ms * 0.001 * SR))
    t = np.arange(max(1, n - pre), dtype=np.float64) / SR
    decay = np.exp(-6.91 * t / max(rt60, 0.05))
    # Subtle early reflections + diffused decorrelated stereo tail
    rng = np.random.default_rng(77 + int(dur_sec * 1000))
    ir_l = rng.standard_normal(len(t)) * decay
    ir_r = rng.standard_normal(len(t)) * decay
    # Early reflection spikes
    for ms, amp, pan in [(14, 0.55, -0.45), (27, 0.42, 0.5), (41, 0.3, -0.25), (63, 0.22, 0.35)]:
        idx = int(round(ms * 0.001 * SR))
        if idx < len(t):
            ang = (pan + 1.0) * math.pi / 4.0
            ir_l[idx] += amp * math.cos(ang)
            ir_r[idx] += amp * math.sin(ang)
    ir = np.stack([ir_l, ir_r], axis=1)
    # Gentle HF damping
    cutoff = 1800.0 + 7500.0 * np.clip(brightness, 0.0, 1.0)
    ir = lowpass(ir, cutoff, order=2)
    ir = highpass(ir, 120.0, order=1)
    if pre > 0:
        ir = np.vstack([np.zeros((pre, 2), dtype=np.float64), ir])
    energy = np.sqrt(np.mean(ir ** 2)) + 1e-8
    return ir / (energy * 6.0)


IR_TIGHT = make_reverb_ir(0.32, 0.24, predelay_ms=4.0, brightness=0.55)
IR_HALL = make_reverb_ir(0.95, 0.78, predelay_ms=11.0, brightness=0.68)
IR_CATHEDRAL = make_reverb_ir(1.65, 1.38, predelay_ms=18.0, brightness=0.72)


def apply_reverb(x: np.ndarray, ir: np.ndarray, wet: float = 0.22, tail_extend: bool = False) -> np.ndarray:
    sx = ensure_stereo(x)
    wl = signal.fftconvolve(sx[:, 0], ir[:, 0], mode="full")
    wr = signal.fftconvolve(sx[:, 1], ir[:, 1], mode="full")
    wet_sig = np.stack([wl, wr], axis=1)
    if not tail_extend:
        return sx * (1.0 - wet * 0.35) + wet_sig[: sx.shape[0]] * wet
    out = np.zeros_like(wet_sig)
    out[: sx.shape[0]] += sx * (1.0 - wet * 0.35)
    out += wet_sig * wet
    return out


def soft_limit(x: np.ndarray, drive: float = 1.15) -> np.ndarray:
    return np.tanh(x * drive) / math.tanh(drive)


def apply_fades(x: np.ndarray, fade_in_ms: float = 2.0, fade_out_ms: float = 18.0) -> np.ndarray:
    out = ensure_stereo(x).copy()
    fi = min(out.shape[0] // 4, max(1, int(round(fade_in_ms * 0.001 * SR))))
    fo = min(out.shape[0] // 2, max(1, int(round(fade_out_ms * 0.001 * SR))))
    out[:fi] *= np.linspace(0.0, 1.0, fi)[:, None]
    out[-fo:] *= np.linspace(1.0, 0.0, fo)[:, None]
    return out


def normalize_peak(x: np.ndarray, target_db: float = -1.5) -> np.ndarray:
    out = ensure_stereo(x).copy()
    peak = float(np.max(np.abs(out)))
    if peak < 1e-7:
        return out
    target = 10.0 ** (target_db / 20.0)
    return out * (target / peak)


def midi_to_hz(note: float) -> float:
    return 440.0 * (2.0 ** ((note - 69.0) / 12.0))


def wood_hit(dur: float, freqs: List[float], decays: List[float], amps: List[float], pan: float = 0.0) -> np.ndarray:
    t = t_vec(dur)
    sig = np.zeros_like(t)
    for f, d, a in zip(freqs, decays, amps):
        sig += a * np.sin(2.0 * math.pi * f * t) * exp_env(t, 0.0012, d)
    # Crisp striker click transient
    noise = RNG.standard_normal(len(t)) * exp_env(t, 0.0005, 0.004)
    noise_bp = bandpass(pan_stereo(noise, pan), 1100, 4800, order=2)[:, 0]
    sig += 0.35 * noise_bp
    return pan_stereo(sig, pan)


def brass_bell_strike(dur: float, f0: float, brightness: float = 1.0, pan: float = 0.0) -> np.ndarray:
    """Authentic NYSE / boxing-style brass trading bell modal synthesis."""
    t = t_vec(dur)
    # Classic brass bell partial ratios and decay constants
    partials = [
        (1.00, 1.00, 0.72),
        (2.00, 0.62 * brightness, 0.50),
        (2.756, 0.52 * brightness, 0.38),
        (4.07, 0.36 * brightness, 0.25),
        (5.404, 0.26 * brightness, 0.17),
        (6.72, 0.18 * brightness, 0.12),
        (8.15, 0.11 * brightness, 0.08),
    ]
    mono = np.zeros_like(t)
    for ratio, amp, dec in partials:
        f = f0 * ratio
        if f >= SR * 0.45:
            continue
        # Dual slightly detuned modes emulate circular bell beat shimmer
        beat_hz = 1.8 + ratio * 1.1
        phase = RNG.uniform(0, 2 * math.pi)
        tone = 0.62 * np.sin(2 * math.pi * f * t + phase) + 0.38 * np.sin(2 * math.pi * (f + beat_hz) * t + phase * 0.7)
        mono += amp * tone * exp_env(t, 0.0008, dec)
    # Hard brass clapper impact spike
    clack = RNG.standard_normal(len(t)) * exp_env(t, 0.0004, 0.0055)
    clack_f = bandpass(clack, 2400, 9500, order=2)[:, 0]
    mono += 0.58 * clack_f
    return pan_stereo(mono, pan)


def chime_note(dur: float, freq: float, pan: float = 0.0, decay: float = 0.38) -> np.ndarray:
    t = t_vec(dur)
    sig = (
        0.80 * np.sin(2 * math.pi * freq * t) * exp_env(t, 0.0015, decay)
        + 0.28 * np.sin(2 * math.pi * freq * 2.0 * t) * exp_env(t, 0.0012, decay * 0.6)
        + 0.14 * np.sin(2 * math.pi * freq * 3.01 * t) * exp_env(t, 0.001, decay * 0.35)
        + 0.07 * np.sin(2 * math.pi * freq * 4.2 * t) * exp_env(t, 0.0008, decay * 0.2)
    )
    return pan_stereo(sig, pan)


def supersaw_chord(dur: float, freqs: List[float], detune_cents: float = 11.0, cutoff_start: float = 500.0, cutoff_end: float = 6500.0) -> np.ndarray:
    """Lush detuned saw chord with rising filter sweep for anime transformations."""
    t = t_vec(dur)
    n = len(t)
    left = np.zeros(n, dtype=np.float64)
    right = np.zeros(n, dtype=np.float64)
    detunes = [-detune_cents, -detune_cents * 0.45, 0.0, detune_cents * 0.45, detune_cents]
    for f in freqs:
        for i, dc in enumerate(detunes):
            fr = f * (2.0 ** (dc / 1200.0))
            ph = (t * fr + RNG.uniform(0.0, 1.0)) % 1.0
            saw = 2.0 * ph - 1.0
            # Stereo spread across detune voices
            p = -0.75 + 1.5 * (i / (len(detunes) - 1))
            ang = (p + 1.0) * math.pi / 4.0
            left += saw * math.cos(ang)
            right += saw * math.sin(ang)
    norm = max(1.0, len(freqs) * len(detunes) * 0.35)
    stereo = np.stack([left / norm, right / norm], axis=1)
    # Time-varying low-pass sweep via chunk crossfade
    out = np.zeros_like(stereo)
    hop = 1024
    win_len = 2048
    win = np.hanning(win_len)[:, None]
    padded = np.pad(stereo, ((0, win_len), (0, 0)))
    for start in range(0, n, hop):
        frac = start / max(1, n - 1)
        fc = cutoff_start * ((cutoff_end / max(cutoff_start, 50.0)) ** (frac ** 0.7))
        fc = float(np.clip(fc, 120.0, SR * 0.44))
        sos = signal.butter(2, fc, btype="lowpass", fs=SR, output="sos")
        chunk = signal.sosfilt(sos, padded[start : start + win_len], axis=0) * win
        end = min(n, start + win_len)
        out[start:end] += chunk[: end - start]
    return out


# ---------------------------------------------------------------------------
# FluidSynth Real SoundFont Rendering Helper
# ---------------------------------------------------------------------------

def write_wav_stereo(path: Path, data: np.ndarray) -> None:
    arr = np.clip(ensure_stereo(data), -1.0, 1.0)
    pcm = (arr * 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())


def read_wav_stereo(path: Path) -> np.ndarray:
    with wave.open(str(path), "rb") as wf:
        n_ch = wf.getnchannels()
        sr = wf.getframerate()
        n_frames = wf.getnframes()
        raw = wf.readframes(n_frames)
    arr = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    if n_ch == 2:
        arr = arr.reshape(-1, 2)
    else:
        arr = ensure_stereo(arr)
    if sr != SR and arr.shape[0] > 0:
        new_len = int(round(arr.shape[0] * SR / sr))
        arr = signal.resample(arr, new_len, axis=0)
    return arr


def render_midi_sf(
    tag: str,
    tracks_spec: List[Dict],
    total_sec: float,
    reverb: bool = True,
    gain: float = 0.85,
) -> np.ndarray:
    """
    Renders a short multi-channel MIDI clip via FluidSynth using real GM SoundFont patches.
    Each track dict: { channel, program, notes: [(start_sec, dur_sec, midi_note, vel)], cc?: [(time_sec, cc, val)] }
    Channel 9 (0-indexed) is GM percussion.
    """
    mid_path = SCRATCH_DIR / f"{tag}.mid"
    wav_path = SCRATCH_DIR / f"{tag}.wav"

    tpb = 480
    tempo = 500000  # 120 BPM -> 960 ticks/sec
    ticks_per_sec = tpb * (1_000_000.0 / tempo)

    mid = mido.MidiFile(ticks_per_beat=tpb)
    meta = mido.MidiTrack()
    meta.append(mido.MetaMessage("set_tempo", tempo=tempo, time=0))
    mid.tracks.append(meta)

    for tr in tracks_spec:
        ch = int(tr.get("channel", 0))
        events: List[Tuple[int, int, mido.Message]] = []
        if ch != 9 and "program" in tr:
            events.append((0, 0, mido.Message("program_change", channel=ch, program=int(tr["program"]), time=0)))
        pan = tr.get("pan", 64)
        events.append((0, 1, mido.Message("control_change", channel=ch, control=10, value=int(pan), time=0)))
        events.append((0, 1, mido.Message("control_change", channel=ch, control=7, value=int(tr.get("volume", 115)), time=0)))
        for t_s, cc_num, cc_val in tr.get("cc", []):
            events.append((int(round(t_s * ticks_per_sec)), 2, mido.Message("control_change", channel=ch, control=int(cc_num), value=int(cc_val), time=0)))
        for t_s, dur_s, note, vel in tr.get("notes", []):
            t0 = max(0, int(round(t_s * ticks_per_sec)))
            t1 = max(t0 + 8, int(round((t_s + dur_s) * ticks_per_sec)))
            events.append((t0, 4, mido.Message("note_on", channel=ch, note=int(note), velocity=int(vel), time=0)))
            events.append((t1, 3, mido.Message("note_off", channel=ch, note=int(note), velocity=0, time=0)))
        events.sort(key=lambda item: (item[0], item[1]))
        mt = mido.MidiTrack()
        cur = 0
        for tick, _, msg in events:
            msg.time = max(0, tick - cur)
            cur = tick
            mt.append(msg)
        mt.append(mido.MetaMessage("end_of_track", time=max(1, int(round(total_sec * ticks_per_sec)) - cur)))
        mid.tracks.append(mt)

    mid.save(str(mid_path))

    cmd = [
        "fluidsynth",
        "-ni",
        "-g",
        f"{gain:.2f}",
        "-R",
        "1" if reverb else "0",
        "-C",
        "1" if reverb else "0",
        "-r",
        str(SR),
        "-F",
        str(wav_path),
        str(SOUNDFONT_PATH),
        str(mid_path),
    ]
    proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    if proc.returncode != 0 or not wav_path.exists():
        raise RuntimeError(f"FluidSynth failed for {tag}: {proc.stderr[:400]}")

    arr = read_wav_stereo(wav_path)
    return pad_or_trim(arr, int(round(total_sec * SR)))


# ---------------------------------------------------------------------------
# SFX Cue Builders (44 Studio-Mastered Cues)
# ---------------------------------------------------------------------------

def build_sfx_ui_click() -> np.ndarray:
    # Crisp Cherry-style mechanical keycap tick (~42ms)
    dur = 0.055
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    mix_into(out, wood_hit(dur, [1950, 3420, 520], [0.004, 0.0025, 0.009], [0.65, 0.45, 0.42]))
    t = t_vec(dur)
    snap = bandpass(pan_stereo(RNG.standard_normal(len(t)) * exp_env(t, 0.0003, 0.0022), 0.0), 2600, 9000)
    mix_into(out, snap, 0.0, 0.55)
    mix_into(out, wood_hit(0.03, [860, 1480], [0.006, 0.003], [0.3, 0.25]), 0.011, 0.5)
    return normalize_peak(apply_fades(highpass(out, 140), 1.0, 8.0), -6.0)


def build_sfx_ui_hover() -> np.ndarray:
    # Subtle micro-tick (~30ms)
    dur = 0.036
    t = t_vec(dur)
    tick = np.sin(2 * math.pi * 2400 * t) * exp_env(t, 0.0008, 0.006) * 0.55
    tick += np.sin(2 * math.pi * 4100 * t) * exp_env(t, 0.0005, 0.0035) * 0.28
    out = pan_stereo(tick, 0.08)
    return normalize_peak(apply_fades(highpass(out, 450), 1.0, 6.0), -10.5)


def build_sfx_ui_confirm() -> np.ndarray:
    # Crisp Bloomberg execute-order double harmonic tick
    dur = 0.22
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    mix_into(out, chime_note(0.14, midi_to_hz(79), pan=-0.15, decay=0.07), 0.0, 0.65)
    mix_into(out, chime_note(0.20, midi_to_hz(86), pan=0.15, decay=0.11), 0.048, 0.8)
    mix_into(out, wood_hit(0.04, [1800, 3100], [0.003, 0.002], [0.35, 0.25]), 0.0, 0.45)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 180), IR_TIGHT, 0.14), 1.5, 22), -5.0)


def build_sfx_ui_draft_pick() -> np.ndarray:
    # Tactile card-lock snap + warm marimba fifth
    dur = 0.30
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    sf = render_midi_sf(
        "ui_draft_pick",
        [
            {"channel": 0, "program": 12, "pan": 64, "notes": [(0.01, 0.16, 67, 100), (0.06, 0.22, 74, 112)]},
            {"channel": 1, "program": 9, "pan": 72, "notes": [(0.06, 0.18, 86, 68)]},
        ],
        dur,
        reverb=True,
        gain=0.9,
    )
    mix_into(out, sf, 0.0, 0.85)
    mix_into(out, wood_hit(0.06, [980, 2150, 420], [0.006, 0.003, 0.012], [0.55, 0.4, 0.48]), 0.0, 0.65)
    return normalize_peak(apply_fades(highpass(out, 120), 1.0, 24), -4.5)


def build_sfx_ui_drawer_open() -> np.ndarray:
    # Soft upward velvet paper-slide whoosh
    dur = 0.26
    n = int(dur * SR)
    noise_l = RNG.standard_normal(n)
    noise_r = RNG.standard_normal(n)
    sw_l = sweep_bandpass(noise_l, 520.0, 2900.0, q=2.2)
    sw_r = sweep_bandpass(noise_r, 560.0, 3200.0, q=2.2)
    t = t_vec(dur)
    env = np.sin(np.pi * np.clip(t / dur, 0.0, 1.0)) ** 0.75 * exp_env(t, 0.03, 0.16)
    out = np.stack([sw_l * env, sw_r * env], axis=1)
    # Subtle soft chime tail
    mix_into(out, chime_note(0.16, midi_to_hz(76), 0.1, 0.06), 0.08, 0.12)
    return normalize_peak(apply_fades(highpass(out, 220), 4.0, 28), -7.0)


def build_sfx_ui_drawer_close() -> np.ndarray:
    # Soft downward velvet paper-slide whoosh
    dur = 0.22
    n = int(dur * SR)
    sw_l = sweep_bandpass(RNG.standard_normal(n), 2800.0, 480.0, q=2.3)
    sw_r = sweep_bandpass(RNG.standard_normal(n), 2550.0, 440.0, q=2.3)
    t = t_vec(dur)
    env = np.sin(np.pi * np.clip(t / dur, 0.0, 1.0)) ** 0.7 * exp_env(t, 0.015, 0.14)
    out = np.stack([sw_l * env, sw_r * env], axis=1)
    mix_into(out, wood_hit(0.05, [390, 820], [0.008, 0.004], [0.22, 0.15]), 0.12, 0.45)
    return normalize_peak(apply_fades(highpass(out, 180), 3.0, 24), -7.5)


def build_sfx_ui_invalid() -> np.ndarray:
    # Short muted double-buzz error tone
    dur = 0.28
    t = t_vec(dur)
    out = np.zeros((len(t), 2), dtype=np.float64)
    for start, f in [(0.0, 192.0), (0.115, 160.0)]:
        local_t = np.maximum(t - start, 0.0)
        mask = (t >= start) & (t < start + 0.095)
        wave_s = 0.55 * signal.square(2 * math.pi * f * local_t) + 0.45 * np.sin(2 * math.pi * f * 1.498 * local_t)
        env = exp_env(local_t, 0.004, 0.055) * mask
        out += pan_stereo(wave_s * env, 0.0) * 0.65
    out = lowpass(out, 980.0, order=3)
    out = highpass(out, 90.0, order=2)
    return normalize_peak(apply_fades(out, 2.0, 18), -4.5)


def build_sfx_cam_switch() -> np.ndarray:
    # Camera shutter click + subtle motorized lens whirr
    dur = 0.26
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    mix_into(out, wood_hit(0.04, [2100, 4400, 740], [0.003, 0.002, 0.006], [0.7, 0.55, 0.45]), 0.0, 0.85)
    mix_into(out, wood_hit(0.04, [1650, 3550, 620], [0.004, 0.002, 0.007], [0.6, 0.4, 0.4]), 0.046, 0.72)
    t = t_vec(0.16)
    f_sweep = 480.0 + 380.0 * np.sin(np.pi * t / 0.16)
    phase = 2 * math.pi * np.cumsum(f_sweep) / SR
    whirr = (0.35 * np.sin(phase) + 0.15 * np.sin(phase * 2.0)) * np.sin(np.pi * t / 0.16)
    whirr_n = bandpass(pan_stereo(RNG.standard_normal(len(t)), 0.15), 900, 2600)[:, 0] * np.sin(np.pi * t / 0.16) * 0.18
    mix_into(out, pan_stereo(whirr + whirr_n, 0.08), 0.06, 0.45)
    return normalize_peak(apply_fades(highpass(out, 160), 1.0, 18), -5.0)


def build_sfx_unit_select() -> np.ndarray:
    # Clean wooden tabletop standee pick-up clack
    dur = 0.14
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    mix_into(out, wood_hit(0.09, [265, 580, 1280, 2400], [0.022, 0.015, 0.009, 0.005], [0.55, 0.82, 0.5, 0.3]), 0.0, 0.95)
    mix_into(out, chime_note(0.10, midi_to_hz(81), pan=0.05, decay=0.055), 0.012, 0.20)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 90), IR_TIGHT, 0.12), 1.0, 16), -4.5)


def build_sfx_unit_place() -> np.ndarray:
    # Weighted tactile wooden standee drop on game board
    dur = 0.18
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    mix_into(out, wood_hit(0.12, [145, 310, 690, 1420], [0.032, 0.018, 0.011, 0.005], [0.88, 0.72, 0.48, 0.25]), 0.0, 0.95)
    # Tiny secondary tabletop settle tap
    mix_into(out, wood_hit(0.06, [220, 480, 1100], [0.015, 0.009, 0.004], [0.35, 0.28, 0.16]), 0.044, 0.4)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 60), IR_TIGHT, 0.14), 1.0, 20), -3.5)


def build_sfx_undo_move() -> np.ndarray:
    # Crisp reverse-whoosh + tile snap back
    dur = 0.30
    n = int(dur * SR)
    rev_l = sweep_bandpass(RNG.standard_normal(n), 320.0, 3200.0, q=2.6)
    rev_r = sweep_bandpass(RNG.standard_normal(n), 350.0, 3500.0, q=2.6)
    t = t_vec(dur)
    ramp = np.clip(t / 0.17, 0.0, 1.0) ** 1.8 * (t < 0.19)
    out = np.stack([rev_l * ramp, rev_r * ramp], axis=1) * 0.75
    mix_into(out, wood_hit(0.09, [290, 680, 1520], [0.02, 0.01, 0.005], [0.7, 0.65, 0.45]), 0.175, 0.95)
    mix_into(out, chime_note(0.11, midi_to_hz(74), 0.0, 0.055), 0.178, 0.25)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 110), IR_TIGHT, 0.15), 4.0, 22), -4.0)


def build_sfx_deploy_lock() -> np.ndarray:
    # Magnetic tactical lock latch + confident two-note chime
    dur = 0.42
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    mix_into(out, wood_hit(0.09, [180, 740, 1920], [0.024, 0.009, 0.005], [0.75, 0.6, 0.5]), 0.0, 0.9)
    mix_into(out, brass_bell_strike(0.28, 880.0, 0.6, -0.15), 0.04, 0.22)
    mix_into(out, chime_note(0.32, midi_to_hz(72), -0.12, 0.16), 0.05, 0.55)
    mix_into(out, chime_note(0.34, midi_to_hz(79), 0.12, 0.20), 0.115, 0.65)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 75), IR_TIGHT, 0.20), 2.0, 35), -3.5)


def build_sfx_move_step_light() -> np.ndarray:
    # Quick wooden standee slide brush + light tap
    dur = 0.19
    n = int(dur * SR)
    slide = bandpass(pan_stereo(RNG.standard_normal(n), -0.15), 750, 2800, order=2)
    t = t_vec(dur)
    s_env = np.sin(np.pi * np.clip(t / 0.085, 0.0, 1.0)) * (t < 0.085)
    out = slide * s_env[:, None] * 0.42
    mix_into(out, wood_hit(0.09, [255, 590, 1340], [0.018, 0.01, 0.005], [0.65, 0.72, 0.4], pan=0.12), 0.072, 0.95)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 90), IR_TIGHT, 0.12), 2.0, 18), -4.5)


def build_sfx_move_step_heavy() -> np.ndarray:
    # Massive 2x2 Signature tabletop thud with deep sub bass weight
    dur = 0.42
    t = t_vec(dur)
    freq = 44.0 + 68.0 * np.exp(-t / 0.045)
    phase = 2 * math.pi * np.cumsum(freq) / SR
    sub = np.sin(phase) * exp_env(t, 0.003, 0.16)
    body = wood_hit(0.24, [115, 225, 480], [0.055, 0.032, 0.014], [0.9, 0.75, 0.4])
    rattle = bandpass(pan_stereo(RNG.standard_normal(len(t)), 0.05), 240, 1400) * exp_env(t, 0.006, 0.045)[:, None] * 0.25
    out = pan_stereo(sub * 0.95, 0.0)
    mix_into(out, body, 0.0, 0.75)
    mix_into(out, rattle, 0.008, 0.65)
    # Subtle mechanical servo hum tail
    mix_into(out, pan_stereo(np.sin(2 * math.pi * 165 * t) * exp_env(t, 0.02, 0.12), -0.1), 0.01, 0.12)
    return normalize_peak(apply_fades(apply_reverb(soft_limit(highpass(out, 28), 1.25), IR_TIGHT, 0.16), 2.0, 35), -2.0)


def build_sfx_flank_cross_toll() -> np.ndarray:
    # Metallic turnstile latch click + crisp toll gate chime
    dur = 0.44
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    mix_into(out, wood_hit(0.08, [420, 1290, 2940], [0.018, 0.011, 0.006], [0.65, 0.72, 0.65], -0.2), 0.0, 0.9)
    mix_into(out, wood_hit(0.07, [510, 1520, 3360], [0.014, 0.008, 0.004], [0.5, 0.65, 0.55], 0.2), 0.055, 0.72)
    mix_into(out, brass_bell_strike(0.34, 1175.0, 0.85, 0.12), 0.07, 0.5)
    mix_into(out, chime_note(0.30, 1760.0, -0.12, 0.18), 0.13, 0.35)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 110), IR_HALL, 0.18), 2.0, 32), -3.0)


def build_sfx_exchange_capture() -> np.ndarray:
    # Bright stock-bell ding + triumphant rising synth/brass chord
    dur = 1.05
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    sf = render_midi_sf(
        "exchange_capture",
        [
            {"channel": 0, "program": 11, "pan": 52, "notes": [(0.02, 0.5, 76, 105), (0.10, 0.5, 80, 110), (0.18, 0.75, 83, 118)]},
            {"channel": 1, "program": 62, "pan": 72, "notes": [(0.14, 0.75, 64, 96), (0.14, 0.75, 68, 92), (0.14, 0.75, 71, 96), (0.14, 0.75, 76, 102)]},
            {"channel": 2, "program": 14, "pan": 64, "notes": [(0.0, 0.9, 76, 98)]},
        ],
        dur,
        reverb=True,
        gain=0.88,
    )
    mix_into(out, sf, 0.0, 0.78)
    mix_into(out, brass_bell_strike(0.88, 1318.5, 1.0, 0.0), 0.0, 0.65)
    mix_into(out, chime_note(0.65, 2637.0, 0.28, 0.35), 0.18, 0.32)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 70), IR_HALL, 0.22), 2.0, 60), -2.0)


def build_sfx_monopoly_tick() -> np.ndarray:
    # Escalating harmonic bell chime + resonant fifth tension glow
    dur = 0.78
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    mix_into(out, brass_bell_strike(0.68, 987.8, 0.95, -0.2), 0.0, 0.55)
    mix_into(out, brass_bell_strike(0.65, 1480.0, 1.0, 0.2), 0.14, 0.62)
    sf = render_midi_sf(
        "monopoly_tick",
        [
            {"channel": 0, "program": 14, "pan": 64, "notes": [(0.0, 0.65, 71, 102), (0.14, 0.6, 78, 112)]},
            {"channel": 1, "program": 98, "pan": 74, "notes": [(0.26, 0.5, 83, 88)]},
        ],
        dur,
        reverb=True,
        gain=0.85,
    )
    mix_into(out, sf, 0.0, 0.65)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 85), IR_HALL, 0.26), 2.0, 55), -2.2)


def build_sfx_monopoly_warning() -> np.ndarray:
    # Urgent double bell + low orchestral warning hit
    dur = 1.05
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    sf = render_midi_sf(
        "monopoly_warning",
        [
            {"channel": 0, "program": 55, "pan": 64, "notes": [(0.0, 0.55, 50, 120), (0.28, 0.65, 53, 124)]},
            {"channel": 1, "program": 60, "pan": 50, "notes": [(0.0, 0.9, 50, 105), (0.0, 0.9, 57, 105)]},
        ],
        dur,
        reverb=True,
        gain=0.85,
    )
    mix_into(out, sf, 0.0, 0.72)
    mix_into(out, brass_bell_strike(0.55, 1174.7, 1.05, -0.25), 0.0, 0.6)
    mix_into(out, brass_bell_strike(0.60, 1174.7, 1.1, 0.25), 0.28, 0.68)
    return normalize_peak(apply_fades(apply_reverb(soft_limit(highpass(out, 45), 1.18), IR_HALL, 0.25), 2.0, 60), -1.8)


def build_sfx_fow_reveal() -> np.ndarray:
    # Soft tactical sonar/radar ping shimmer with stereo echo
    dur = 0.78
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    for offset, gain, pan, freq in [(0.0, 0.9, -0.1, 1568.0), (0.21, 0.42, 0.35, 1568.0), (0.42, 0.19, -0.35, 1568.0)]:
        t = t_vec(dur)
        ping = (
            0.82 * np.sin(2 * math.pi * freq * t) * exp_env(t, 0.0025, 0.17)
            + 0.22 * np.sin(2 * math.pi * freq * 2.0 * t) * exp_env(t, 0.002, 0.09)
        )
        mix_into(out, pan_stereo(ping, pan), offset, gain)
    # Subtle glass shimmer sweep
    sh = sweep_bandpass(RNG.standard_normal(int(0.4 * SR)), 1200, 4800, q=6.0)
    mix_into(out, pan_stereo(sh * exp_env(t_vec(0.4), 0.02, 0.18), 0.12), 0.0, 0.16)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 240), IR_HALL, 0.30), 2.0, 55), -3.5)


def build_sfx_atk_melee() -> np.ndarray:
    # Punchy blade/impact slash + tabletop clack + sub thump
    dur = 0.36
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    n = int(0.22 * SR)
    sw = sweep_bandpass(RNG.standard_normal(n), 3800.0, 620.0, q=1.8)
    t_s = t_vec(0.22)
    mix_into(out, pan_stereo(sw * exp_env(t_s, 0.012, 0.06), -0.3), 0.0, 0.72)
    t = t_vec(0.24)
    punch_f = 58.0 + 165.0 * np.exp(-t / 0.025)
    punch = np.sin(2 * math.pi * np.cumsum(punch_f) / SR) * exp_env(t, 0.001, 0.07)
    mix_into(out, pan_stereo(punch, 0.0), 0.045, 0.92)
    mix_into(out, wood_hit(0.11, [320, 920, 2180], [0.02, 0.011, 0.006], [0.72, 0.7, 0.58], 0.15), 0.046, 0.85)
    # Metallic glint tail
    glint = chime_note(0.18, 2850.0, 0.25, 0.06)
    mix_into(out, glint, 0.05, 0.22)
    return normalize_peak(apply_fades(apply_reverb(soft_limit(highpass(out, 45), 1.3), IR_TIGHT, 0.18), 1.5, 28), -1.8)


def build_sfx_atk_ranged() -> np.ndarray:
    # Crisp high-tech laser/dart zip + snappy impact pop
    dur = 0.34
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    t = t_vec(0.18)
    f = 2400.0 * np.exp(-t / 0.042) + 260.0
    ph = 2 * math.pi * np.cumsum(f) / SR
    laser = (0.75 * np.sin(ph) + 0.32 * np.sin(ph * 1.98)) * exp_env(t, 0.0015, 0.058)
    noise = bandpass(pan_stereo(RNG.standard_normal(len(t)), -0.2), 1800, 7500)[:, 0] * exp_env(t, 0.001, 0.028)
    mix_into(out, pan_stereo(laser + noise * 0.4, -0.2), 0.0, 0.85)
    # Crisp dart impact pop on target side
    mix_into(out, wood_hit(0.08, [440, 1480, 3200], [0.012, 0.007, 0.004], [0.55, 0.75, 0.52], 0.32), 0.135, 0.75)
    return normalize_peak(apply_fades(apply_reverb(soft_limit(highpass(out, 90), 1.2), IR_TIGHT, 0.15), 1.0, 24), -2.5)


def build_sfx_atk_siege() -> np.ndarray:
    # Deep artillery cannon launch + falling whistle + distant rumbling boom
    dur = 0.92
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    # Launch thump
    t1 = t_vec(0.28)
    f1 = 46.0 + 130.0 * np.exp(-t1 / 0.03)
    thump = np.sin(2 * math.pi * np.cumsum(f1) / SR) * exp_env(t1, 0.002, 0.09)
    blast1 = lowpass(pan_stereo(RNG.standard_normal(len(t1)) * exp_env(t1, 0.002, 0.065), -0.25), 1200)
    mix_into(out, pan_stereo(thump, -0.25), 0.0, 0.92)
    mix_into(out, blast1, 0.0, 0.7)
    # Brief shell whistle
    tw = t_vec(0.22)
    fw = 1480.0 - 780.0 * (tw / 0.22)
    whistle = np.sin(2 * math.pi * np.cumsum(fw) / SR) * np.sin(np.pi * tw / 0.22) * 0.20
    mix_into(out, pan_stereo(whistle, 0.05), 0.12, 0.75)
    # Distant explosion boom
    t2 = t_vec(0.58)
    f2 = 34.0 + 78.0 * np.exp(-t2 / 0.06)
    boom_sub = np.sin(2 * math.pi * np.cumsum(f2) / SR) * exp_env(t2, 0.005, 0.24)
    rumble = lowpass(pan_stereo(RNG.standard_normal(len(t2)) * exp_env(t2, 0.008, 0.28), 0.2), 680)
    crackle = bandpass(pan_stereo(RNG.standard_normal(len(t2)) * exp_env(t2, 0.004, 0.11), 0.22), 1400, 5200) * 0.35
    mix_into(out, pan_stereo(boom_sub, 0.18), 0.30, 0.95)
    mix_into(out, rumble, 0.30, 1.05)
    mix_into(out, crackle, 0.30, 0.72)
    return normalize_peak(apply_fades(apply_reverb(soft_limit(highpass(out, 26), 1.35), IR_HALL, 0.24), 2.0, 65), -1.5)


def build_sfx_hit_crit() -> np.ndarray:
    # SIGNATURE CUE: Glass shatter + mechanical cash-register cha-ching + sub punch!
    dur = 1.02
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    # Heavy critical impact sub
    ti = t_vec(0.28)
    fi = 52.0 + 210.0 * np.exp(-ti / 0.022)
    sub = np.sin(2 * math.pi * np.cumsum(fi) / SR) * exp_env(ti, 0.001, 0.095)
    mix_into(out, pan_stereo(sub, 0.0), 0.0, 0.85)
    # Granular glass shatter: 44 staggered high-Q crystal shards
    for i in range(44):
        offset = RNG.uniform(0.0, 0.36) if i > 8 else RNG.uniform(0.0, 0.04)
        s_dur = RNG.uniform(0.045, 0.19)
        ts = t_vec(s_dur)
        freq = RNG.uniform(2200.0, 9800.0)
        amp = RNG.uniform(0.10, 0.34) * (1.0 - offset * 1.4)
        pan = RNG.uniform(-0.88, 0.88)
        shard = (
            np.sin(2 * math.pi * freq * ts) * exp_env(ts, 0.0004, s_dur * 0.28)
            + 0.45 * np.sin(2 * math.pi * min(SR * 0.45, freq * 1.47) * ts) * exp_env(ts, 0.0003, s_dur * 0.20)
        )
        mix_into(out, pan_stereo(shard, pan), offset, max(0.04, amp))
    # Shatter HF noise burst
    tn = t_vec(0.26)
    glass_n = bandpass(pan_stereo(RNG.standard_normal(len(tn)), 0.0), 3200, 13000) * exp_env(tn, 0.001, 0.075)[:, None]
    mix_into(out, glass_n, 0.0, 0.55)
    # Mechanical cash-register drawer spring clack ("CHA-")
    mix_into(out, wood_hit(0.07, [620, 1780, 3950], [0.011, 0.007, 0.004], [0.65, 0.72, 0.65], -0.15), 0.10, 0.82)
    # Iconic bright dual cash-register bell ("-CHING!")
    mix_into(out, brass_bell_strike(0.84, 2489.0, 1.0, 0.14), 0.145, 0.62)
    mix_into(out, brass_bell_strike(0.82, 3322.4, 0.9, -0.14), 0.152, 0.48)
    # Sparkling FluidSynth Glockenspiel accent
    sf = render_midi_sf(
        "hit_crit",
        [{"channel": 0, "program": 9, "pan": 64, "notes": [(0.145, 0.55, 91, 110), (0.19, 0.55, 96, 115)]}],
        dur,
        reverb=True,
        gain=0.75,
    )
    mix_into(out, sf, 0.0, 0.35)
    return normalize_peak(apply_fades(apply_reverb(soft_limit(highpass(out, 45), 1.25), IR_HALL, 0.22), 1.0, 55), -1.5)


def build_sfx_hit_miss() -> np.ndarray:
    # Quick clean air whoosh sweeping left-to-right
    dur = 0.28
    n = int(dur * SR)
    w_l = sweep_bandpass(RNG.standard_normal(n), 2200.0, 420.0, q=1.7)
    w_r = sweep_bandpass(RNG.standard_normal(n), 2400.0, 380.0, q=1.7)
    t = t_vec(dur)
    env = np.sin(np.pi * np.clip(t / dur, 0.0, 1.0)) ** 1.15
    pan_l = np.linspace(0.95, 0.25, n)
    pan_r = np.linspace(0.25, 0.95, n)
    out = np.stack([w_l * env * pan_l, w_r * env * pan_r], axis=1)
    return normalize_peak(apply_fades(highpass(out, 180), 4.0, 24), -4.0)


def build_sfx_shield_block() -> np.ndarray:
    # Resonant metallic/ceramic shield clang deflection
    dur = 0.44
    t = t_vec(dur)
    partials = [(615, 0.85, 0.14), (1188, 0.72, 0.11), (1940, 0.65, 0.085), (3080, 0.45, 0.06), (4420, 0.32, 0.04)]
    clang = np.zeros_like(t)
    for f, a, d in partials:
        clang += a * np.sin(2 * math.pi * f * t + RNG.uniform(0, 2 * math.pi)) * exp_env(t, 0.0006, d)
    spark = bandpass(pan_stereo(RNG.standard_normal(len(t)), 0.1), 2800, 11000) * exp_env(t, 0.0005, 0.022)[:, None]
    out = pan_stereo(clang, -0.05) + spark * 0.55
    mix_into(out, wood_hit(0.08, [220, 480], [0.02, 0.01], [0.65, 0.5]), 0.0, 0.7)
    return normalize_peak(apply_fades(apply_reverb(soft_limit(highpass(out, 90), 1.25), IR_HALL, 0.20), 1.0, 35), -2.2)


def build_sfx_model_ko() -> np.ndarray:
    # Short downward pop + tabletop plastic/wood piece rattle
    dur = 0.36
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    t = t_vec(0.14)
    fp = 360.0 * np.exp(-t / 0.038) + 75.0
    pop = np.sin(2 * math.pi * np.cumsum(fp) / SR) * exp_env(t, 0.001, 0.06)
    mix_into(out, pan_stereo(pop, -0.08), 0.0, 0.85)
    # Bouncing fallen piece rattle
    for off, gain, p, f0 in [(0.06, 0.72, 0.15, 520), (0.14, 0.45, -0.1, 610), (0.20, 0.26, 0.2, 680), (0.25, 0.14, 0.05, 740)]:
        mix_into(out, wood_hit(0.06, [f0, f0 * 2.1], [0.012, 0.006], [0.65, 0.42], p), off, gain)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 65), IR_TIGHT, 0.15), 1.0, 26), -3.0)


def build_sfx_unit_defeat() -> np.ndarray:
    # Dramatic knockout shatter + sub impact + fading somber chime
    dur = 1.22
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    t = t_vec(0.45)
    f = 42.0 + 185.0 * np.exp(-t / 0.05)
    sub = np.sin(2 * math.pi * np.cumsum(f) / SR) * exp_env(t, 0.002, 0.19)
    mix_into(out, pan_stereo(sub, 0.0), 0.0, 0.92)
    # Shatter fragments
    for i in range(28):
        off = RNG.uniform(0.0, 0.30)
        sd = RNG.uniform(0.05, 0.18)
        ts = t_vec(sd)
        freq = RNG.uniform(900.0, 5200.0)
        shard = np.sin(2 * math.pi * freq * ts) * exp_env(ts, 0.0008, sd * 0.32)
        mix_into(out, pan_stereo(shard, RNG.uniform(-0.7, 0.7)), off, RNG.uniform(0.07, 0.22))
    burst = bandpass(pan_stereo(RNG.standard_normal(int(0.28 * SR)), 0.0), 600, 6800) * exp_env(t_vec(0.28), 0.002, 0.09)[:, None]
    mix_into(out, burst, 0.0, 0.55)
    # Fading somber tubular bell / low brass sting
    sf = render_midi_sf(
        "unit_defeat",
        [
            {"channel": 0, "program": 14, "pan": 60, "notes": [(0.05, 1.0, 57, 102), (0.20, 0.95, 50, 96)]},
            {"channel": 1, "program": 48, "pan": 72, "notes": [(0.08, 0.95, 45, 78), (0.08, 0.95, 50, 74)]},
        ],
        dur,
        reverb=True,
        gain=0.82,
    )
    mix_into(out, sf, 0.0, 0.70)
    return normalize_peak(apply_fades(apply_reverb(soft_limit(highpass(out, 32), 1.25), IR_HALL, 0.26), 2.0, 90), -1.8)


def build_sfx_hype_gain() -> np.ndarray:
    # Bright ascending coin/sparkle arpeggio chime
    dur = 0.62
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    notes = [74, 78, 81, 86, 90]  # D major sparkle
    for i, mn in enumerate(notes):
        off = i * 0.055
        pan = -0.35 + 0.7 * (i / (len(notes) - 1))
        mix_into(out, chime_note(0.38, midi_to_hz(mn), pan, decay=0.18), off, 0.42 + i * 0.06)
    sf = render_midi_sf(
        "hype_gain",
        [{"channel": 0, "program": 9, "pan": 64, "notes": [(i * 0.055, 0.28, mn, 82 + i * 7) for i, mn in enumerate(notes)]}],
        dur,
        reverb=True,
        gain=0.8,
    )
    mix_into(out, sf, 0.0, 0.55)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 180), IR_HALL, 0.20), 2.0, 48), -3.0)


def build_sfx_hype_drain() -> np.ndarray:
    # Descending power-down warble
    dur = 0.62
    t = t_vec(dur)
    f = 620.0 * np.exp(-t / 0.25) + 95.0
    warble = 1.0 + 0.035 * np.sin(2 * math.pi * 19.0 * t)
    ph = 2 * math.pi * np.cumsum(f * warble) / SR
    sig = (0.62 * np.sin(ph) + 0.30 * signal.sawtooth(ph, 0.3)) * exp_env(t, 0.006, 0.32)
    out = lowpass(pan_stereo(sig, 0.0), 1650, order=3)
    mix_into(out, chime_note(0.28, midi_to_hz(69), -0.15, 0.14), 0.0, 0.28)
    mix_into(out, chime_note(0.30, midi_to_hz(62), 0.15, 0.18), 0.14, 0.24)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 70), IR_HALL, 0.20), 2.0, 45), -3.2)


def build_sfx_hyperscale_transform() -> np.ndarray:
    # FLAGSHIP CUE (~1.95s): Dramatic anime power surge + REAL SoundFont choir chord + shimmering swell!
    dur = 1.95
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)

    # 1. Power-charge turbine rise (0.0 -> 0.55s)
    tc = t_vec(0.62)
    fc = 90.0 * (8.5 ** (tc / 0.55))
    charge = np.sin(2 * math.pi * np.cumsum(fc) / SR) * (tc / 0.55) ** 1.4 * exp_env(tc, 0.04, 0.45)
    mix_into(out, pan_stereo(charge, 0.0), 0.0, 0.42)
    sw = sweep_bandpass(RNG.standard_normal(int(0.62 * SR)), 280.0, 6200.0, q=3.0)
    mix_into(out, pan_stereo(sw * (tc / 0.55) ** 1.2, 0.0), 0.0, 0.45)

    # 2. Sub-bass detonation right at transformation climax (0.48s)
    tb = t_vec(0.85)
    fb = 38.0 + 180.0 * np.exp(-tb / 0.048)
    sub_boom = np.sin(2 * math.pi * np.cumsum(fb) / SR) * exp_env(tb, 0.002, 0.34)
    mix_into(out, pan_stereo(sub_boom, 0.0), 0.48, 0.90)

    # 3. Shimmering detuned supersaw chord swell (D major 9 / Lydian heroic lift)
    chord_freqs = [midi_to_hz(n) for n in [50, 57, 62, 66, 69, 73, 76]]  # Dmaj9
    saw = supersaw_chord(1.52, chord_freqs, detune_cents=12.0, cutoff_start=450.0, cutoff_end=7800.0)
    t_saw = t_vec(1.52)
    saw_env = np.clip(t_saw / 0.28, 0.0, 1.0) ** 0.85 * exp_env(t_saw, 0.14, 0.72)
    mix_into(out, saw * saw_env[:, None], 0.38, 0.52)

    # 4. REAL FluidSynth SoundFont Choir Aahs + Voice Oohs + Strings + Brass + Reverse Cymbal!
    sf = render_midi_sf(
        "hyperscale_transform",
        [
            {"channel": 0, "program": 52, "pan": 46, "volume": 124, "cc": [(0.0, 11, 55), (0.48, 11, 127), (1.3, 11, 95)],
             "notes": [(0.18, 1.55, 62, 112), (0.18, 1.55, 66, 108), (0.18, 1.55, 69, 116), (0.48, 1.30, 74, 125)]},
            {"channel": 1, "program": 53, "pan": 82, "volume": 118, "cc": [(0.0, 11, 50), (0.48, 11, 122), (1.35, 11, 88)],
             "notes": [(0.22, 1.50, 50, 110), (0.48, 1.30, 57, 118), (0.48, 1.30, 73, 112), (0.48, 1.30, 76, 114)]},
            {"channel": 2, "program": 48, "pan": 64, "volume": 110,
             "notes": [(0.45, 1.25, 50, 112), (0.45, 1.25, 62, 110), (0.45, 1.25, 69, 115), (0.45, 1.25, 78, 112)]},
            {"channel": 3, "program": 61, "pan": 64, "volume": 106,
             "notes": [(0.48, 0.92, 50, 118), (0.48, 0.92, 57, 116), (0.48, 0.92, 62, 120), (0.48, 0.92, 66, 116)]},
            {"channel": 4, "program": 119, "pan": 64, "volume": 100, "notes": [(0.0, 0.56, 72, 112)]},
            {"channel": 5, "program": 9, "pan": 64, "volume": 95,
             "notes": [(0.48 + i * 0.065, 0.45, n, 95) for i, n in enumerate([74, 78, 81, 85, 88, 90, 93])]},
            {"channel": 9, "notes": [(0.48, 0.4, 49, 120), (0.48, 0.4, 36, 122)]},
        ],
        dur,
        reverb=True,
        gain=0.88,
    )
    mix_into(out, sf, 0.0, 0.95)

    # 5. Sparkling crystalline high shimmer tail
    for i, mn in enumerate([86, 90, 93, 97, 98]):
        mix_into(out, chime_note(0.75, midi_to_hz(mn), -0.5 + i * 0.25, decay=0.35), 0.52 + i * 0.09, 0.22)

    out = apply_reverb(soft_limit(highpass(out, 32), 1.18), IR_CATHEDRAL, 0.28)
    return normalize_peak(apply_fades(out, 4.0, 140), -1.2)


def build_sfx_hyperscale_revert() -> np.ndarray:
    # De-energizing power-down sweep + fading choir sigh
    dur = 1.25
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    t = t_vec(0.95)
    f = 780.0 * np.exp(-t / 0.28) + 65.0
    sweep = (0.55 * np.sin(2 * math.pi * np.cumsum(f) / SR) + 0.30 * signal.sawtooth(2 * math.pi * np.cumsum(f) / SR)) * exp_env(t, 0.015, 0.45)
    mix_into(out, lowpass(pan_stereo(sweep, 0.0), 2200), 0.0, 0.55)
    sw = sweep_bandpass(RNG.standard_normal(int(0.85 * SR)), 4200.0, 320.0, q=2.8)
    mix_into(out, pan_stereo(sw * exp_env(t_vec(0.85), 0.02, 0.38), 0.0), 0.0, 0.36)
    sf = render_midi_sf(
        "hyperscale_revert",
        [
            {"channel": 0, "program": 53, "pan": 64, "cc": [(0.0, 11, 110), (0.9, 11, 18)],
             "notes": [(0.0, 1.0, 69, 98), (0.0, 1.0, 66, 94), (0.28, 0.78, 62, 86), (0.28, 0.78, 57, 82)]},
        ],
        dur,
        reverb=True,
        gain=0.85,
    )
    mix_into(out, sf, 0.0, 0.72)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 45), IR_HALL, 0.26), 4.0, 120), -2.2)


def build_sfx_cutin_ultimate() -> np.ndarray:
    # FLAGSHIP CUE (~1.65s): Anime blade slash + dramatic choir/orchestra hit + sub boom!
    dur = 1.65
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)

    # 1. Razor-sharp anime cut-in slash (L -> R sweep + metallic ring)
    ts = t_vec(0.32)
    sl_noise = sweep_bandpass(RNG.standard_normal(len(ts)), 6800.0, 620.0, q=2.2)
    sl_env = exp_env(ts, 0.005, 0.085)
    pan_l = np.linspace(0.95, 0.30, len(ts))
    pan_r = np.linspace(0.30, 0.95, len(ts))
    mix_into(out, np.stack([sl_noise * sl_env * pan_l, sl_noise * sl_env * pan_r], axis=1), 0.0, 0.85)
    # Katana metallic sing
    ring = (
        0.55 * np.sin(2 * math.pi * 3120 * ts) * exp_env(ts, 0.001, 0.14)
        + 0.35 * np.sin(2 * math.pi * 4680 * ts) * exp_env(ts, 0.001, 0.09)
    )
    mix_into(out, pan_stereo(ring, 0.15), 0.02, 0.42)

    # 2. Huge anime bass drop impact
    tb = t_vec(0.75)
    fb = 36.0 + 220.0 * np.exp(-tb / 0.036)
    boom = np.sin(2 * math.pi * np.cumsum(fb) / SR) * exp_env(tb, 0.001, 0.28)
    mix_into(out, pan_stereo(boom, 0.0), 0.13, 0.95)

    # 3. REAL FluidSynth Orchestra Hit + Choir Aahs + Timpani + Brass stab!
    sf = render_midi_sf(
        "cutin_ultimate",
        [
            {"channel": 0, "program": 55, "pan": 64, "volume": 127, "notes": [(0.13, 0.85, 50, 127), (0.13, 0.85, 57, 124), (0.13, 0.85, 62, 127)]},
            {"channel": 1, "program": 52, "pan": 48, "volume": 124, "cc": [(0.13, 11, 127), (0.95, 11, 65)],
             "notes": [(0.13, 1.35, 62, 122), (0.13, 1.35, 65, 118), (0.13, 1.35, 69, 122), (0.13, 1.35, 74, 125)]},
            {"channel": 2, "program": 54, "pan": 82, "volume": 115,
             "notes": [(0.13, 1.15, 50, 118), (0.13, 1.15, 69, 114), (0.13, 1.15, 74, 118)]},
            {"channel": 3, "program": 47, "pan": 64, "volume": 122, "notes": [(0.13, 0.8, 38, 124), (0.13, 0.8, 50, 116)]},
            {"channel": 4, "program": 61, "pan": 64, "volume": 112, "notes": [(0.13, 0.95, 50, 118), (0.13, 0.95, 62, 118), (0.13, 0.95, 69, 116)]},
            {"channel": 9, "notes": [(0.13, 0.5, 49, 125), (0.13, 0.4, 36, 125)]},
        ],
        dur,
        reverb=True,
        gain=0.90,
    )
    mix_into(out, sf, 0.0, 0.96)
    out = apply_reverb(soft_limit(highpass(out, 30), 1.24), IR_CATHEDRAL, 0.28)
    return normalize_peak(apply_fades(out, 1.0, 120), -1.2)


def build_sfx_skill_buff_heal() -> np.ndarray:
    # Warm shimmering harp arpeggio + lush voice oohs/celesta swell
    dur = 1.05
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    harp_notes = [60, 64, 67, 71, 74, 76, 79, 84]  # Cmaj9 sparkle
    sf = render_midi_sf(
        "skill_buff_heal",
        [
            {"channel": 0, "program": 46, "pan": 54, "notes": [(i * 0.055, 0.65, n, 92 + i * 3) for i, n in enumerate(harp_notes)]},
            {"channel": 1, "program": 53, "pan": 76, "cc": [(0.0, 11, 55), (0.35, 11, 108), (0.95, 11, 30)],
             "notes": [(0.05, 0.92, 67, 94), (0.05, 0.92, 71, 92), (0.05, 0.92, 76, 98)]},
            {"channel": 2, "program": 8, "pan": 64, "notes": [(0.22, 0.7, 84, 86), (0.34, 0.65, 88, 92)]},
        ],
        dur,
        reverb=True,
        gain=0.88,
    )
    mix_into(out, sf, 0.0, 0.90)
    mix_into(out, chime_note(0.55, midi_to_hz(91), 0.22, 0.28), 0.36, 0.22)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 110), IR_HALL, 0.24), 3.0, 85), -2.5)


def build_sfx_skill_debuff_freeze() -> np.ndarray:
    # Digital stutter glitch lock + icy crystalline freeze snap
    dur = 0.88
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    # Glitchy bit-crushed lock stutters
    t_g = t_vec(0.28)
    f_g = np.where((np.floor(t_g * 28.0) % 2) == 0, 520.0, 295.0)
    glitch = signal.square(2 * math.pi * f_g * t_g)
    # Quantize amplitude lightly for digital edge
    glitch = np.round(glitch * 3.0) / 3.0
    gate = ((np.floor(t_g * 36.0) % 3) != 1).astype(np.float64)
    mix_into(out, bandpass(pan_stereo(glitch * gate * exp_env(t_g, 0.002, 0.16), -0.18), 400, 4800), 0.0, 0.52)
    # Icy freeze snap + crystal shards
    mix_into(out, wood_hit(0.06, [1850, 4200, 6900], [0.008, 0.005, 0.003], [0.6, 0.72, 0.65], 0.12), 0.22, 0.85)
    for i in range(18):
        off = 0.22 + RNG.uniform(0.0, 0.25)
        ts = t_vec(0.24)
        fr = RNG.uniform(2800.0, 8400.0)
        mix_into(out, pan_stereo(np.sin(2 * math.pi * fr * ts) * exp_env(ts, 0.001, 0.09), RNG.uniform(-0.7, 0.7)), off, 0.16)
    # Cold high synth-glass minor cluster
    sf = render_midi_sf(
        "skill_debuff_freeze",
        [{"channel": 0, "program": 98, "pan": 64, "notes": [(0.22, 0.62, 81, 92), (0.22, 0.62, 82, 88), (0.22, 0.62, 88, 96)]}],
        dur,
        reverb=True,
        gain=0.82,
    )
    mix_into(out, sf, 0.0, 0.58)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 140), IR_HALL, 0.25), 2.0, 75), -2.2)


def build_sfx_skill_steal_hijack() -> np.ndarray:
    # Heavy corporate rubber-stamp thud + hostile takeover dual siren chirp
    dur = 0.96
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    # Stamp slam
    t_s = t_vec(0.24)
    fs = 48.0 + 150.0 * np.exp(-t_s / 0.025)
    mix_into(out, pan_stereo(np.sin(2 * math.pi * np.cumsum(fs) / SR) * exp_env(t_s, 0.001, 0.09), 0.0), 0.0, 0.92)
    mix_into(out, wood_hit(0.11, [195, 640, 1520, 2900], [0.026, 0.012, 0.008, 0.005], [0.85, 0.68, 0.52, 0.42]), 0.0, 0.92)
    # Hostile takeover chirp alarm (sharp ascending minor-second / tritone synth)
    for idx, (f0, f1, off) in enumerate([(880, 1244, 0.14), (1046, 1480, 0.36)]):
        tc = t_vec(0.16)
        fc = f0 + (f1 - f0) * (tc / 0.16)
        chirp = (0.65 * signal.sawtooth(2 * math.pi * np.cumsum(fc) / SR) + 0.35 * np.sin(2 * math.pi * np.cumsum(fc) / SR)) * exp_env(tc, 0.004, 0.095)
        mix_into(out, bandpass(pan_stereo(chirp, -0.25 if idx == 0 else 0.25), 550, 4200), off, 0.58)
    # Low ominous brass stab
    sf = render_midi_sf(
        "skill_steal_hijack",
        [{"channel": 0, "program": 61, "pan": 64, "notes": [(0.02, 0.65, 45, 108), (0.02, 0.65, 51, 104)]}],
        dur,
        reverb=True,
        gain=0.80,
    )
    mix_into(out, sf, 0.0, 0.58)
    return normalize_peak(apply_fades(apply_reverb(soft_limit(highpass(out, 42), 1.2), IR_HALL, 0.22), 1.5, 65), -1.8)


def build_sfx_sunset_sacrifice() -> np.ndarray:
    # Quiet melancholic power-off chime + choir fade + single poignant +1H ding
    dur = 1.48
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    sf = render_midi_sf(
        "sunset_sacrifice",
        [
            {"channel": 0, "program": 53, "pan": 64, "cc": [(0.0, 11, 100), (1.0, 11, 20)],
             "notes": [(0.0, 1.1, 64, 90), (0.0, 1.1, 60, 86), (0.35, 0.9, 57, 84)]},
            {"channel": 1, "program": 14, "pan": 52, "notes": [(0.0, 0.85, 64, 82), (0.32, 0.85, 57, 78)]},
            {"channel": 2, "program": 9, "pan": 78, "notes": [(0.92, 0.50, 88, 92)]},
        ],
        dur,
        reverb=True,
        gain=0.88,
    )
    mix_into(out, sf, 0.0, 0.85)
    # Soft power-off pitch dip
    t = t_vec(0.65)
    f = 420.0 * np.exp(-t / 0.26) + 85.0
    off_tone = np.sin(2 * math.pi * np.cumsum(f) / SR) * exp_env(t, 0.02, 0.28)
    mix_into(out, pan_stereo(off_tone, 0.0), 0.0, 0.24)
    # Single crisp poignant +1H chime
    mix_into(out, chime_note(0.54, midi_to_hz(88), 0.2, decay=0.28), 0.92, 0.52)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 65), IR_CATHEDRAL, 0.30), 6.0, 110), -2.8)


def build_sfx_closing_bell_ring() -> np.ndarray:
    # SIGNATURE CUE: Authentic 3-ring rapid brass NYSE trading floor bell!
    dur = 2.25
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    # Real NYSE bell fundamental around ~1050 Hz (rich brass shimmer) with 3 rapid energetic strikes
    strike_times = [0.0, 0.24, 0.48]
    gains = [0.85, 0.92, 1.00]
    pans = [-0.10, 0.05, 0.0]
    for st, g, p in zip(strike_times, gains, pans):
        mix_into(out, brass_bell_strike(dur - st, 1046.5, brightness=1.08, pan=p), st, g * 0.65)
        mix_into(out, brass_bell_strike(dur - st, 1054.0, brightness=0.92, pan=-p * 0.5), st, g * 0.32)
    # Subtle FluidSynth tubular bell backing for concert weight
    sf = render_midi_sf(
        "closing_bell_ring",
        [{"channel": 0, "program": 14, "pan": 64, "notes": [(0.0, 0.5, 72, 102), (0.24, 0.5, 72, 108), (0.48, 1.5, 72, 118)]}],
        dur,
        reverb=True,
        gain=0.82,
    )
    mix_into(out, sf, 0.0, 0.36)
    return normalize_peak(apply_fades(apply_reverb(soft_limit(highpass(out, 90), 1.15), IR_HALL, 0.25), 1.5, 160), -1.5)


def build_sfx_opening_bell_ring() -> np.ndarray:
    # Celebratory double brass Opening Bell + uplifting chime swell
    dur = 1.90
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    mix_into(out, brass_bell_strike(1.85, 1174.7, brightness=1.1, pan=-0.12), 0.0, 0.68)
    mix_into(out, brass_bell_strike(1.55, 1174.7, brightness=1.15, pan=0.12), 0.34, 0.78)
    sf = render_midi_sf(
        "opening_bell_ring",
        [
            {"channel": 0, "program": 14, "pan": 64, "notes": [(0.0, 1.5, 74, 100), (0.34, 1.4, 81, 108)]},
            {"channel": 1, "program": 62, "pan": 64, "cc": [(0.3, 11, 105), (1.3, 11, 35)],
             "notes": [(0.34, 1.2, 62, 92), (0.34, 1.2, 66, 88), (0.34, 1.2, 69, 94)]},
            {"channel": 2, "program": 9, "pan": 72, "notes": [(0.34, 0.6, 86, 85), (0.44, 0.6, 90, 90), (0.54, 0.8, 93, 95)]},
        ],
        dur,
        reverb=True,
        gain=0.84,
    )
    mix_into(out, sf, 0.0, 0.52)
    return normalize_peak(apply_fades(apply_reverb(soft_limit(highpass(out, 75), 1.15), IR_HALL, 0.28), 2.0, 150), -1.6)


def build_sfx_turn_start() -> np.ndarray:
    # Crisp two-note chime + subtle ticker scroll micro-clicks
    dur = 0.48
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    for i in range(4):
        mix_into(out, wood_hit(0.03, [2600 + i * 220, 4600], [0.0025, 0.0018], [0.22, 0.16], -0.4 + i * 0.26), i * 0.026, 0.52)
    mix_into(out, chime_note(0.36, midi_to_hz(76), -0.15, 0.16), 0.08, 0.62)
    mix_into(out, chime_note(0.38, midi_to_hz(83), 0.15, 0.22), 0.165, 0.78)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 140), IR_TIGHT, 0.20), 2.0, 42), -3.2)


def build_sfx_enemy_turn_start() -> np.ndarray:
    # Muted lower minor-third caution chime + subtle click
    dur = 0.46
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    mix_into(out, wood_hit(0.04, [1450, 2900], [0.004, 0.002], [0.3, 0.22], 0.0), 0.0, 0.5)
    mix_into(out, chime_note(0.32, midi_to_hz(69), 0.12, 0.15), 0.05, 0.55)
    mix_into(out, chime_note(0.34, midi_to_hz(65), -0.12, 0.19), 0.155, 0.62)
    return normalize_peak(apply_fades(lowpass(apply_reverb(highpass(out, 100), IR_TIGHT, 0.18), 3800), 2.0, 40), -3.8)


def build_sfx_earnings_ping() -> np.ndarray:
    # Bloomberg terminal telemetry double-ping + coin shimmer
    dur = 0.52
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    for off, freq, pan, g in [(0.0, 1760.0, -0.18, 0.62), (0.09, 2349.3, 0.18, 0.78)]:
        t = t_vec(0.26)
        tone = (0.85 * np.sin(2 * math.pi * freq * t) + 0.15 * np.sin(2 * math.pi * freq * 2.0 * t)) * exp_env(t, 0.0018, 0.085)
        mix_into(out, pan_stereo(tone, pan), off, g)
    mix_into(out, chime_note(0.34, 3136.0, 0.0, 0.16), 0.18, 0.28)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 240), IR_TIGHT, 0.20), 2.0, 45), -3.5)


def build_sfx_tutorial_step() -> np.ndarray:
    # Friendly encouraging warm marimba + celesta rising interval
    dur = 0.44
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    sf = render_midi_sf(
        "tutorial_step",
        [
            {"channel": 0, "program": 12, "pan": 58, "notes": [(0.0, 0.22, 72, 92), (0.085, 0.30, 79, 100)]},
            {"channel": 1, "program": 8, "pan": 72, "notes": [(0.085, 0.32, 84, 78)]},
        ],
        dur,
        reverb=True,
        gain=0.90,
    )
    mix_into(out, sf, 0.0, 0.90)
    return normalize_peak(apply_fades(highpass(out, 110), 2.0, 38), -4.0)


def build_sfx_p2p_connected() -> np.ndarray:
    # Crisp harmonic handshake triad lock-in chime
    dur = 0.62
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    triad = [(0.0, 67, -0.22), (0.075, 71, 0.0), (0.15, 74, 0.22), (0.225, 79, 0.0)]
    for off, mn, pan in triad:
        mix_into(out, chime_note(0.38, midi_to_hz(mn), pan, decay=0.18), off, 0.56)
    sf = render_midi_sf(
        "p2p_connected",
        [{"channel": 0, "program": 11, "pan": 64, "notes": [(off, 0.35, mn, 86) for off, mn, _ in triad]}],
        dur,
        reverb=True,
        gain=0.82,
    )
    mix_into(out, sf, 0.0, 0.48)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 130), IR_HALL, 0.22), 2.0, 52), -3.2)


def build_sfx_vix_alert() -> np.ndarray:
    # Tense volatility ticker alarm + subtle static pulse
    dur = 0.58
    out = np.zeros((int(dur * SR), 2), dtype=np.float64)
    for i, off in enumerate([0.0, 0.145, 0.29]):
        t = t_vec(0.11)
        f = 740.0 if i % 2 == 0 else 587.3
        s = (0.65 * signal.sawtooth(2 * math.pi * f * t, 0.5) + 0.35 * np.sin(2 * math.pi * f * t)) * exp_env(t, 0.003, 0.065)
        mix_into(out, lowpass(pan_stereo(s, -0.15 if i % 2 == 0 else 0.15), 2400), off, 0.55)
    static = bandpass(pan_stereo(RNG.standard_normal(int(0.45 * SR)), 0.0), 1800, 6200) * exp_env(t_vec(0.45), 0.01, 0.20)[:, None]
    mix_into(out, static, 0.0, 0.14)
    return normalize_peak(apply_fades(apply_reverb(highpass(out, 110), IR_TIGHT, 0.16), 2.0, 35), -3.2)


# ---------------------------------------------------------------------------
# Cue Registry (44 Cues Total)
# ---------------------------------------------------------------------------

CueSpec = Tuple[str, str, str, str, Callable[[], np.ndarray]]

CUES: List[CueSpec] = [
    # UI, Navigation & Camera (12)
    ("sfx_ui_click", "ui", "UI Click", "Crisp mechanical keycap tick for buttons and tabs.", build_sfx_ui_click),
    ("sfx_ui_hover", "ui", "UI Hover", "Delicate high micro-tick on pointer hover.", build_sfx_ui_hover),
    ("sfx_ui_confirm", "ui", "Order Confirm", "Execute-order harmonic double tick.", build_sfx_ui_confirm),
    ("sfx_ui_draft_pick", "ui", "Draft Pick", "Card-lock snap with warm marimba fifth.", build_sfx_ui_draft_pick),
    ("sfx_ui_drawer_open", "ui", "Drawer Open", "Soft upward velvet paper-slide whoosh.", build_sfx_ui_drawer_open),
    ("sfx_ui_drawer_close", "ui", "Drawer Close", "Soft downward velvet paper-slide whoosh.", build_sfx_ui_drawer_close),
    ("sfx_ui_invalid", "ui", "Invalid Action", "Muted double-buzz error tone.", build_sfx_ui_invalid),
    ("sfx_cam_switch", "ui", "Camera Switch", "Camera shutter click and subtle lens whirr.", build_sfx_cam_switch),
    ("sfx_unit_select", "ui", "Unit Select", "Clean wooden tabletop piece pick-up clack.", build_sfx_unit_select),
    ("sfx_unit_place", "ui", "Unit Place", "Weighted wooden standee drop onto tile.", build_sfx_unit_place),
    ("sfx_undo_move", "ui", "Undo Move", "Crisp reverse-whoosh with tile snap-back.", build_sfx_undo_move),
    ("sfx_deploy_lock", "ui", "Deploy Lock", "Magnetic lock latch and affirmative chime.", build_sfx_deploy_lock),

    # Movement, Flanks & Map Objectives (7)
    ("sfx_move_step_light", "movement", "Move (Light)", "Quick wooden standee slide and tap for 1x1 units.", build_sfx_move_step_light),
    ("sfx_move_step_heavy", "movement", "Move (Heavy 2x2)", "Resonant tabletop thud with bass weight for Signatures.", build_sfx_move_step_heavy),
    ("sfx_flank_cross_toll", "movement", "Flank Toll", "Metallic turnstile latch click and toll chime (-3 MOV).", build_sfx_flank_cross_toll),
    ("sfx_exchange_capture", "movement", "Exchange Capture", "Bright stock-bell ding with rising brass/vibe chord.", build_sfx_exchange_capture),
    ("sfx_monopoly_tick", "movement", "Monopoly Tick", "Escalating harmonic bell for 1/3, 2/3, 3/3 countdown.", build_sfx_monopoly_tick),
    ("sfx_monopoly_warning", "movement", "Monopoly Warning", "Urgent double bell and low orchestral warning stab.", build_sfx_monopoly_warning),
    ("sfx_fow_reveal", "movement", "Forecast Reveal", "Sonar/radar ping shimmer when spotting concealed units.", build_sfx_fow_reveal),

    # Combat & Damage (8)
    ("sfx_atk_melee", "combat", "Melee Attack", "Punchy blade/impact slash and tabletop clack.", build_sfx_atk_melee),
    ("sfx_atk_ranged", "combat", "Ranged Attack", "Crisp laser/dart zip with snappy impact pop.", build_sfx_atk_ranged),
    ("sfx_atk_siege", "combat", "Siege Artillery", "Deep mortar launch thump and distant boom.", build_sfx_atk_siege),
    ("sfx_hit_crit", "combat", "Critical Hit", "Glass shatter with mechanical cash-register cha-ching!", build_sfx_hit_crit),
    ("sfx_hit_miss", "combat", "Miss", "Quick Doppler air whoosh.", build_sfx_hit_miss),
    ("sfx_shield_block", "combat", "Shield Block", "Metallic ceramic clang deflection.", build_sfx_shield_block),
    ("sfx_model_ko", "combat", "Model KO", "Downward pop and bouncing piece rattle.", build_sfx_model_ko),
    ("sfx_unit_defeat", "combat", "Unit Defeat", "Dramatic shatter, sub drop, and fading somber chime.", build_sfx_unit_defeat),

    # Hype Economy, Goddesses, Signatures, Executives & Events (17)
    ("sfx_hype_gain", "hype", "Hype Gain", "Ascending coin/sparkle arpeggio chime.", build_sfx_hype_gain),
    ("sfx_hype_drain", "hype", "Hype Drain", "Descending power-down warble.", build_sfx_hype_drain),
    ("sfx_hyperscale_transform", "hype", "Hyperscale Transform", "Dramatic anime power surge, choir chord, and supersaw swell.", build_sfx_hyperscale_transform),
    ("sfx_hyperscale_revert", "hype", "Hyperscale Revert", "Power-down de-energize sweep and fading choir sigh.", build_sfx_hyperscale_revert),
    ("sfx_cutin_ultimate", "hype", "Ultimate Cut-In", "Anime blade slash, orchestra/choir hit, and sub boom.", build_sfx_cutin_ultimate),
    ("sfx_skill_buff_heal", "skill", "Buff / Heal Skill", "Warm shimmering harp arpeggio and voice oohs swell.", build_sfx_skill_buff_heal),
    ("sfx_skill_debuff_freeze", "skill", "Debuff / Freeze Skill", "Digital glitch lock stutter and icy crystal snap.", build_sfx_skill_debuff_freeze),
    ("sfx_skill_steal_hijack", "skill", "Takeover / Steal", "Corporate stamp thud and hostile takeover siren chirp.", build_sfx_skill_steal_hijack),
    ("sfx_sunset_sacrifice", "skill", "Sunset Sacrifice", "Melancholic power-off choir fade and +1H ding.", build_sfx_sunset_sacrifice),
    ("sfx_closing_bell_ring", "event", "Closing Bell", "Authentic 3-ring rapid brass NYSE trading floor bell.", build_sfx_closing_bell_ring),
    ("sfx_opening_bell_ring", "event", "Opening Bell", "Resonant double brass Opening Bell with chime swell.", build_sfx_opening_bell_ring),
    ("sfx_turn_start", "event", "Turn Start", "Crisp two-note chime with ticker scroll clicks.", build_sfx_turn_start),
    ("sfx_enemy_turn_start", "event", "Opponent Turn", "Muted minor-third caution chime.", build_sfx_enemy_turn_start),
    ("sfx_earnings_ping", "event", "Earnings Ping", "Bloomberg telemetry double-ping and coin shimmer.", build_sfx_earnings_ping),
    ("sfx_tutorial_step", "event", "Tutorial Step", "Encouraging warm marimba and celesta interval.", build_sfx_tutorial_step),
    ("sfx_p2p_connected", "event", "P2P Connected", "Harmonic handshake triad lock-in chime.", build_sfx_p2p_connected),
    ("sfx_vix_alert", "event", "VIX Alert", "Tense volatility ticker alarm pulse.", build_sfx_vix_alert),
]


def encode_dual(wav_path: Path, ogg_path: Path, mp3_path: Path) -> None:
    cmd_ogg = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(wav_path),
        "-c:a", "libopus", "-b:a", "64k", "-vbr", "on",
        "-compression_level", "10", "-application", "audio",
        str(ogg_path),
    ]
    cmd_mp3 = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(wav_path),
        "-c:a", "libmp3lame", "-b:a", "96k", "-ar", "44100",
        str(mp3_path),
    ]
    subprocess.run(cmd_ogg, check=True)
    subprocess.run(cmd_mp3, check=True)


def probe_duration(path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        text=True,
    ).strip()
    return round(float(out), 3)


def main() -> None:
    OUT_SFX_DIR.mkdir(parents=True, exist_ok=True)
    SCRATCH_DIR.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)

    print(f"[build_sfx] Using SoundFont: {SOUNDFONT_PATH}")
    print(f"[build_sfx] Building {len(CUES)} SFX cues -> {OUT_SFX_DIR}")

    manifest_cues = []
    total_bytes = 0

    for idx, (cue_id, category, label, desc, builder) in enumerate(CUES, start=1):
        audio = builder()
        # Final safety clamp
        audio = np.clip(ensure_stereo(audio), -0.99, 0.99)
        wav_path = SCRATCH_DIR / f"{cue_id}.wav"
        ogg_path = OUT_SFX_DIR / f"{cue_id}.ogg"
        mp3_path = OUT_SFX_DIR / f"{cue_id}.mp3"

        write_wav_stereo(wav_path, audio)
        encode_dual(wav_path, ogg_path, mp3_path)

        dur = probe_duration(ogg_path)
        sz_ogg = ogg_path.stat().st_size
        sz_mp3 = mp3_path.stat().st_size
        total_bytes += sz_ogg + sz_mp3

        manifest_cues.append({
            "id": cue_id,
            "category": category,
            "label": label,
            "description": desc,
            "durationSec": dur,
            "ogg": f"assets/audio/sfx/{cue_id}.ogg",
            "mp3": f"assets/audio/sfx/{cue_id}.mp3",
        })
        print(f"  [{idx:02d}/{len(CUES)}] {cue_id:<26} {dur:5.3f}s  ogg={sz_ogg/1024:5.1f}KB  mp3={sz_mp3/1024:5.1f}KB")

    manifest = {
        "schema_version": "1.0.0",
        "cues": manifest_cues,
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    total_mb = total_bytes / (1024.0 * 1024.0)
    print(f"[build_sfx] Wrote {MANIFEST_PATH} ({len(manifest_cues)} cues)")
    print(f"[build_sfx] Total SFX size (OGG + MP3): {total_mb:.2f} MB")


if __name__ == "__main__":
    main()
