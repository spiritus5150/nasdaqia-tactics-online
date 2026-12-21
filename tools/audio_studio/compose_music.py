#!/usr/bin/env python3
"""
AAA Soundtrack Composition & Mastering Engine for Nasdaqia Tactics Online v1.

Combines:
  - Real sampled SoundFont instrumentation via mido + FluidSynth
    (MuseScore_General_Full.sf3 + optional FluidR3_GM.sf2)
  - Custom Python/NumPy/SciPy analog electronic DSP layers (punchy kicks,
    squelchy TB-303 acid bass, gated snares, industrial anvils, NYSE brass bells,
    ticker clicks, sidechain pumping)
  - Multi-voice vocal-tract formant choir & rhythmic Latin chanting via choir_synth.py
  - Studio mastering: M/S bass mono-ing & gentle stereo widening, bus glue compression,
    seamless tail-wrapping loop stitching, EBU R128 -14 LUFS / -1 dBTP normalization
  - Dual export: .ogg (libopus 80k @ 48kHz) + .mp3 (libmp3lame 96k @ 44.1kHz)

Outputs:
  - public/assets/audio/music/<track_id>.{ogg,mp3}
  - public/data/music_manifest.json
Intermediate MIDI/WAV renders stay in the scratch directory, never inside the repo.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import subprocess
import sys
import time
import wave
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Sequence

import mido
import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt

# Ensure local import works regardless of CWD
SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))
import choir_synth as cs  # noqa: E402

REPO_ROOT = SCRIPT_DIR.parent.parent
MUSIC_OUT_DIR = REPO_ROOT / "public" / "assets" / "audio" / "music"
MANIFEST_PATH = REPO_ROOT / "public" / "data" / "music_manifest.json"
SCRATCH_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/audio_build"
)

SF_MUSESCORE = "/usr/share/sounds/sf3/MuseScore_General_Full.sf3"
SF_FLUID = "/usr/share/sounds/sf2/FluidR3_GM.sf2"
SR = 44100
TPB = 480  # MIDI ticks per quarter-note beat


# ---------------------------------------------------------------------------
# Music Theory Helpers
# ---------------------------------------------------------------------------

NOTE_OFFSETS = {
    "C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3,
    "E": 4, "F": 5, "F#": 6, "Gb": 6, "G": 7, "G#": 8,
    "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11,
}

CHORD_INTERVALS: dict[str, list[int]] = {
    "maj": [0, 4, 7],
    "min": [0, 3, 7],
    "m": [0, 3, 7],
    "dim": [0, 3, 6],
    "aug": [0, 4, 8],
    "5": [0, 7, 12],
    "sus2": [0, 2, 7],
    "sus4": [0, 5, 7],
    "maj7": [0, 4, 7, 11],
    "m7": [0, 3, 7, 10],
    "7": [0, 4, 7, 10],
    "m9": [0, 3, 7, 10, 14],
    "maj9": [0, 4, 7, 11, 14],
    "9": [0, 4, 7, 10, 14],
    "add9": [0, 4, 7, 14],
    "m6": [0, 3, 7, 9],
    "6": [0, 4, 7, 9],
    "7#9": [0, 4, 7, 10, 15],
    "m7b5": [0, 3, 6, 10],
    "dim7": [0, 3, 6, 9],
}


def note(name: str, octave: int) -> int:
    return (octave + 1) * 12 + NOTE_OFFSETS[name]


def chord(root: str, quality: str = "maj", octave: int = 4, inversion: int = 0) -> list[int]:
    r = note(root, octave)
    notes = [r + iv for iv in CHORD_INTERVALS[quality]]
    for _ in range(inversion):
        notes[0] += 12
        notes.sort()
    return notes


def parse_chord_sym(sym: str, octave: int = 4, inversion: int = 0) -> tuple[str, list[int]]:
    m = re.match(r"^([A-G][#b]?)(.*)$", sym)
    if not m:
        raise ValueError(f"Bad chord symbol: {sym}")
    root, q = m.group(1), m.group(2) or "maj"
    if q not in CHORD_INTERVALS:
        q = "maj"
    return root, chord(root, q, octave, inversion)


# ---------------------------------------------------------------------------
# Expressive MIDI Score Builder
# ---------------------------------------------------------------------------

class ScoreBuilder:
    def __init__(self, bpm: float, total_bars: float, beats_per_bar: int = 4, swing: float = 0.0, seed: int = 42):
        self.bpm = bpm
        self.total_bars = total_bars
        self.beats_per_bar = beats_per_bar
        self.total_beats = total_bars * beats_per_bar
        self.total_sec = self.total_beats * (60.0 / bpm)
        self.swing = swing  # 0.0 straight, 0.12-0.20 jazz/funk eighth swing
        self.rng = np.random.default_rng(seed)
        self.events: dict[int, list[tuple[int, int, mido.Message]]] = {}  # ch -> [(tick, prio, msg)]
        self.programs: dict[int, tuple[int, int]] = {}  # ch -> (bank, program)

    def _beat_to_tick(self, beat: float, humanize_ms: float = 0.0) -> int:
        # Apply gentle 8th-note swing only to offbeat 8ths
        b = beat
        if self.swing > 0.0:
            frac = b % 1.0
            if 0.45 < frac < 0.55:
                b += self.swing
        tick = int(round(b * TPB))
        if humanize_ms > 0.0:
            ms_per_tick = (60000.0 / self.bpm) / TPB
            tick += int(round(self.rng.normal(0.0, humanize_ms * 0.45) / ms_per_tick))
        return max(0, tick)

    def setup_channel(
        self,
        ch: int,
        program: int,
        vol: int = 100,
        pan: int = 64,
        reverb: int = 45,
        chorus: int = 15,
        expr: int = 115,
        bank: int = 0,
    ) -> None:
        self.events.setdefault(ch, [])
        self.programs[ch] = (bank, program)
        if bank > 0 and ch != 9:
            self.events[ch].append((0, 0, mido.Message("control_change", channel=ch, control=0, value=bank)))
        self.events[ch].append((0, 1, mido.Message("program_change", channel=ch, program=program)))
        self.events[ch].append((0, 2, mido.Message("control_change", channel=ch, control=7, value=int(np.clip(vol, 0, 127)))))
        self.events[ch].append((0, 2, mido.Message("control_change", channel=ch, control=10, value=int(np.clip(pan, 0, 127)))))
        self.events[ch].append((0, 2, mido.Message("control_change", channel=ch, control=91, value=int(np.clip(reverb, 0, 127)))))
        self.events[ch].append((0, 2, mido.Message("control_change", channel=ch, control=93, value=int(np.clip(chorus, 0, 127)))))
        self.events[ch].append((0, 2, mido.Message("control_change", channel=ch, control=11, value=int(np.clip(expr, 0, 127)))))

    def cc(self, ch: int, beat: float, control: int, value: int) -> None:
        t = self._beat_to_tick(beat)
        self.events.setdefault(ch, []).append(
            (t, 2, mido.Message("control_change", channel=ch, control=control, value=int(np.clip(value, 0, 127))))
        )

    def expr_ramp(self, ch: int, b_start: float, b_end: float, v_start: int, v_end: int, steps: int = 8) -> None:
        for i in range(steps + 1):
            frac = i / max(1, steps)
            b = b_start + (b_end - b_start) * frac
            v = int(round(v_start + (v_end - v_start) * frac))
            self.cc(ch, b, 11, v)

    def pitch_bend(self, ch: int, beat: float, value: int) -> None:
        t = self._beat_to_tick(beat)
        self.events.setdefault(ch, []).append(
            (t, 2, mido.Message("pitchwheel", channel=ch, pitch=int(np.clip(value, -8192, 8191))))
        )

    def add_note(
        self,
        ch: int,
        pitch: int,
        beat: float,
        dur: float,
        vel: int = 92,
        humanize_ms: float = 4.0,
        vel_jit: int = 4,
    ) -> None:
        p = int(np.clip(pitch, 0, 127))
        v = int(np.clip(vel + (self.rng.integers(-vel_jit, vel_jit + 1) if vel_jit > 0 else 0), 12, 127))
        t0 = self._beat_to_tick(beat, humanize_ms=humanize_ms if ch != 9 else min(humanize_ms, 2.0))
        t1 = max(t0 + 18, self._beat_to_tick(beat + dur, humanize_ms=0.0))
        self.events.setdefault(ch, []).append((t0, 4, mido.Message("note_on", channel=ch, note=p, velocity=v)))
        self.events[ch].append((t1, 3, mido.Message("note_off", channel=ch, note=p, velocity=0)))

    def add_chord(
        self,
        ch: int,
        pitches: Sequence[int],
        beat: float,
        dur: float,
        vel: int = 80,
        strum_beats: float = 0.0,
        humanize_ms: float = 5.0,
    ) -> None:
        for i, p in enumerate(pitches):
            self.add_note(ch, p, beat + i * strum_beats, max(0.08, dur - i * strum_beats), vel=vel, humanize_ms=humanize_ms)

    def add_drum(self, note_num: int, beat: float, vel: int = 100, humanize_ms: float = 2.0, vel_jit: int = 5) -> None:
        self.add_note(9, note_num, beat, 0.14, vel=vel, humanize_ms=humanize_ms, vel_jit=vel_jit)

    def write_midi(self, path: Path, tempo_changes: Sequence[tuple[float, float]] | None = None) -> None:
        mid = mido.MidiFile(ticks_per_beat=TPB)
        meta = mido.MidiTrack()
        mid.tracks.append(meta)
        meta_ev: list[tuple[int, mido.MetaMessage]] = [
            (0, mido.MetaMessage("time_signature", numerator=self.beats_per_bar, denominator=4)),
            (0, mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(self.bpm))),
        ]
        if tempo_changes:
            for b, new_bpm in tempo_changes:
                meta_ev.append((self._beat_to_tick(b), mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(new_bpm))))
        meta_ev.sort(key=lambda x: x[0])
        last_t = 0
        for t, msg in meta_ev:
            msg.time = max(0, t - last_t)
            meta.append(msg)
            last_t = t
        meta.append(mido.MetaMessage("end_of_track", time=0))

        for ch in sorted(self.events.keys()):
            tr = mido.MidiTrack()
            mid.tracks.append(tr)
            evs = sorted(self.events[ch], key=lambda x: (x[0], x[1]))
            last_t = 0
            for t, _, msg in evs:
                tr.append(msg.copy(time=max(0, t - last_t)))
                last_t = t
            tr.append(mido.MetaMessage("end_of_track", time=0))

        path.parent.mkdir(parents=True, exist_ok=True)
        mid.save(str(path))


def add_nasdaqia_leitmotif(
    sb: ScoreBuilder,
    ch: int,
    root_name: str,
    octave: int,
    bar_start: int,
    vel: int = 96,
    minor: bool = True,
    answer: bool = True,
) -> None:
    """
    Signature Nasdaqia 2-bar Wall Street / JRPG heroic fanfare motif:
    Ascending [1 -> 5 -> b7 -> 8] call with crisp syncopation + answering cadence.
    """
    r = note(root_name, octave)
    b0 = bar_start * 4.0
    third = 3 if minor else 4
    call = [
        (0.0, r, 0.75),
        (0.75, r + 7, 0.75),
        (1.5, r + 10, 0.5),
        (2.0, r + 12, 1.25),
        (3.25, r + 10, 0.5),
    ]
    for off, p, d in call:
        sb.add_note(ch, p, b0 + off, d, vel=vel, humanize_ms=2.5)
    if answer:
        b1 = (bar_start + 1) * 4.0
        resp = [
            (0.0, r + 7, 0.75),
            (0.75, r + 5, 0.5),
            (1.25, r + third, 0.75),
            (2.0, r + 7, 1.75),
        ]
        for off, p, d in resp:
            sb.add_note(ch, p, b1 + off, d, vel=max(40, vel - 4), humanize_ms=2.5)


# ---------------------------------------------------------------------------
# Custom Analog Electronic DSP Layers (Kick, Acid 303, Gated Snare, Anvil, Bells)
# ---------------------------------------------------------------------------

def _add_stereo(buf: np.ndarray, start_s: float, chunk: np.ndarray, gain: float = 1.0, pan: float = 0.0, wrap: bool = True) -> None:
    total_n = buf.shape[0]
    if chunk.ndim == 1:
        ang = (float(np.clip(pan, -1.0, 1.0)) + 1.0) * math.pi * 0.25
        st = np.stack([chunk * math.cos(ang), chunk * math.sin(ang)], axis=1) * gain
    else:
        st = chunk * gain
    idx0 = int(round(start_s * SR))
    cn = st.shape[0]
    if wrap:
        pos = idx0 % total_n
        first = min(cn, total_n - pos)
        buf[pos:pos + first] += st[:first]
        if first < cn:
            rem = min(cn - first, total_n)
            buf[:rem] += st[first:first + rem]
    else:
        dst0 = max(0, idx0)
        src0 = max(0, -idx0)
        copy_n = min(cn - src0, total_n - dst0)
        if copy_n > 0:
            buf[dst0:dst0 + copy_n] += st[src0:src0 + copy_n]


def synth_kick(dur_s: float = 0.34, f_start: float = 152.0, f_end: float = 47.0, click: float = 0.38, drive: float = 1.35) -> np.ndarray:
    n = int(dur_s * SR)
    t = np.arange(n) / SR
    f = f_end + (f_start - f_end) * np.exp(-t / 0.036)
    phase = 2.0 * math.pi * np.cumsum(f) / SR
    body = np.sin(phase) * np.exp(-t / 0.145)
    # Crisp transient beater click
    rng = np.random.default_rng(7)
    clk_n = int(0.012 * SR)
    clk = np.zeros(n)
    clk[:clk_n] = sosfilt(butter(2, 1900.0 / (SR * 0.5), "highpass", output="sos"), rng.normal(0, 1, clk_n)) * np.exp(-np.arange(clk_n) / (0.003 * SR)) * click
    raw = body + clk
    return np.tanh(raw * drive) / math.tanh(drive)


def synth_clap(dur_s: float = 0.18) -> np.ndarray:
    n = int(dur_s * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(19)
    raw = rng.normal(0, 1, n)
    bp = sosfilt(butter(2, [950.0 / (SR * 0.5), 3400.0 / (SR * 0.5)], "bandpass", output="sos"), raw)
    # Triple micro-burst envelope for authentic 909 clap
    env = np.zeros(n)
    for d_ms, w in [(0, 1.0), (11, 0.85), (22, 0.72)]:
        i0 = int(d_ms * 0.001 * SR)
        env[i0:] += w * np.exp(-(t[:n - i0]) / 0.052) * np.exp(-((t[:n - i0]) ** 2) / 0.004)
    tail = np.exp(-t / 0.055) * 0.55
    return np.clip(bp * (env * 0.42 + tail), -1.0, 1.0)


def synth_gated_snare(dur_s: float = 0.36) -> np.ndarray:
    """Classic 80s Outrun Synthwave punchy gated reverb snare."""
    n = int(dur_s * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(31)
    # Pitched body
    body_f = 185.0 + 160.0 * np.exp(-t / 0.024)
    body = np.sin(2.0 * math.pi * np.cumsum(body_f) / SR) * np.exp(-t / 0.085) * 0.72
    # Snare wires + dense gated plate burst
    noise = sosfilt(butter(2, [650.0 / (SR * 0.5), 6800.0 / (SR * 0.5)], "bandpass", output="sos"), rng.normal(0, 1, n))
    gate_env = np.where(t < 0.21, 1.0 - 0.25 * (t / 0.21), np.exp(-(t - 0.21) / 0.025))
    snare = body + noise * gate_env * 0.56
    return np.tanh(snare * 1.45) / math.tanh(1.45)


_ACID_NOTE_CACHE: dict[tuple[int, int, int, int, int, int], np.ndarray] = {}


def synth_acid_note(midi_note: int, dur_s: float, cutoff_start: float = 280.0, cutoff_peak: float = 2600.0, res: float = 0.78, accent: float = 1.0) -> np.ndarray:
    """Squelchy resonant TB-303 style sawtooth filter-sweep note (quantized cache for fast 2-3 min renders)."""
    key = (
        int(midi_note),
        int(round(dur_s * 100.0)),
        int(round(cutoff_start / 30.0)),
        int(round(cutoff_peak / 80.0)),
        int(round(res * 40.0)),
        int(round(accent * 20.0)),
    )
    cached = _ACID_NOTE_CACHE.get(key)
    if cached is not None:
        return cached
    n = max(128, int(dur_s * SR))
    t = np.arange(n) / SR
    f0 = cs.midi_to_hz(midi_note)
    # Sawtooth via polyBLEP-like bounded harmonics (zero aliasing squelch!)
    phase = (f0 * t) % 1.0
    max_h = min(40, int(SR * 0.42 / f0))
    saw = np.zeros(n)
    two_pi_p = 2.0 * math.pi * phase
    for k in range(1, max_h + 1):
        saw += ((-1) ** (k + 1)) * np.sin(two_pi_p * k) / k
    saw *= 0.62

    # Fast resonant state-variable lowpass sweep (classic 303 rubber squelch!)
    env_f = np.exp(-t / (0.095 if accent > 1.0 else 0.125))
    cutoffs = np.clip(cutoff_start + (cutoff_peak - cutoff_start) * env_f * accent, 90.0, 6200.0)
    # Block-rate SVF approximation (super fast & smooth!)
    out = np.zeros(n)
    low = 0.0
    band = 0.0
    q = float(np.clip(1.0 - res, 0.14, 0.85))
    blk = 64
    for i in range(0, n, blk):
        j = min(n, i + blk)
        fc = float(cutoffs[i])
        f_coef = min(0.85, 2.0 * math.sin(math.pi * fc / SR))
        for k in range(i, j):
            low += f_coef * band
            high = saw[k] - low - q * band
            band += f_coef * high
            out[k] = low
    # Subtle soft diode clipping for authentic acid bite
    amp_env = np.minimum(1.0, t / 0.004) * np.exp(-t / max(0.11, dur_s * 0.82))
    out = np.tanh(out * (1.85 * accent)) / math.tanh(1.85 * accent) * amp_env
    if len(_ACID_NOTE_CACHE) < 2048:
        _ACID_NOTE_CACHE[key] = out
    return out


def synth_anvil_hit(dur_s: float = 0.95, pitch_scale: float = 1.0) -> np.ndarray:
    """Heavy industrial steel foundry anvil clang."""
    n = int(dur_s * SR)
    t = np.arange(n) / SR
    ratios = [1.0, 1.59, 2.14, 2.81, 3.63, 4.72]
    amps = [0.45, 0.34, 0.28, 0.22, 0.15, 0.10]
    decays = [0.34, 0.26, 0.21, 0.17, 0.12, 0.08]
    base = 520.0 * pitch_scale
    out = np.zeros(n)
    for r, a, d in zip(ratios, amps, decays):
        out += a * np.sin(2.0 * math.pi * base * r * t) * np.exp(-t / d)
    # Initial hammer strike crunch
    rng = np.random.default_rng(101)
    crunch = sosfilt(butter(2, [1800.0 / (SR * 0.5), 7800.0 / (SR * 0.5)], "bandpass", output="sos"), rng.normal(0, 1, n)) * np.exp(-t / 0.018) * 0.55
    low_thud = np.sin(2.0 * math.pi * (110.0 * np.exp(-t / 0.04) + 55.0) * t) * np.exp(-t / 0.09) * 0.48
    return np.tanh((out * 0.72 + crunch + low_thud) * 1.4) / math.tanh(1.4)


def synth_nyse_bell(dur_s: float = 0.65, base_hz: float = 1320.0) -> np.ndarray:
    """Authentic bright brass NYSE trading-floor bell ping."""
    n = int(dur_s * SR)
    t = np.arange(n) / SR
    partials = [(1.0, 0.55, 0.38), (2.01, 0.34, 0.24), (2.76, 0.24, 0.18), (4.07, 0.14, 0.11), (5.43, 0.09, 0.07)]
    out = np.zeros(n)
    for mult, a, d in partials:
        out += a * np.sin(2.0 * math.pi * base_hz * mult * t) * np.exp(-t / d)
    # Crisp striker attack
    out += 0.22 * np.sin(2.0 * math.pi * base_hz * 6.8 * t) * np.exp(-t / 0.009)
    return out * 0.68


def synth_ticker_click(dur_s: float = 0.028, pitch_hz: float = 3400.0) -> np.ndarray:
    """Subtle crisp mechanical stock-ticker tick."""
    n = int(dur_s * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(int(pitch_hz))
    noise = sosfilt(butter(2, [2400.0 / (SR * 0.5), 7200.0 / (SR * 0.5)], "bandpass", output="sos"), rng.normal(0, 1, n))
    ping = np.sin(2.0 * math.pi * pitch_hz * t) * 0.35
    return (noise * 0.45 + ping) * np.exp(-t / 0.0045)


def synth_crash_sweep(dur_s: float = 4.2) -> np.ndarray:
    """Dramatic descending market-crash synth sweep for defeat sting."""
    n = int(dur_s * SR)
    t = np.arange(n) / SR
    # Dual detuned sawtooth falling from D4 down to D1 with closing filter
    f1 = 293.66 * (0.12 ** (np.clip(t / 2.6, 0.0, 1.0) ** 0.72))
    f2 = f1 * 1.008
    p1 = 2.0 * math.pi * np.cumsum(f1) / SR
    p2 = 2.0 * math.pi * np.cumsum(f2) / SR
    sig = np.zeros(n)
    for k in range(1, 14):
        sig += (np.sin(p1 * k) + np.sin(p2 * k)) / k * 0.35
    # Low sub drop
    sub_f = 95.0 * (0.34 ** np.clip(t / 1.9, 0.0, 1.0))
    sub = np.sin(2.0 * math.pi * np.cumsum(sub_f) / SR) * np.exp(-t / 2.4) * 0.65
    sos = butter(2, 1100.0 / (SR * 0.5), "lowpass", output="sos")
    out = sosfilt(sos, sig) * np.exp(-t / 1.85) * 0.55 + sub
    return np.tanh(out * 1.35) / math.tanh(1.35)


def apply_sidechain_pump(audio: np.ndarray, bpm: float, depth: float = 0.28, beat_offset: float = 0.0) -> np.ndarray:
    """Subtle quarter-note sidechain pump for electronic groove cohesion."""
    n = audio.shape[0]
    spb = 60.0 / bpm
    t = np.arange(n) / SR - beat_offset * spb
    phase = (t / spb) % 1.0
    # Duck cleanly on beat 0, recover smoothly over ~38% of the beat
    gain = 1.0 - depth * np.exp(-phase / 0.14) * np.minimum(1.0, phase / 0.015 + 0.25)
    return audio * gain[:, None]


# ---------------------------------------------------------------------------
# Rendering & Mastering Pipeline
# ---------------------------------------------------------------------------

def read_wav_stereo(path: Path) -> np.ndarray:
    with wave.open(str(path), "rb") as wf:
        ch = wf.getnchannels()
        sw = wf.getsampwidth()
        frames = wf.getnframes()
        raw = wf.readframes(frames)
    if sw == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sw == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported sample width: {sw}")
    if ch == 1:
        data = np.stack([data, data], axis=1)
    else:
        data = data.reshape(-1, ch)[:, :2]
    return data


def write_wav_stereo(path: Path, data: np.ndarray, sr: int = SR) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    clipped = np.clip(data, -1.0, 1.0)
    pcm = (clipped * 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())


def render_fluidsynth(mid_path: Path, wav_path: Path, soundfont: str = SF_MUSESCORE, gain: float = 0.72, reverb_room: float = 0.58, reverb_level: float = 0.52) -> np.ndarray:
    wav_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "fluidsynth", "-ni", "-T", "wav",
        "-g", f"{gain:.2f}",
        "-R", "1", "-C", "1",
        "-o", f"synth.reverb.room-size={reverb_room:.2f}",
        "-o", "synth.reverb.damp=0.42",
        "-o", f"synth.reverb.level={reverb_level:.2f}",
        "-o", "synth.chorus.depth=5.0",
        "-o", "synth.chorus.level=0.9",
        "-r", str(SR),
        "-F", str(wav_path),
        soundfont,
        str(mid_path),
    ]
    res = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"FluidSynth failed ({mid_path.name}): {res.stderr[-400:]}")
    return read_wav_stereo(wav_path)


def loop_wrap_audio(audio: np.ndarray, target_n: int, xfade_ms: float = 16.0) -> np.ndarray:
    """Fold trailing reverb/release tail into the beginning of the loop for seamless playback."""
    if audio.shape[0] < target_n:
        padded = np.zeros((target_n, 2), dtype=np.float32)
        padded[:audio.shape[0]] = audio
        return padded
    out = audio[:target_n].copy()
    tail = audio[target_n:]
    if tail.shape[0] > 0:
        wrap_n = min(tail.shape[0], target_n)
        # Gentle fade-out on tail end if clipped by FluidSynth stop
        env = np.ones(wrap_n, dtype=np.float32)
        fn = min(wrap_n, int(0.08 * SR))
        if fn > 0:
            env[-fn:] = np.linspace(1.0, 0.0, fn)
        out[:wrap_n] += tail[:wrap_n] * env[:, None]
    # Micro crossfade at loop seam to eliminate zero-crossing click
    xf = min(int(xfade_ms * 0.001 * SR), target_n // 16)
    if xf > 8:
        t = np.linspace(0.0, 1.0, xf, dtype=np.float32)[:, None]
        # Blend last xf samples softly toward start
        out[-xf:] = out[-xf:] * (1.0 - 0.15 * t) + out[:xf] * (0.15 * t)
    return out


def master_bus_polish(audio: np.ndarray, widen: float = 0.14, is_loop: bool = True) -> np.ndarray:
    """Gentle studio bus polish: sub HPF, mono bass <150Hz, subtle M/S width, soft-knee glue."""
    out = audio.astype(np.float64)
    # Remove sub-28Hz rumble
    sos_hp = butter(2, 28.0 / (SR * 0.5), "highpass", output="sos")
    out[:, 0] = sosfilt(sos_hp, out[:, 0])
    out[:, 1] = sosfilt(sos_hp, out[:, 1])

    # Keep bass (<150Hz) tight and centered; gently widen mids/highs
    mid = 0.5 * (out[:, 0] + out[:, 1])
    side = 0.5 * (out[:, 0] - out[:, 1])
    sos_side_hp = butter(2, 155.0 / (SR * 0.5), "highpass", output="sos")
    side = sosfilt(sos_side_hp, side) * (1.0 + widen)
    out[:, 0] = mid + side
    out[:, 1] = mid - side

    # Gentle bus glue compression (soft tanh knee around peaks)
    rms = float(np.sqrt(np.mean(out * out))) + 1e-9
    target_rms = 0.19
    scale = min(3.2, target_rms / rms)
    out *= scale
    out = np.tanh(out * 0.92) / math.tanh(0.92)

    if not is_loop:
        # Clean graceful fade-out on last 0.45s of one-shots
        fn = min(int(0.45 * SR), out.shape[0] // 4)
        if fn > 0:
            fade = (np.linspace(1.0, 0.0, fn) ** 1.4)[:, None]
            out[-fn:] *= fade
    else:
        # Gentle 4ms fade guard won't hurt loop energy but ensures zero DC pop
        pass

    peak = float(np.max(np.abs(out))) + 1e-9
    if peak > 0.94:
        out *= 0.94 / peak
    return out.astype(np.float32)


def export_mastered_formats(wav_path: Path, ogg_path: Path, mp3_path: Path, is_loop: bool = True) -> float:
    """Loudness normalize (-14 LUFS / -1 dBTP for loops, peak-safe RMS norm for stings) & encode OGG+MP3."""
    ogg_path.parent.mkdir(parents=True, exist_ok=True)
    mp3_path.parent.mkdir(parents=True, exist_ok=True)

    if is_loop:
        af_norm = "loudnorm=I=-14.0:TP=-1.0:LRA=11.0"
        # Two-pass loudnorm measurement for ultra-accurate, transparent loudness
        p1 = subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-i", str(wav_path), "-af", f"{af_norm}:print_format=json", "-f", "null", "-"],
            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, check=False,
        )
        m = re.search(r"\{[^{}]*input_i[^{}]*\}", p1.stderr, re.DOTALL)
        if m:
            stats = json.loads(m.group(0))
            af = (
                f"loudnorm=I=-14.0:TP=-1.0:LRA=11.0:"
                f"measured_I={stats['input_i']}:measured_TP={stats['input_tp']}:"
                f"measured_LRA={stats['input_lra']}:measured_thresh={stats['input_thresh']}:"
                f"offset={stats['target_offset']}:linear=true"
            )
        else:
            af = "loudnorm=I=-14.0:TP=-1.0:LRA=11.0"
    else:
        # Short one-shots: transparent loudness match with headroom against lossy Opus/MP3 overshoot
        af = "highpass=f=30,volume=-2.2dB,alimiter=limit=0.82:attack=5:release=60:level=disabled"

    # Export Opus OGG (72k stereo @ 48kHz — super crisp & lean for 2-3 min tracks)
    r_ogg = subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(wav_path), "-af", af,
            "-ar", "48000", "-ac", "2",
            "-c:a", "libopus", "-b:a", "72k", "-vbr", "on", "-compression_level", "10", "-application", "audio",
            str(ogg_path),
        ],
        capture_output=True, text=True, check=False,
    )
    if r_ogg.returncode != 0:
        raise RuntimeError(f"OGG encode failed ({ogg_path.name}): {r_ogg.stderr}")

    # Export MP3 fallback (96k stereo @ 44.1kHz)
    r_mp3 = subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(wav_path), "-af", af,
            "-ar", "44100", "-ac", "2",
            "-c:a", "libmp3lame", "-b:a", "96k",
            str(mp3_path),
        ],
        capture_output=True, text=True, check=False,
    )
    if r_mp3.returncode != 0:
        raise RuntimeError(f"MP3 encode failed ({mp3_path.name}): {r_mp3.stderr}")

    # Return exact duration via ffprobe
    pr = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(ogg_path)],
        capture_output=True, text=True, check=True,
    )
    return round(float(pr.stdout.strip()), 2)


# ---------------------------------------------------------------------------
# Track Metadata Spec
# ---------------------------------------------------------------------------

@dataclass
class TrackSpec:
    id: str
    title: str
    genre: str
    bpm: int
    loop: bool
    has_choir: bool
    mood: str
    description: str
    builder: Callable[[], tuple[np.ndarray, float]]
    map_id: str | None = None


def _finalize_midi_track(
    track_id: str,
    sb: ScoreBuilder,
    soundfont: str = SF_MUSESCORE,
    fs_gain: float = 0.72,
    reverb_room: float = 0.58,
    reverb_level: float = 0.52,
    dsp_fn: Callable[[int, float], np.ndarray] | None = None,
    choir_fn: Callable[[float], np.ndarray] | None = None,
    sidechain_depth: float = 0.0,
    widen: float = 0.14,
    is_loop: bool = True,
    target_sec_override: float | None = None,
    fs_mix: float = 1.0,
    dsp_mix: float = 1.0,
    choir_mix: float = 1.0,
) -> tuple[np.ndarray, float]:
    mid_path = SCRATCH_DIR / f"{track_id}.mid"
    raw_wav = SCRATCH_DIR / f"{track_id}_fs.wav"
    sb.write_midi(mid_path)
    fs_audio = render_fluidsynth(mid_path, raw_wav, soundfont=soundfont, gain=fs_gain, reverb_room=reverb_room, reverb_level=reverb_level)

    dur_s = target_sec_override if target_sec_override is not None else sb.total_sec
    target_n = int(round(dur_s * SR))
    if is_loop:
        mix = loop_wrap_audio(fs_audio, target_n) * fs_mix
    else:
        mix = np.zeros((target_n, 2), dtype=np.float32)
        copy_n = min(target_n, fs_audio.shape[0])
        mix[:copy_n] = fs_audio[:copy_n] * fs_mix

    if sidechain_depth > 0.0:
        mix = apply_sidechain_pump(mix, sb.bpm, depth=sidechain_depth)

    if dsp_fn is not None:
        dsp_buf = dsp_fn(target_n, dur_s)
        mix += dsp_buf * dsp_mix

    if choir_fn is not None:
        choir_buf = choir_fn(dur_s)
        if choir_buf.shape[0] >= target_n:
            c_fit = choir_buf[:target_n]
        else:
            c_fit = np.zeros((target_n, 2), dtype=np.float32)
            c_fit[:choir_buf.shape[0]] = choir_buf
        if sidechain_depth > 0.0:
            c_fit = apply_sidechain_pump(c_fit, sb.bpm, depth=sidechain_depth * 0.65)
        mix += c_fit * choir_mix

    mastered = master_bus_polish(mix, widen=widen, is_loop=is_loop)
    return mastered, dur_s


# ===========================================================================
# 14 FULL-LENGTH, MUSICAL, DISTINCT COMPOSITIONS
# ===========================================================================

# 1. Title / Lobby — Upbeat Synth-Jazz Trading Floor Groove (112 BPM, 68 bars = 145.7s)
def build_title_lobby() -> tuple[np.ndarray, float]:
    bpm, bars = 112, 68
    sb = ScoreBuilder(bpm, bars, swing=0.14, seed=101)
    sb.setup_channel(0, 4, vol=104, pan=54, reverb=48, chorus=28)    # Rhodes EP
    sb.setup_channel(1, 33, vol=106, pan=64, reverb=16, chorus=8)    # Fingered Electric Bass
    sb.setup_channel(2, 61, vol=82, pan=82, reverb=42, chorus=12)    # Brass Section stabs
    sb.setup_channel(3, 11, vol=88, pan=44, reverb=60, chorus=20)    # Vibraphone lead/melody
    sb.setup_channel(4, 73, vol=82, pan=74, reverb=62, chorus=15)    # Flute countermelody
    sb.setup_channel(5, 89, vol=62, pan=64, reverb=68, chorus=35)    # Warm Synth Pad
    sb.setup_channel(6, 56, vol=90, pan=70, reverb=54, chorus=16)    # Lounge Solo Trumpet
    sb.setup_channel(9, 32, vol=94, pan=64, reverb=32, chorus=0)     # Jazz Kit

    prog_intro = ["Fm9", "Bb9", "Ebmaj9", "C7#9"]  # 4
    prog_a = ["Fm9", "Bb9", "Ebmaj9", "C7#9", "Fm9", "Bb9", "Abmaj7", "G7",
              "Fm9", "Bb9", "Ebmaj9", "C7#9", "Dbmaj9", "Gm7", "C7#9", "C7#9"]  # 16
    prog_b = ["Dbmaj9", "C7#9", "Fm9", "Bb9", "Ebmaj9", "Abmaj9", "Gm7", "C7#9"]  # 8
    prog_brk = ["Bbm9", "Eb9", "Abmaj9", "Dbmaj7", "Gm7", "C7#9", "Fm9", "G7"]  # 8
    prog_solo = ["Fm9", "Bb9", "Ebmaj9", "Abmaj9", "Dbmaj9", "Gm7", "C7#9", "Fm9",
                 "Bbm9", "Eb9", "Abmaj9", "C7#9"]  # 12
    prog_climax = ["Fm9", "Bb9", "Ebmaj9", "C7#9", "Dbmaj9", "Eb9", "Abmaj9", "G7",
                   "Fm9", "Bb9", "Ebmaj9", "Abmaj9", "Dbmaj9", "Gm7", "C7#9", "C7#9"]  # 16
    prog_out = ["Fm9", "Bb9", "Ebmaj9", "C7#9"]  # 4
    full = prog_intro + prog_a + prog_b + prog_brk + prog_solo + prog_climax + prog_out  # 68 bars

    motif_a = [
        [(0.0, "C", 5, 0.75), (1.0, "Eb", 5, 0.5), (1.5, "G", 5, 1.0), (2.75, "F", 5, 0.5), (3.25, "Eb", 5, 0.75)],
        [(0.0, "D", 5, 1.0), (1.5, "C", 5, 0.5), (2.0, "Bb", 4, 1.25), (3.5, "A", 4, 0.5)],
        [(0.0, "G", 5, 0.75), (1.0, "F", 5, 0.5), (1.5, "D", 5, 1.0), (3.0, "C", 5, 0.75)],
        [(0.5, "Eb", 5, 0.5), (1.0, "D", 5, 0.5), (1.5, "C", 5, 0.75), (2.5, "E", 5, 1.0)],
    ]
    solo_trp = [
        [(0.0, "C", 5, 0.5), (0.5, "Eb", 5, 0.5), (1.0, "F", 5, 0.75), (1.75, "G", 5, 0.75), (2.5, "Ab", 5, 1.0)],
        [(0.0, "G", 5, 0.5), (0.5, "F", 5, 0.5), (1.0, "Eb", 5, 0.75), (2.0, "D", 5, 1.0), (3.25, "C", 5, 0.5)],
        [(0.0, "Bb", 4, 0.75), (1.0, "D", 5, 0.5), (1.5, "F", 5, 0.75), (2.5, "G", 5, 1.25)],
        [(0.5, "Ab", 5, 0.5), (1.0, "G", 5, 0.5), (1.5, "F", 5, 0.5), (2.0, "E", 5, 1.0), (3.0, "G", 5, 0.75)],
    ]

    for bar, sym in enumerate(full):
        b0 = bar * 4.0
        root, ch_notes = parse_chord_sym(sym, octave=3)
        r_bass = note(root, 2)
        if bar < 4:
            section = "INTRO"
        elif bar < 20:
            section = "A"
        elif bar < 28:
            section = "B"
        elif bar < 36:
            section = "BRK"
        elif bar < 48:
            section = "SOLO"
        elif bar < 64:
            section = "CLIMAX"
        else:
            section = "OUT"

        # Rhodes syncopated comping
        if section in ("INTRO", "BRK"):
            comp_hits = [(0.0, 2.2, 70), (2.5, 1.25, 74)]
        elif section == "CLIMAX":
            comp_hits = [(0.0, 1.0, 84), (1.25, 0.65, 76), (2.0, 0.75, 82), (3.0, 0.85, 80)]
        else:
            comp_hits = [(0.0, 1.25, 76), (1.5, 0.75, 68), (2.5, 0.5, 74), (3.25, 0.65, 70)]
        for off, dur, vel in comp_hits:
            sb.add_chord(0, ch_notes, b0 + off, dur, vel=vel, strum_beats=0.025)

        # Warm pad
        if section in ("B", "BRK", "SOLO", "CLIMAX", "OUT"):
            sb.add_chord(5, [n + 12 for n in ch_notes[:4]], b0, 3.85, vel=58 if section in ("BRK", "CLIMAX") else 46)

        # Walking / syncopated jazz-funk bass
        walk = [r_bass, r_bass + 7, r_bass + 10 if "m" in sym or "7" in sym else r_bass + 9, r_bass + 11 if bar % 2 == 0 else r_bass + 5]
        if section == "INTRO":
            sb.add_note(1, walk[0], b0 + 0.0, 1.8, vel=88)
            sb.add_note(1, walk[2], b0 + 2.0, 1.6, vel=84)
        elif section == "BRK":
            sb.add_note(1, walk[0], b0 + 0.0, 2.2, vel=82)
            sb.add_note(1, walk[1], b0 + 2.5, 1.2, vel=78)
        else:
            sb.add_note(1, walk[0], b0 + 0.0, 0.85, vel=98)
            sb.add_note(1, walk[1], b0 + 1.0, 0.45, vel=84)
            sb.add_note(1, walk[1] - 2 if section == "A" else walk[2], b0 + 1.5, 0.85, vel=88)
            sb.add_note(1, walk[2], b0 + 2.5, 0.45, vel=82)
            sb.add_note(1, walk[3], b0 + 3.0, 0.85, vel=90)

        # Brass stabs & climax rally
        if section == "CLIMAX":
            sb.add_chord(2, [n + 12 for n in ch_notes[:3]], b0 + 0.0, 0.28, vel=92)
            sb.add_chord(2, [n + 12 for n in ch_notes[:3]], b0 + 1.5, 0.22, vel=82)
            sb.add_chord(2, [n + 12 for n in ch_notes[:3]], b0 + 2.75, 0.30, vel=90)
        elif section in ("B", "OUT") and bar % 2 == 0:
            sb.add_chord(2, [n + 12 for n in ch_notes[:3]], b0 + 0.0, 0.28, vel=86)
            sb.add_chord(2, [n + 12 for n in ch_notes[:3]], b0 + 2.5, 0.22, vel=78)
        elif bar in (3, 11, 19, 27, 35, 47, 63, 67):
            sb.add_chord(2, [n + 12 for n in ch_notes[:3]], b0 + 3.0, 0.48, vel=92)

        # Lead voices by section
        if section == "INTRO":
            sb.add_note(3, ch_notes[-1] + 12, b0 + 0.5, 1.5, vel=74)
            sb.add_note(3, ch_notes[1] + 24, b0 + 2.25, 1.25, vel=78)
        elif section in ("A", "OUT"):
            for off, nm, oc, d in motif_a[bar % 4]:
                sb.add_note(3, note(nm, oc), b0 + off, d, vel=86 + (6 if section == "OUT" else 0))
            if bar >= 12 or section == "OUT":
                sb.add_note(4, note(root, 5), b0 + 2.0, 1.5, vel=68)
        elif section == "B":
            for i, p in enumerate(ch_notes):
                sb.add_note(4, p + 24, b0 + i * 0.75 + 0.25, 0.68, vel=82)
            sb.add_note(3, ch_notes[1] + 24, b0 + 0.5, 1.25, vel=68)
        elif section == "BRK":
            sb.add_note(4, ch_notes[-1] + 12, b0 + 0.0, 1.75, vel=76)
            sb.add_note(4, ch_notes[2] + 12, b0 + 2.0, 1.5, vel=80)
            sb.add_note(3, ch_notes[0] + 24, b0 + 1.5, 0.5, vel=72)
            sb.add_note(3, ch_notes[1] + 24, b0 + 3.0, 0.75, vel=76)
        elif section == "SOLO":
            for off, nm, oc, d in solo_trp[(bar - 36) % 4]:
                sb.add_note(6, note(nm, oc), b0 + off, d, vel=94)
            if bar % 2 == 1:
                sb.add_note(3, ch_notes[2] + 12, b0 + 2.5, 1.2, vel=66)
        elif section == "CLIMAX":
            if bar not in (48, 49, 56, 57):
                for off, nm, oc, d in motif_a[bar % 4]:
                    sb.add_note(3, note(nm, oc), b0 + off, d, vel=92)
                sb.add_note(4, ch_notes[2] + 24, b0 + 1.5, 1.75, vel=76)

        # Crisp jazz-pop kit
        if section != "INTRO":
            sb.add_drum(36, b0 + 0.0, 96)
            sb.add_drum(36, b0 + 2.5, 84)
            sn = 37 if section == "BRK" else 38
            sb.add_drum(sn, b0 + 1.0, 74 if section == "BRK" else 86)
            sb.add_drum(sn, b0 + 3.0, 76 if section == "BRK" else 90)
        for q in range(4):
            hat = 51 if section in ("B", "SOLO", "CLIMAX") else 42
            sb.add_drum(hat, b0 + q, 72 if section != "INTRO" else 56)
            sb.add_drum(hat, b0 + q + 0.5, 58 if section != "INTRO" else 46)
        if section != "INTRO":
            sb.add_drum(44, b0 + 1.0, 62)
            sb.add_drum(44, b0 + 3.0, 62)
        if bar in (3, 19, 27, 35, 47, 63, 67):
            for idx, tm in enumerate([50, 48, 45, 43]):
                sb.add_drum(tm, b0 + 2.5 + idx * 0.35, 86)
        if bar in (4, 20, 28, 36, 48, 64):
            sb.add_drum(49, b0, 76)

    # Signature Nasdaqia Leitmotif quoted by Trumpet in Big-Band Rally Climax!
    add_nasdaqia_leitmotif(sb, 6, "F", 5, 48, vel=100, minor=True, answer=True)
    add_nasdaqia_leitmotif(sb, 6, "F", 5, 56, vel=104, minor=True, answer=True)

    # Stock-ticker click percussion + Opening Bell chime intro
    def dsp_ticker(n: int, dur_s: float) -> np.ndarray:
        buf = np.zeros((n, 2), dtype=np.float32)
        spb = 60.0 / bpm
        tk_hi = synth_ticker_click(pitch_hz=4200.0)
        tk_lo = synth_ticker_click(pitch_hz=3100.0)
        bell = synth_nyse_bell(0.65, 1396.9)
        _add_stereo(buf, 0.0, bell, gain=0.16, pan=0.35)
        _add_stereo(buf, 48 * 4 * spb, bell, gain=0.18, pan=-0.35)
        for i in range(int(bars * 16)):
            bar_idx = i // 16
            in_brk = 28 <= bar_idx < 36
            if i % 16 in (3, 7, 11, 13, 14) or (in_brk and i % 4 == 1):
                t = i * spb * 0.25
                _add_stereo(buf, t, tk_hi if i % 2 else tk_lo, gain=0.13 if in_brk else 0.10, pan=0.55 if i % 4 else -0.45)
        return buf

    return _finalize_midi_track("mus_title_lobby", sb, fs_gain=0.78, reverb_room=0.46, reverb_level=0.42, dsp_fn=dsp_ticker, widen=0.19)


# 2. Silicon Strip — Driving Techno / Electro-Pulse (128 BPM, 76 bars = 142.5s)
def build_silicon_strip() -> tuple[np.ndarray, float]:
    bpm, bars = 128, 76
    sb = ScoreBuilder(bpm, bars, seed=202)
    sb.setup_channel(0, 38, vol=106, pan=64, reverb=12, chorus=12)   # Synth Bass 1
    sb.setup_channel(1, 90, vol=82, pan=46, reverb=54, chorus=34)    # Polysynth stabs
    sb.setup_channel(2, 81, vol=90, pan=78, reverb=58, chorus=28)    # Saw Lead
    sb.setup_channel(3, 89, vol=72, pan=64, reverb=72, chorus=36)    # Dark Neon Pad
    sb.setup_channel(4, 98, vol=70, pan=88, reverb=62, chorus=20)    # Crystal arp
    sb.setup_channel(5, 62, vol=86, pan=38, reverb=52, chorus=28)    # Overclock Synth Brass Counter-Lead
    sb.setup_channel(9, 24, vol=96, pan=64, reverb=26, chorus=0)     # Electronic Kit

    prog_intro = ["Am", "Am", "F", "G", "Am", "Em", "F", "E"]  # 8
    prog_16 = ["Am", "Am", "F", "G", "Am", "Em", "F", "E",
               "Am", "C", "F", "G", "Dm", "Am", "E", "E"]  # 16
    prog_b = ["F", "G", "Am", "Em", "F", "G", "C", "E",
              "Dm", "Em", "F", "G", "Am", "F", "E", "E"]  # 16
    prog_brk = ["Am", "F", "C", "G", "Dm", "Am", "E", "E"]  # 8
    prog_out = ["Am", "Am", "F", "G", "Am", "Em", "F", "G", "Dm", "Am", "E", "E"]  # 12
    full = prog_intro + prog_16 + prog_b + prog_brk + prog_16 + prog_out  # 76 bars

    for bar, sym in enumerate(full):
        b0 = bar * 4.0
        root, ch_notes = parse_chord_sym(sym, octave=3)
        r_b = note(root, 2)
        is_intro = bar < 8
        is_a = 8 <= bar < 24
        is_b = 24 <= bar < 40
        is_break = 40 <= bar < 48
        is_drop = 48 <= bar < 64
        is_out = bar >= 64
        is_build = bar in (7, 23, 39, 46, 47)

        # Rolling 16th-note electro bass
        if not is_break and not (is_intro and bar < 4):
            for s in range(16):
                p = r_b + (12 if s % 4 in (2, 3) else 0) + (3 if s == 14 and "m" in sym else 0)
                vel = 104 if s % 4 in (1, 2, 3) else 72
                sb.add_note(0, p, b0 + s * 0.25, 0.20, vel=vel, humanize_ms=0.0, vel_jit=2)
        else:
            sb.add_note(0, r_b, b0, 3.9, vel=74, humanize_ms=0.0)

        # Dark Neon Pad
        sb.add_chord(3, [n + 12 for n in ch_notes], b0, 3.85, vel=78 if is_drop else 68)

        # Resonant minor-7 synth stabs
        if not is_break and not (is_intro and bar < 4):
            stab_pat = [0.75, 1.5, 2.75, 3.5] if bar % 2 == 0 else [0.5, 1.75, 2.5]
            for off in stab_pat:
                sb.add_chord(1, [n + 12 for n in ch_notes] + [ch_notes[0] + 24], b0 + off, 0.24, vel=94 if is_drop else 80, humanize_ms=0.0)

        # Crisp arpeggio (doubles to 16ths in breakdown & drop!)
        arp_notes = ch_notes + [ch_notes[0] + 12]
        arp_steps = 16 if (is_break or is_drop) else 8
        arp_step_b = 4.0 / arp_steps
        for s in range(arp_steps):
            sb.add_note(4, arp_notes[s % len(arp_notes)] + 24, b0 + s * arp_step_b + (0.25 if arp_steps == 8 else 0.0), 0.18, vel=82 if is_break else 66, humanize_ms=0.0)

        # Driving melodic lead hook (A, Drop, Outro)
        if (is_a and bar >= 16) or is_drop or (is_out and bar < 72):
            hook = [(0.0, ch_notes[2] + 12, 0.75), (0.75, ch_notes[0] + 24, 0.75), (1.5, ch_notes[1] + 12, 0.5),
                    (2.0, ch_notes[2] + 12, 1.0), (3.0, ch_notes[0] + 24, 0.5), (3.5, ch_notes[1] + 12, 0.5)]
            for off, p, d in hook:
                sb.add_note(2, p, b0 + off, d, vel=90 if is_drop else 80, humanize_ms=0.0)

        # Overclock Counter-Hook B on Synth Brass
        if is_b:
            counter = [(0.0, ch_notes[0] + 24, 1.0), (1.0, ch_notes[2] + 12, 0.5), (1.5, ch_notes[1] + 12, 1.0),
                       (2.5, ch_notes[0] + 24, 0.75), (3.25, ch_notes[2] + 12, 0.65)]
            for off, p, d in counter:
                sb.add_note(5, p, b0 + off, d, vel=88, humanize_ms=0.0)

        # Crisp hats + claps
        if not is_break:
            for q in range(4):
                if not (is_intro and bar < 4):
                    sb.add_drum(46, b0 + q + 0.5, 92 if is_drop else 80, humanize_ms=0.0)
                sb.add_drum(42, b0 + q + 0.25, 58, humanize_ms=0.0)
                sb.add_drum(42, b0 + q + 0.75, 62, humanize_ms=0.0)
        if is_build:
            cnt = 16 if bar == 47 else 8
            step = 4.0 / cnt
            for s in range(cnt):
                sb.add_drum(38, b0 + s * step, min(124, 62 + s * 4), humanize_ms=0.0)
        if bar in (0, 8, 24, 48, 64):
            sb.add_drum(49, b0, 92, humanize_ms=0.0)

    # Nasdaqia Leitmotif on Synth Brass during Hyper-Clock Drop C!
    add_nasdaqia_leitmotif(sb, 5, "A", 4, 48, vel=100, minor=True, answer=True)
    add_nasdaqia_leitmotif(sb, 5, "A", 4, 56, vel=104, minor=True, answer=True)

    def dsp_techno(n: int, dur_s: float) -> np.ndarray:
        buf = np.zeros((n, 2), dtype=np.float32)
        spb = 60.0 / bpm
        kick = synth_kick(0.32, 160.0, 48.0, click=0.45, drive=1.55)
        clap = synth_clap()
        tk = synth_ticker_click(pitch_hz=4800.0)
        for bar in range(bars):
            if 40 <= bar < 47:
                # Glitch telemetry ticks in thermal breakdown
                for s in (0, 3, 6, 10, 12, 15):
                    _add_stereo(buf, (bar * 4 + s * 0.25) * spb, tk, gain=0.14, pan=-0.5 if s % 2 else 0.5)
                continue
            for q in range(4):
                if bar == 47 and q >= 2:
                    continue
                if bar < 4 and q in (1, 3):
                    continue
                _add_stereo(buf, (bar * 4 + q) * spb, kick, gain=0.68)
                if q in (1, 3) and bar >= 4:
                    _add_stereo(buf, (bar * 4 + q) * spb, clap, gain=0.34, pan=0.05)
        return buf

    return _finalize_midi_track("mus_map_silicon_strip", sb, fs_gain=0.66, reverb_room=0.55, dsp_fn=dsp_techno, sidechain_depth=0.32, widen=0.20)


# 3. Data Center Bridges — Hypnotic Acid / Server-Room Techno (132 BPM, 80 bars = 145.5s)
def build_data_center_bridges() -> tuple[np.ndarray, float]:
    bpm, bars = 132, 80
    sb = ScoreBuilder(bpm, bars, seed=303)
    sb.setup_channel(0, 94, vol=72, pan=64, reverb=78, chorus=40)    # Halo dark pad
    sb.setup_channel(1, 102, vol=70, pan=36, reverb=70, chorus=28)   # Echoes telemetry
    sb.setup_channel(2, 80, vol=76, pan=84, reverb=52, chorus=20)    # Square telemetry arp
    sb.setup_channel(3, 95, vol=62, pan=64, reverb=74, chorus=34)    # Sweep dark atmos
    sb.setup_channel(4, 98, vol=76, pan=42, reverb=66, chorus=26)    # Packet-Burst Crystal Countermelody
    sb.setup_channel(9, 25, vol=90, pan=64, reverb=28, chorus=0)     # TR-808 kit

    roots = ["E", "E", "F", "E", "E", "G", "F", "D"] * 10  # 80 bars Phrygian server tension!
    for bar, r_sym in enumerate(roots):
        b0 = bar * 4.0
        is_intro = bar < 8
        is_b = 24 <= bar < 40
        is_break = 40 <= bar < 52
        is_climax = 52 <= bar < 72
        pad_ch = chord(r_sym, "m" if r_sym in ("E", "D") else "maj", octave=3)
        sb.add_chord(0, [n + 12 for n in pad_ch], b0, 3.9, vel=76 if is_break else 64)
        if bar % 2 == 0:
            sb.add_chord(3, pad_ch, b0, 7.8, vel=56 if is_climax else 50)

        # Telemetry arps (doubles to frantic 16ths in Overload Climax C!)
        arp_iv = [0, 7, 12, 1, 7, 12, 3, 7] if bar % 4 < 2 else [0, 12, 7, 13, 12, 7, 10, 7]
        steps = 16 if is_climax else 8
        step_b = 4.0 / steps
        for s in range(steps):
            sb.add_note(2, note(r_sym, 4) + arp_iv[s % len(arp_iv)], b0 + s * step_b, 0.18, vel=72 + (16 if s % 3 == 0 else 0), humanize_ms=0.0)

        # Packet-Burst high telemetry bell countermelody in B & Climax
        if is_b or (is_climax and bar % 2 == 0):
            sb.add_note(4, note(r_sym, 5) + 12, b0 + 0.5, 0.75, vel=78)
            sb.add_note(4, note(r_sym, 5) + 7, b0 + 1.5, 0.5, vel=72)
            sb.add_note(4, note(r_sym, 5) + 13, b0 + 2.5, 1.0, vel=82)
        if bar >= 8 and bar % 2 == 1:
            sb.add_note(1, note(r_sym, 5) + 7, b0 + 1.5, 1.5, vel=64)

        # Metallic rim/perc server-room groove
        for s in range(16):
            if s % 4 == 2 and not is_break and not (is_intro and bar < 4):
                sb.add_drum(46, b0 + s * 0.25, 90 if is_climax else 84, humanize_ms=0.0)
            if s in (0, 3, 6, 10, 13):
                sb.add_drum(37 if s % 2 else 75, b0 + s * 0.25, 76 if is_break else 62, humanize_ms=0.0)
            if s % 2 == 1 and not is_break:
                sb.add_drum(42, b0 + s * 0.25, 56 if is_climax else 50, humanize_ms=0.0)
        if bar % 4 == 3:
            sb.add_drum(53, b0 + 3.5, 68, humanize_ms=0.0)
        if bar in (8, 24, 52, 72):
            sb.add_drum(49, b0, 88, humanize_ms=0.0)

    def dsp_acid(n: int, dur_s: float) -> np.ndarray:
        buf = np.zeros((n, 2), dtype=np.float32)
        spb = 60.0 / bpm
        kick = synth_kick(0.30, 165.0, 45.0, click=0.50, drive=1.65)
        clap = synth_clap(0.15)
        pat_a = [0, 0, 12, 1, 0, 7, 12, 0, 3, 0, 12, 1, 0, 10, 7, 1]
        pat_b = [0, 12, 1, 0, 7, 12, 13, 7, 0, 3, 12, 10, 0, 1, 7, 12]
        pat_acc = [1.35, 0.85, 1.1, 1.3, 0.8, 1.0, 1.25, 0.75, 1.2, 0.85, 1.35, 0.9, 1.0, 1.2, 1.1, 1.35]
        for bar in range(bars):
            r_midi = note(roots[bar], 2)
            is_break = 40 <= bar < 52
            is_climax = 52 <= bar < 72
            if is_break:
                # Sweeping cryo-coolant filter climb across 12 bars!
                prog_f = (bar - 40) / 11.0
                c_peak = 900.0 + 3800.0 * prog_f
                c_start = 160.0 + 480.0 * prog_f
                res = 0.78 + 0.12 * prog_f
            elif is_climax:
                cycle = 0.5 - 0.5 * math.cos(2.0 * math.pi * (bar - 52) / 8.0)
                c_peak = 2400.0 + 2200.0 * cycle
                c_start = 320.0 + 340.0 * cycle
                res = 0.84 + 0.06 * cycle
            else:
                cycle = 0.5 - 0.5 * math.cos(2.0 * math.pi * bar / 16.0)
                c_peak = 1100.0 + 2600.0 * cycle
                c_start = 180.0 + 340.0 * cycle
                res = 0.76 + 0.09 * cycle
            pat = pat_b if (24 <= bar < 40 or is_climax) else pat_a
            for s in range(16):
                if bar < 4 and s % 2 == 1:
                    continue
                if 40 <= bar < 48 and s % 4 not in (0, 2):
                    continue
                t_s = (bar * 4 + s * 0.25) * spb
                acid_n = synth_acid_note(r_midi + pat[s], spb * 0.28, cutoff_start=c_start, cutoff_peak=c_peak, res=res, accent=pat_acc[s])
                _add_stereo(buf, t_s, acid_n, gain=0.36 if is_climax else 0.33, pan=0.05 * math.sin(s))
            if not (40 <= bar < 51) and bar >= 4:
                for q in range(4):
                    if bar == 51 and q >= 2:
                        continue
                    _add_stereo(buf, (bar * 4 + q) * spb, kick, gain=0.66)
                    if q in (1, 3) and bar >= 8:
                        _add_stereo(buf, (bar * 4 + q) * spb, clap, gain=0.28, pan=-0.06)
        return buf

    return _finalize_midi_track("mus_map_data_center_bridges", sb, fs_gain=0.64, reverb_room=0.70, reverb_level=0.62, dsp_fn=dsp_acid, sidechain_depth=0.30, widen=0.22)


# 4. Garage Startup — Punchy Lo-Fi Indie Synth-Rock (122 BPM, 72 bars = 141.6s)
def build_garage_startup() -> tuple[np.ndarray, float]:
    bpm, bars = 122, 72
    sb = ScoreBuilder(bpm, bars, seed=404)
    sb.setup_channel(0, 29, vol=94, pan=44, reverb=30, chorus=10)    # Overdriven guitar L
    sb.setup_channel(1, 29, vol=86, pan=84, reverb=32, chorus=15)    # Overdriven guitar R (double-tracked!)
    sb.setup_channel(2, 34, vol=106, pan=64, reverb=12, chorus=0)    # Picked rock bass
    sb.setup_channel(3, 80, vol=88, pan=68, reverb=42, chorus=26)    # Catchy indie square synth lead
    sb.setup_channel(4, 18, vol=76, pan=54, reverb=38, chorus=18)    # Crunchy rock organ
    sb.setup_channel(5, 30, vol=88, pan=38, reverb=36, chorus=12)    # Lead Solo Guitar
    sb.setup_channel(9, 16, vol=100, pan=64, reverb=30, chorus=0)    # Power Drum Kit

    prog_intro = ["D", "A", "Bm", "G"]  # 4
    prog_a = ["D", "A", "Bm", "G", "D", "A", "G", "A",
              "D", "A", "Bm", "G", "Em", "G", "A", "A"]  # 16
    prog_b = ["Bm", "G", "D", "A", "Bm", "G", "Em", "A",
              "G", "A", "Bm", "F#m", "G", "Em", "A", "A"]  # 16
    prog_solo = ["G", "A", "Bm", "F#m", "G", "A", "D", "A",
                 "Bm", "G", "D", "A", "Em", "G", "A", "A"]  # 16
    prog_climax = ["D", "A", "Bm", "G", "D", "A", "G", "A",
                   "Bm", "G", "D", "A", "G", "A", "D", "A"]  # 16
    prog_out = ["D", "A", "G", "A"]  # 4
    full = prog_intro + prog_a + prog_b + prog_solo + prog_climax + prog_out  # 72 bars

    lead_a = [
        [(0.0, "F#", 5, 0.5), (0.5, "A", 5, 0.5), (1.0, "D", 6, 1.0), (2.5, "A", 5, 0.5), (3.0, "F#", 5, 0.75)],
        [(0.0, "E", 5, 0.75), (1.0, "A", 5, 0.75), (2.0, "C#", 6, 1.0), (3.0, "B", 5, 0.75)],
        [(0.0, "D", 6, 0.5), (0.5, "B", 5, 0.5), (1.0, "F#", 5, 1.0), (2.0, "A", 5, 0.5), (2.5, "B", 5, 1.0)],
        [(0.0, "G", 5, 1.0), (1.0, "B", 5, 0.5), (1.5, "D", 6, 1.0), (3.0, "A", 5, 0.75)],
    ]
    solo_gtr = [
        [(0.0, "D", 5, 0.5), (0.5, "E", 5, 0.5), (1.0, "F#", 5, 0.5), (1.5, "A", 5, 0.75), (2.25, "B", 5, 0.75), (3.0, "A", 5, 0.75)],
        [(0.0, "G", 5, 0.5), (0.5, "F#", 5, 0.5), (1.0, "E", 5, 0.75), (2.0, "D", 5, 1.0), (3.0, "E", 5, 0.75)],
        [(0.0, "F#", 5, 0.75), (0.75, "A", 5, 0.5), (1.5, "D", 6, 1.0), (2.5, "C#", 6, 0.5), (3.0, "B", 5, 0.75)],
        [(0.0, "A", 5, 1.0), (1.25, "B", 5, 0.5), (2.0, "A", 5, 0.75), (3.0, "F#", 5, 0.75)],
    ]

    for bar, sym in enumerate(full):
        b0 = bar * 4.0
        root, ch_notes = parse_chord_sym(sym, octave=3)
        r_b = note(root, 2)
        pwr = [note(root, 3), note(root, 3) + 7, note(root, 4)]
        is_intro = bar < 4
        is_b = 20 <= bar < 36
        is_solo = 36 <= bar < 52
        is_climax = 52 <= bar < 68

        # Driving palm-muted / open 8th guitar chugs
        for e in range(8):
            open_hit = e in (0, 3, 6) or is_b or is_climax
            vel = 94 if open_hit else 64
            dur = 0.42 if open_hit else 0.22
            sb.add_chord(0, pwr, b0 + e * 0.5, dur, vel=vel, strum_beats=0.01)
            if not is_intro:
                sb.add_chord(1, ch_notes if e in (0, 4) else pwr, b0 + e * 0.5 + 0.012, dur, vel=vel - 6, strum_beats=0.015)

        # Upbeat picked rock bass
        if not is_intro:
            for e in range(8):
                p = r_b if e != 6 else r_b + 7
                if e == 7 and bar < len(full) - 1:
                    next_r, _ = parse_chord_sym(full[bar + 1], octave=2)
                    p = note(next_r, 2) - (2 if note(next_r, 2) > r_b else -2)
                sb.add_note(2, p, b0 + e * 0.5, 0.42, vel=98 if e % 2 == 0 else 86)

        # Organ & Leads by section
        if is_b:
            sb.add_chord(4, [n + 12 for n in ch_notes], b0, 1.9, vel=82)
            sb.add_chord(4, [n + 12 for n in ch_notes], b0 + 2.0, 1.8, vel=86)
            for off, nm, oc, d in lead_a[bar % 4]:
                sb.add_note(3, note(nm, oc), b0 + off, d, vel=92)
        elif is_solo:
            # Pizza-night breakdown: trade 4 bars Lead Guitar / 4 bars Square Synth!
            sb.add_chord(4, [n + 12 for n in ch_notes], b0, 3.8, vel=72)
            if ((bar - 36) // 4) % 2 == 0:
                for off, nm, oc, d in solo_gtr[(bar - 36) % 4]:
                    sb.add_note(5, note(nm, oc), b0 + off, d, vel=96)
            else:
                for off, nm, oc, d in lead_a[bar % 4]:
                    sb.add_note(3, note(nm, oc), b0 + off, d, vel=96)
        elif is_climax:
            sb.add_chord(4, [n + 12 for n in ch_notes], b0, 3.8, vel=88)
            for off, nm, oc, d in lead_a[bar % 4]:
                sb.add_note(3, note(nm, oc), b0 + off, d, vel=96)
                sb.add_note(5, note(nm, oc - 1), b0 + off, d, vel=82)
        elif not is_intro:
            for off, nm, oc, d in lead_a[bar % 4]:
                sb.add_note(3, note(nm, oc), b0 + off, d, vel=84)

        # Punchy live rock drums
        if is_intro:
            if bar == 3:
                for q in range(4):
                    sb.add_drum(37, b0 + q, 96)  # stick count-in!
        else:
            sb.add_drum(36, b0 + 0.0, 108)
            sb.add_drum(36, b0 + 1.5, 90)
            sb.add_drum(36, b0 + 2.0, 102)
            sb.add_drum(36, b0 + 2.75, 86)
            sb.add_drum(38, b0 + 1.0, 106)
            sb.add_drum(38, b0 + 3.0, 110)
            for e in range(8):
                hat = 51 if (is_b or is_climax) else (46 if e == 7 else 42)
                sb.add_drum(hat, b0 + e * 0.5, 82 if e % 2 == 0 else 66)
            if bar in (19, 35, 51, 67, 71):
                sb.add_drum(38, b0 + 2.0, 96)
                sb.add_drum(48, b0 + 2.5, 94)
                sb.add_drum(45, b0 + 3.0, 98)
                sb.add_drum(41, b0 + 3.5, 102)
            if bar in (4, 20, 36, 52, 68):
                sb.add_drum(49, b0, 98)

    return _finalize_midi_track("mus_map_garage_startup", sb, fs_gain=0.72, reverb_room=0.40, reverb_level=0.35, widen=0.22)


# 5. IPO Trading Floor — Glitzy Nu-Disco / Wall Street Funk (120 BPM, 72 bars = 144.0s)
def build_ipo_trading_floor() -> tuple[np.ndarray, float]:
    bpm, bars = 120, 72
    sb = ScoreBuilder(bpm, bars, swing=0.06, seed=505)
    sb.setup_channel(0, 36, vol=108, pan=64, reverb=16, chorus=8)    # Slap Bass 1
    sb.setup_channel(1, 28, vol=94, pan=40, reverb=34, chorus=16)    # Muted Funk Guitar
    sb.setup_channel(2, 48, vol=82, pan=74, reverb=54, chorus=26)    # Disco Strings
    sb.setup_channel(3, 61, vol=90, pan=86, reverb=42, chorus=10)    # Horn Section
    sb.setup_channel(4, 4, vol=82, pan=50, reverb=44, chorus=20)     # Electric Piano
    sb.setup_channel(5, 11, vol=80, pan=82, reverb=58, chorus=18)    # Bell sparkle vibes
    sb.setup_channel(6, 7, vol=86, pan=34, reverb=38, chorus=14)     # Funky Clavinet Solo
    sb.setup_channel(9, 24, vol=96, pan=64, reverb=30, chorus=0)     # Tight Disco Kit

    prog_intro = ["Gm7", "C9", "Fmaj7", "D7#9", "Gm7", "C9", "Ebmaj7", "D7#9"]  # 8
    prog_16 = ["Gm7", "C9", "Fmaj7", "D7#9", "Gm7", "C9", "Ebmaj7", "D7#9",
               "Cm9", "F9", "Bbmaj9", "Ebmaj9", "Am7b5", "D7#9", "Gm7", "G9"]  # 16
    prog_brk = ["Cm9", "F9", "Gm7", "C9", "Ebmaj9", "F9", "Gm7", "D7#9",
                "Cm9", "F9", "Am7b5", "D7#9"]  # 12
    prog_out = ["Ebmaj9", "F9", "Gm7", "D7#9"]  # 4
    full = prog_intro + prog_16 + prog_16 + prog_brk + prog_16 + prog_out  # 72 bars

    clav_solo = [
        [(0.0, "G", 4, 0.25), (0.5, "Bb", 4, 0.25), (0.75, "C", 5, 0.25), (1.25, "D", 5, 0.5), (2.0, "F", 5, 0.5), (2.75, "D", 5, 0.25), (3.25, "C", 5, 0.5)],
        [(0.0, "Bb", 4, 0.5), (0.75, "G", 4, 0.25), (1.25, "F", 4, 0.5), (2.0, "G", 4, 0.25), (2.5, "Bb", 4, 0.5), (3.25, "C", 5, 0.5)],
        [(0.0, "D", 5, 0.5), (0.75, "F", 5, 0.25), (1.25, "G", 5, 0.5), (2.0, "F", 5, 0.5), (2.75, "D", 5, 0.5), (3.5, "C", 5, 0.35)],
        [(0.0, "Bb", 4, 0.25), (0.5, "C", 5, 0.25), (1.0, "D", 5, 0.75), (2.25, "C", 5, 0.5), (3.0, "Bb", 4, 0.75)],
    ]

    for bar, sym in enumerate(full):
        b0 = bar * 4.0
        root, ch_notes = parse_chord_sym(sym, octave=4)
        r_b = note(root, 2)
        is_intro = bar < 8
        is_b = 24 <= bar < 40
        is_brk = 40 <= bar < 52
        is_climax = 52 <= bar < 68

        # Funky octave slap bass groove
        slap = [(0.0, r_b, 108), (0.75, r_b + 12, 92), (1.0, r_b, 98), (1.5, r_b + 7, 86),
                (2.0, r_b, 104), (2.75, r_b + 10, 94), (3.0, r_b + 12, 96), (3.5, r_b + 7, 88)]
        for off, p, v in slap:
            sb.add_note(0, p, b0 + off, 0.22, vel=v if not is_intro else v - 10)

        # Muted funk guitar 16th skank
        if not (is_intro and bar < 4):
            for s in range(16):
                if s in (0, 2, 3, 6, 7, 10, 12, 14, 15):
                    sb.add_chord(1, ch_notes[:3], b0 + s * 0.25, 0.12, vel=92 if s in (2, 6, 10, 14) else 66)

        # Rhodes disco comp
        sb.add_chord(4, ch_notes, b0 + 0.0, 0.85, vel=72)
        sb.add_chord(4, ch_notes, b0 + 1.5, 0.75, vel=68)
        sb.add_chord(4, ch_notes, b0 + 3.0, 0.75, vel=74)

        # Sweeping disco strings (B, Climax, Outro)
        if is_b or is_climax or bar >= 68:
            sb.add_chord(2, [n + 12 for n in ch_notes[:3]], b0, 1.9, vel=76 if is_b else 84)
            sb.add_chord(2, [n + 12 for n in ch_notes[1:]], b0 + 2.0, 1.85, vel=84 if is_b else 90)
            sb.expr_ramp(2, b0, b0 + 3.8, 86, 120, steps=6)

        # Trading-Pit Funk Breakdown: Clavinet solo!
        if is_brk:
            for off, nm, oc, d in clav_solo[(bar - 40) % 4]:
                sb.add_note(6, note(nm, oc), b0 + off, d, vel=94)

        # Punchy Wall Street horn stabs
        if (not is_intro and not is_brk and (bar % 2 == 0 or is_climax)) or bar in (7, 51, 71):
            sb.add_chord(3, ch_notes[:3], b0 + 0.0, 0.22, vel=96 if is_climax else 90)
            sb.add_chord(3, ch_notes[:3], b0 + 1.75, 0.18, vel=84)
            sb.add_chord(3, ch_notes[:3], b0 + 2.5, 0.24, vel=94)

        # Golden sparkle bell arpeggios
        if is_b or is_climax or bar % 4 == 0:
            for idx, n in enumerate(ch_notes):
                sb.add_note(5, n + 12, b0 + idx * 0.5 + 0.25, 0.45, vel=78 if is_climax else 72)

        # Classic 4-on-floor disco hats + tambourine
        if not (is_intro and bar < 4):
            for q in range(4):
                sb.add_drum(46, b0 + q + 0.5, 92 if not is_brk else 78)
                sb.add_drum(42, b0 + q, 70)
                if not is_brk:
                    sb.add_drum(54, b0 + q + 0.5, 62)
        if bar in (7, 23, 39, 51, 67, 71):
            for idx, tm in enumerate([50, 48, 45, 38]):
                sb.add_drum(tm, b0 + 2.75 + idx * 0.25, 92)
        if bar in (8, 24, 40, 52, 68):
            sb.add_drum(49, b0, 88)

    def dsp_disco(n: int, dur_s: float) -> np.ndarray:
        buf = np.zeros((n, 2), dtype=np.float32)
        spb = 60.0 / bpm
        kick = synth_kick(0.28, 146.0, 50.0, click=0.35, drive=1.28)
        clap = synth_clap(0.16)
        bell = synth_nyse_bell(0.55, 1568.0)
        tk = synth_ticker_click(pitch_hz=3900.0)
        for bar in range(bars):
            is_brk = 40 <= bar < 52
            if bar >= 4:
                for q in range(4):
                    if is_brk and q in (1, 3):
                        continue
                    _add_stereo(buf, (bar * 4 + q) * spb, kick, gain=0.60)
                    if q in (1, 3) and not is_brk:
                        _add_stereo(buf, (bar * 4 + q) * spb, clap, gain=0.36)
            if is_brk:
                for s in (1, 3, 5, 7, 11, 13, 15):
                    _add_stereo(buf, (bar * 4 + s * 0.25) * spb, tk, gain=0.14, pan=0.45 if s % 2 else -0.45)
            if bar in (0, 8, 24, 52, 60, 68):
                _add_stereo(buf, bar * 4 * spb, bell, gain=0.16, pan=0.45)
                if bar >= 52:
                    _add_stereo(buf, (bar * 4 + 0.5) * spb, bell, gain=0.13, pan=-0.42)
        return buf

    return _finalize_midi_track("mus_map_ipo_trading_floor", sb, fs_gain=0.76, reverb_room=0.52, dsp_fn=dsp_disco, sidechain_depth=0.16, widen=0.22)


# 6. Antitrust Canyon — Dramatic Orchestral + CATHEDRAL CHOIR & CHANTING (114 BPM, 68 bars = 143.2s)
def build_antitrust_canyon() -> tuple[np.ndarray, float]:
    bpm, bars = 114, 68
    sb = ScoreBuilder(bpm, bars, seed=606)
    sb.setup_channel(0, 42, vol=104, pan=44, reverb=62, chorus=12)    # Cello ostinato
    sb.setup_channel(1, 43, vol=98, pan=58, reverb=54, chorus=8)      # Contrabass
    sb.setup_channel(2, 60, vol=100, pan=74, reverb=68, chorus=14)    # French Horns
    sb.setup_channel(3, 48, vol=94, pan=50, reverb=72, chorus=20)     # Sweeping Violins/Strings
    sb.setup_channel(4, 52, vol=94, pan=64, reverb=82, chorus=24)     # GM Choir Aahs
    sb.setup_channel(5, 47, vol=104, pan=46, reverb=64, chorus=0)     # Timpani
    sb.setup_channel(6, 14, vol=84, pan=84, reverb=78, chorus=12)     # Tubular Bells
    sb.setup_channel(7, 57, vol=88, pan=80, reverb=64, chorus=8)      # Trombone weight
    sb.setup_channel(9, 48, vol=88, pan=64, reverb=64, chorus=0)      # Orchestra Percussion Kit

    prog_intro = ["Cm", "Cm", "Ab", "G", "Cm", "Fm", "Ab", "G"]  # 8
    prog_m1 = ["Cm", "Cm", "Ab", "G", "Cm", "Fm", "Ab", "G",
               "Cm", "Bb", "Ab", "G", "Fm", "Cm", "Db", "G"]  # 16
    prog_m2 = ["Eb", "Bb", "Cm", "Ab", "Eb", "Bb", "Fm", "G",
               "Cm", "Ab", "Eb", "Bb", "Fm", "Ab", "G", "G"]  # 16 (Senate Hearing Eb/Cm lift!)
    prog_verdict = ["Cm", "Ab", "Fm", "G", "Db", "Cm", "Fm", "G"]  # 8 (Solemn Cathedral Interlude)
    prog_climax = ["Cm", "Cm", "Ab", "G", "Cm", "Fm", "Ab", "G",
                   "Eb", "Bb", "Ab", "G", "Cm", "Db", "G", "G"]  # 16 (Requiem Climax)
    prog_out = ["Cm", "Fm", "Ab", "G"]  # 4
    prog = prog_intro + prog_m1 + prog_m2 + prog_verdict + prog_climax + prog_out  # 68 bars

    for bar, sym in enumerate(prog):
        b0 = bar * 4.0
        root, ch_notes = parse_chord_sym(sym, octave=3)
        r_c = note(root, 2)
        if bar < 8:
            sec = "INTRO"
        elif bar < 24:
            sec = "M1"
        elif bar < 40:
            sec = "M2"
        elif bar < 48:
            sec = "VERDICT"
        elif bar < 64:
            sec = "CLIMAX"
        else:
            sec = "OUT"

        # Driving orchestral cello/bass ostinato (drops to solemn sustain in INTRO & VERDICT)
        if sec in ("INTRO", "VERDICT"):
            sb.add_note(1, r_c, b0 + 0.0, 3.85, vel=82 if sec == "INTRO" else 76)
            if sec == "INTRO" and bar >= 4:
                sb.add_note(0, note(root, 3), b0 + 0.0, 1.85, vel=76)
                sb.add_note(0, note(root, 3) + 7, b0 + 2.0, 1.85, vel=80)
        else:
            pat = [(0.0, 0), (0.5, 0), (0.75, 0), (1.0, 7), (1.5, 0), (2.0, 0), (2.5, 3 if "m" in sym else 4), (3.0, 7), (3.5, 0)]
            for off, iv in pat:
                sb.add_note(0, note(root, 3) + iv, b0 + off, 0.28, vel=96 if off in (0.0, 2.0) else 78)
            sb.add_note(1, r_c, b0 + 0.0, 1.85, vel=98)
            sb.add_note(1, r_c, b0 + 2.0, 1.85, vel=92)

        # French horns heroic thematic melody (skipping bars 48-49 & 56-57 where Nasdaqia motif enters)
        if sec in ("M1", "M2", "CLIMAX", "OUT") and bar not in (48, 49, 56, 57):
            horn_mel = [ch_notes[0] + 12, ch_notes[1] + 12, ch_notes[2] + 12, ch_notes[0] + 24]
            if bar % 2 == 0:
                sb.add_note(2, horn_mel[0], b0 + 0.0, 1.5, vel=94)
                sb.add_note(2, horn_mel[2], b0 + 1.5, 1.0, vel=100)
                sb.add_note(2, horn_mel[1], b0 + 2.5, 1.35, vel=90)
            else:
                sb.add_note(2, horn_mel[2], b0 + 0.0, 1.25, vel=98)
                sb.add_note(2, horn_mel[3] if sym != "G" else note("B", 4), b0 + 1.5, 2.2, vel=102)
            sb.expr_ramp(2, b0, b0 + 3.8, 86, 120, steps=6)
        elif sec == "VERDICT" and bar % 2 == 0:
            sb.add_note(2, ch_notes[2] + 12, b0 + 0.5, 3.0, vel=84)
            sb.expr_ramp(2, b0, b0 + 3.8, 70, 104, steps=6)

        # Low trombone pillars
        if sec in ("M1", "M2", "CLIMAX", "OUT") and (bar % 2 == 0 or sec == "CLIMAX"):
            sb.add_chord(7, [n for n in ch_notes[:2]], b0, 1.85, vel=92 if sec == "CLIMAX" else 80)

        # Sweeping violins countermelody
        if sec in ("M2", "CLIMAX", "OUT"):
            sb.add_chord(3, [n + 12 for n in ch_notes] + [ch_notes[0] + 24], b0, 3.85, vel=88 if sec == "CLIMAX" else 82)
            sb.expr_ramp(3, b0, b0 + 3.8, 84, 122, steps=6)

        # GM Choir Aahs swells layered beneath custom formant choir_synth
        sb.add_chord(4, [n for n in ch_notes] + [ch_notes[0] + 12], b0, 3.8, vel=94 if sec in ("VERDICT", "CLIMAX") else 74)
        sb.expr_ramp(4, b0, b0 + 3.8, 72 if bar % 2 == 0 else 96, 124, steps=6)

        # Thunderous Timpani & Tubular Bells
        if sec not in ("INTRO", "VERDICT"):
            sb.add_note(5, note(root, 2), b0 + 0.0, 0.75, vel=108 if bar % 2 == 0 else 94)
            sb.add_note(5, note(root, 2), b0 + 2.5, 0.55, vel=90)
        if bar in (7, 23, 39, 47, 63, 67):
            for s in range(8):
                sb.add_note(5, note("G", 2), b0 + 2.0 + s * 0.25, 0.2, vel=76 + s * 6)
        if bar % 4 == 0 or sec == "INTRO" and bar % 2 == 0:
            sb.add_note(6, note(root, 4), b0 + 0.0, 2.5, vel=88)
        if bar % 4 == 2 and sec in ("M2", "CLIMAX", "OUT"):
            sb.add_note(6, note(root, 4) + 7, b0 + 2.0, 2.0, vel=80)

        # Orchestral percussion
        if bar in (0, 8, 24, 48, 64):
            sb.add_drum(57, b0, 94)
        if sec not in ("INTRO", "VERDICT"):
            sb.add_drum(35, b0 + 0.0, 102)
            if sec in ("M2", "CLIMAX"):
                sb.add_drum(35, b0 + 2.5, 90)

    # Nasdaqia Horn Leitmotif during Monumental Requiem Climax!
    add_nasdaqia_leitmotif(sb, 2, "C", 4, 48, vel=108, minor=True, answer=True)
    add_nasdaqia_leitmotif(sb, 2, "C", 4, 56, vel=112, minor=True, answer=True)

    # Custom Python/NumPy/SciPy CATHEDRAL CHOIR & RHYTHMIC CHANTING!
    def build_choir(dur_s: float) -> np.ndarray:
        ens = cs.ChoirEnsemble(sr=SR, seed=6060)
        events: list[cs.ChoirEvent] = []
        spb = 60.0 / bpm
        chant_phrases = [
            (["NAS", "DA", "QI", "A"], [1.0, 0.75, 0.75, 1.5]),
            (["LEX", "JU", "DIC", "UM"], [1.0, 0.75, 0.75, 1.5]),
            (["MO", "NO", "PO", "LI"], [1.0, 1.0, 1.0, 1.0]),
            (["SUB", "POE", "NA", "REX"], [1.0, 1.0, 1.0, 1.0]),
            (["DE", "US", "BEL", "LUM"], [1.0, 1.0, 1.0, 1.0]),
            (["SAN", "CTUS", "IN", "DEX"], [1.0, 1.0, 1.0, 1.0]),
        ]
        for bar, sym in enumerate(prog):
            t0 = bar * 4.0 * spb
            root, ch_n = parse_chord_sym(sym, octave=3)
            satb = [ch_n[0], ch_n[1], ch_n[2] + 12, ch_n[0] + 24]
            vowel = "oh" if bar % 4 in (0, 1) else ("ah" if bar % 4 == 2 else "oo")
            if bar < 8:
                # Hushed baritone cathedral chant intro
                if bar % 2 == 0:
                    events.extend(cs.make_chant_bar(t0, bpm, ["LEX", "JU", "DIC", "UM"], [1.0, 1.0, 1.0, 1.0], [note(root, 2), note(root, 2) + 7], gain=0.74, voices_per_note=4, register_override="baritone"))
                events.append(cs.make_pad_chord(t0, 4.0 * spb * 0.96, [ch_n[0], ch_n[2]], vowel="oo", gain=0.52, voices_per_note=3, attack_s=0.35, release_s=0.45))
            elif 40 <= bar < 48:
                # Solemn A Cappella Cathedral Choir Verdict Interlude!
                events.append(cs.make_pad_chord(t0, 4.0 * spb * 0.98, satb, vowel="ah" if bar % 2 else "oh", gain=0.92, voices_per_note=5, attack_s=0.28, release_s=0.42))
            else:
                events.append(cs.make_pad_chord(t0, 4.0 * spb * 0.96, satb, vowel=vowel, gain=0.90 if bar >= 48 else 0.72, voices_per_note=4, attack_s=0.22, release_s=0.35))
                if bar % 2 == 0 or bar >= 48:
                    sylls, beats = chant_phrases[(bar // 2 if bar < 48 else bar) % len(chant_phrases)]
                    chant_notes = [note(root, 2), note(root, 2) + 7, ch_n[0] + 12]
                    events.extend(cs.make_chant_bar(t0, bpm, sylls, beats, chant_notes, gain=0.96 if bar >= 48 else 0.80, voices_per_note=5))
        return ens.render_events(events, dur_s, reverb_wet=0.44, rt60=2.9, wrap_loop=True, hp_hz=110.0)

    return _finalize_midi_track("mus_map_antitrust_canyon", sb, fs_gain=0.72, reverb_room=0.76, reverb_level=0.64, choir_fn=build_choir, fs_mix=0.92, choir_mix=0.80, widen=0.20)


# 7. Cloud Campus — Breezy Future-Funk / Indie Electronic (116 BPM, 72 bars = 149.0s)
def build_cloud_campus() -> tuple[np.ndarray, float]:
    bpm, bars = 116, 72
    sb = ScoreBuilder(bpm, bars, swing=0.08, seed=707)
    sb.setup_channel(0, 5, vol=98, pan=50, reverb=52, chorus=30)     # Glossy DX7 EP2
    sb.setup_channel(1, 37, vol=104, pan=64, reverb=16, chorus=12)   # Bouncy Slap Bass 2
    sb.setup_channel(2, 73, vol=88, pan=76, reverb=64, chorus=18)    # Airy Flute
    sb.setup_channel(3, 81, vol=84, pan=82, reverb=56, chorus=28)    # Glossy Synth Lead
    sb.setup_channel(4, 88, vol=68, pan=44, reverb=70, chorus=36)    # New Age Shimmer Pad
    sb.setup_channel(5, 4, vol=88, pan=36, reverb=56, chorus=26)     # Espresso Bar Rhodes Solo
    sb.setup_channel(9, 24, vol=94, pan=64, reverb=28, chorus=0)     # Pop-Funk Electronic Kit

    prog_intro = ["Ebmaj9", "Dm7", "Cm9", "Bb9", "Abmaj9", "Gm7", "Fm9", "Bb9"]  # 8
    prog_16 = ["Ebmaj9", "Dm7", "Cm9", "Bb9", "Abmaj9", "Gm7", "Fm9", "Bb9",
               "Cm9", "Abmaj9", "Bbmaj9", "Gm7", "Fm9", "Gm7", "Abmaj9", "Bb9"]  # 16
    prog_b = ["Ebmaj9", "G7", "Cm9", "Bb9", "Abmaj9", "Gm7", "Fm9", "Bb9",
              "Abmaj9", "Bb9", "Gm7", "Cm9", "Fm9", "Gm7", "Abmaj9", "Bb9"]  # 16
    prog_brk = ["Abmaj9", "Gm7", "Fm9", "Ebmaj9", "Abmaj9", "G7", "Cm9", "Bb9",
                "Abmaj9", "Gm7", "Fm9", "Bb9"]  # 12
    prog_out = ["Ebmaj9", "Cm9", "Fm9", "Bb9"]  # 4
    prog = prog_intro + prog_16 + prog_b + prog_brk + prog_16 + prog_out  # 72 bars

    ep_solo = [
        [(0.0, "G", 5, 0.5), (0.5, "Bb", 5, 0.5), (1.0, "C", 6, 0.75), (1.75, "D", 6, 0.5), (2.25, "C", 6, 0.75), (3.0, "Bb", 5, 0.75)],
        [(0.0, "G", 5, 0.75), (1.0, "F", 5, 0.5), (1.5, "Eb", 5, 0.75), (2.5, "D", 5, 0.5), (3.0, "F", 5, 0.75)],
        [(0.0, "Eb", 5, 0.5), (0.5, "G", 5, 0.5), (1.0, "Bb", 5, 0.75), (2.0, "C", 6, 0.75), (2.75, "Bb", 5, 1.0)],
        [(0.0, "F", 5, 0.75), (0.75, "G", 5, 0.5), (1.5, "Ab", 5, 0.75), (2.5, "Bb", 5, 1.25)],
    ]

    for bar, sym in enumerate(prog):
        b0 = bar * 4.0
        root, ch_notes = parse_chord_sym(sym, octave=4)
        r_b = note(root, 2)
        if bar < 8:
            sec = "INTRO"
        elif bar < 24:
            sec = "A"
        elif bar < 40:
            sec = "B"
        elif bar < 52:
            sec = "BRK"
        elif bar < 68:
            sec = "CLIMAX"
        else:
            sec = "OUT"

        # Lush syncopated maj9/m9 chords
        hits = [(0.0, 1.8, 76), (2.0, 1.8, 72)] if sec in ("INTRO", "BRK") else [(0.0, 0.9, 82), (0.75, 0.65, 68), (1.5, 0.9, 78), (2.5, 0.65, 72), (3.25, 0.6, 74)]
        for off, d, v in hits:
            sb.add_chord(0, ch_notes, b0 + off, d, vel=v, strum_beats=0.02)

        # Shimmer pad
        sb.add_chord(4, [n for n in ch_notes[:4]], b0, 3.85, vel=76 if sec in ("B", "CLIMAX") else 62)

        # Bouncy syncopated bass
        if not (sec == "INTRO" and bar < 4):
            bass_pat = [(0.0, r_b, 106), (0.75, r_b + 12, 86), (1.5, r_b + 7, 94), (2.25, r_b, 92), (3.0, r_b + 10 if "m" in sym or "7" in sym else r_b + 12, 92), (3.5, r_b + 5, 84)]
            for off, p, v in bass_pat:
                sb.add_note(1, p, b0 + off, 0.34, vel=v - (14 if sec == "BRK" else 0))

        # Leads by section
        if sec in ("INTRO", "A", "OUT"):
            sb.add_note(2, ch_notes[2] + 12, b0 + 0.5, 1.0, vel=82)
            sb.add_note(2, ch_notes[3] + 12 if len(ch_notes) > 3 else ch_notes[0] + 24, b0 + 1.5, 0.75, vel=86)
            sb.add_note(2, ch_notes[1] + 12, b0 + 2.5, 1.25, vel=78)
        elif sec == "BRK":
            for off, nm, oc, d in ep_solo[(bar - 40) % 4]:
                sb.add_note(5, note(nm, oc), b0 + off, d, vel=90)
            if bar % 2 == 1:
                sb.add_note(2, ch_notes[-1] + 12, b0 + 2.5, 1.2, vel=76)
        else:
            mel = [ch_notes[0] + 12, ch_notes[2] + 12, ch_notes[3] + 12 if len(ch_notes) > 3 else ch_notes[1] + 12, ch_notes[1] + 12]
            sb.add_note(3, mel[0], b0 + 0.0, 0.75, vel=88 if sec == "CLIMAX" else 84)
            sb.add_note(3, mel[1], b0 + 0.75, 0.5, vel=92 if sec == "CLIMAX" else 88)
            sb.add_note(3, mel[2], b0 + 1.5, 1.0, vel=96 if sec == "CLIMAX" else 92)
            sb.add_note(3, mel[3], b0 + 2.75, 0.75, vel=88 if sec == "CLIMAX" else 84)
            sb.add_note(2, ch_notes[-1] + 12, b0 + 2.0, 1.5, vel=76 if sec == "CLIMAX" else 70)

        if not (sec == "INTRO" and bar < 4):
            for q in range(4):
                sb.add_drum(42, b0 + q, 68 if sec != "BRK" else 54)
                sb.add_drum(46, b0 + q + 0.5, 86 if sec != "BRK" else 64)
            sb.add_drum(54, b0 + 1.5, 58)
            sb.add_drum(54, b0 + 3.5, 60)
        if bar in (8, 24, 40, 52, 68):
            sb.add_drum(49, b0, 76)

    def dsp_ff(n: int, dur_s: float) -> np.ndarray:
        buf = np.zeros((n, 2), dtype=np.float32)
        spb = 60.0 / bpm
        kick = synth_kick(0.28, 138.0, 48.0, click=0.30, drive=1.22)
        clap = synth_clap(0.15)
        for bar in range(bars):
            if bar < 4 or (40 <= bar < 48):
                continue
            for q in range(4):
                _add_stereo(buf, (bar * 4 + q) * spb, kick, gain=0.56)
                if q in (1, 3):
                    _add_stereo(buf, (bar * 4 + q) * spb, clap, gain=0.30)
        return buf

    return _finalize_midi_track("mus_map_cloud_campus", sb, fs_gain=0.76, reverb_room=0.58, dsp_fn=dsp_ff, sidechain_depth=0.26, widen=0.24)


# 8. Wall Street Corridor — High-Roller Orchestral Disco / Big-Band Funk (124 BPM, 76 bars = 147.1s)
def build_wall_street_corridor() -> tuple[np.ndarray, float]:
    bpm, bars = 124, 76
    sb = ScoreBuilder(bpm, bars, swing=0.05, seed=808)
    sb.setup_channel(0, 36, vol=106, pan=64, reverb=16, chorus=8)     # Disco Slap/Octave Bass
    sb.setup_channel(1, 61, vol=94, pan=84, reverb=46, chorus=14)     # Big-Band Brass Section
    sb.setup_channel(2, 48, vol=88, pan=44, reverb=58, chorus=22)     # Sweeping Disco Violins
    sb.setup_channel(3, 65, vol=96, pan=70, reverb=54, chorus=18)     # Alto Sax SOLO!
    sb.setup_channel(4, 28, vol=84, pan=36, reverb=32, chorus=14)     # Muted Funk Guitar
    sb.setup_channel(5, 56, vol=88, pan=92, reverb=46, chorus=10)     # Trumpet accents & shout fanfare
    sb.setup_channel(9, 0, vol=96, pan=64, reverb=30, chorus=0)       # Standard crisp kit

    prog_intro = ["Bbmaj7", "Gm7", "Cm9", "F9", "Bbmaj7", "D7#9", "Gm7", "F9"]  # 8
    prog_a = ["Bbmaj7", "Gm7", "Cm9", "F9", "Bbmaj7", "D7#9", "Gm7", "F9",
              "Ebmaj9", "F9", "Dm7", "Gm7", "Cm9", "F9", "Bbmaj9", "F9"]  # 16
    prog_b = ["Ebmaj9", "F9", "Dm7", "Gm7", "Cm9", "F9", "Bbmaj9", "D7#9",
              "Gm7", "C9", "Cm9", "F9", "Ebmaj9", "F9", "Bbmaj9", "F9"]  # 16
    prog_out = ["Cm9", "F9", "Bbmaj9", "F9"]  # 4
    full = prog_intro + prog_a + prog_b + prog_a + prog_b + prog_out  # 76 bars

    sax_solo_1 = [
        [(0.0, "D", 5, 0.5), (0.5, "F", 5, 0.5), (1.0, "G", 5, 0.75), (1.75, "Bb", 5, 0.5), (2.25, "A", 5, 0.75), (3.0, "G", 5, 0.75)],
        [(0.0, "F", 5, 1.0), (1.0, "Eb", 5, 0.5), (1.5, "D", 5, 0.5), (2.0, "C", 5, 0.75), (3.0, "F", 5, 0.75)],
        [(0.0, "Bb", 5, 0.5), (0.5, "A", 5, 0.5), (1.0, "G", 5, 0.5), (1.5, "F", 5, 0.5), (2.0, "D", 5, 1.0), (3.0, "Eb", 5, 0.75)],
        [(0.0, "G", 5, 0.75), (0.75, "A", 5, 0.5), (1.5, "Bb", 5, 1.25), (3.0, "C", 6, 0.75)],
    ]
    sax_solo_2 = [
        [(0.0, "F", 5, 0.5), (0.5, "G", 5, 0.5), (1.0, "Bb", 5, 0.5), (1.5, "C", 6, 0.5), (2.0, "D", 6, 1.0), (3.0, "C", 6, 0.75)],
        [(0.0, "Bb", 5, 0.75), (0.75, "A", 5, 0.5), (1.5, "G", 5, 0.75), (2.25, "F", 5, 0.75), (3.0, "D", 5, 0.75)],
        [(0.0, "Eb", 5, 0.5), (0.5, "G", 5, 0.5), (1.0, "Bb", 5, 0.75), (2.0, "A", 5, 0.5), (2.5, "G", 5, 1.0)],
        [(0.0, "F", 5, 0.5), (0.5, "G", 5, 0.5), (1.0, "A", 5, 0.75), (2.0, "Bb", 5, 1.75)],
    ]

    for bar, sym in enumerate(full):
        b0 = bar * 4.0
        root, ch_notes = parse_chord_sym(sym, octave=4)
        r_b = note(root, 2)
        is_intro = bar < 8
        is_b = 24 <= bar < 40
        is_solo = 40 <= bar < 56
        is_shout = 56 <= bar < 72
        is_big = is_b or is_shout or bar >= 72

        # Octave disco bassline
        for e in range(8):
            p = r_b + (12 if e % 2 == 1 else 0)
            sb.add_note(0, p, b0 + e * 0.5, 0.34, vel=102 if e % 2 == 0 else 86)

        # Funk guitar skank
        if not (is_intro and bar < 4):
            for s in range(16):
                if s in (2, 6, 10, 14, 15):
                    sb.add_chord(4, ch_notes[:3], b0 + s * 0.25, 0.14, vel=84)

        # Big-band brass punches
        if bar % 2 == 0:
            sb.add_chord(1, ch_notes[:3], b0 + 0.0, 0.22, vel=100 if is_big else 84)
            sb.add_chord(1, ch_notes[:3], b0 + 1.5, 0.20, vel=88)
            if bar not in (56, 57, 64, 65):
                sb.add_chord(5, [ch_notes[2] + 12], b0 + 2.5, 0.24, vel=94)
        else:
            sb.add_chord(1, ch_notes[:3], b0 + 0.75, 0.20, vel=88)
            sb.add_chord(1, ch_notes[:3], b0 + 3.0, 0.35, vel=98)

        # Sweeping violins
        if not (is_intro and bar < 4):
            sb.add_chord(2, [n + 12 for n in ch_notes[:3]], b0, 3.8, vel=90 if is_big else 76)
            sb.expr_ramp(2, b0, b0 + 3.75, 84, 122, steps=6)

        # Extended Two-Chorus Alto Sax Spotlight Solo + Shout Chorus fills!
        if is_solo:
            solo_src = sax_solo_1 if bar < 48 else sax_solo_2
            for off, nm, oc, d in solo_src[(bar - 40) % 4]:
                sb.add_note(3, note(nm, oc), b0 + off, d, vel=100)
        elif is_shout and bar % 2 == 1:
            sb.add_note(3, ch_notes[2] + 12, b0 + 1.5, 2.0, vel=92)
        elif is_b and bar % 2 == 1:
            sb.add_note(3, ch_notes[2] + 12, b0 + 2.0, 1.5, vel=82)

        # Crisp disco ride/hat groove
        for q in range(4):
            sb.add_drum(51 if is_big else 42, b0 + q, 78)
            sb.add_drum(46, b0 + q + 0.5, 92)
        sb.add_drum(38, b0 + 1.0, 96)
        sb.add_drum(38, b0 + 3.0, 98)
        if bar in (0, 8, 24, 40, 56, 72):
            sb.add_drum(49, b0, 94)
        if bar in (7, 23, 39, 55, 71, 75):
            for idx, tm in enumerate([50, 48, 45, 43]):
                sb.add_drum(tm, b0 + 2.5 + idx * 0.35, 94)

    # Nasdaqia Leitmotif Trumpet Shout in Bull-Run Climax!
    add_nasdaqia_leitmotif(sb, 5, "Bb", 4, 56, vel=106, minor=False, answer=True)
    add_nasdaqia_leitmotif(sb, 5, "Bb", 4, 64, vel=110, minor=False, answer=True)

    def dsp_bigband(n: int, dur_s: float) -> np.ndarray:
        buf = np.zeros((n, 2), dtype=np.float32)
        spb = 60.0 / bpm
        kick = synth_kick(0.27, 148.0, 49.0, click=0.35, drive=1.25)
        bell = synth_nyse_bell(0.55, 1480.0)
        for bar in range(bars):
            for q in range(4):
                _add_stereo(buf, (bar * 4 + q) * spb, kick, gain=0.58)
            if bar in (0, 56, 64):
                _add_stereo(buf, bar * 4 * spb, bell, gain=0.16, pan=0.4)
        return buf

    return _finalize_midi_track("mus_map_wall_street_corridor", sb, fs_gain=0.74, reverb_room=0.54, dsp_fn=dsp_bigband, sidechain_depth=0.14, widen=0.22)


# 9. Fab Foundry — Industrial Orchestral + WAR CHOIR & CHANTING (130 BPM, 76 bars = 140.3s)
def build_fab_foundry() -> tuple[np.ndarray, float]:
    bpm, bars = 130, 76
    sb = ScoreBuilder(bpm, bars, seed=909)
    sb.setup_channel(0, 58, vol=104, pan=48, reverb=54, chorus=10)    # Tuba / menacing low brass
    sb.setup_channel(1, 57, vol=98, pan=80, reverb=56, chorus=14)     # Trombone ostinato
    sb.setup_channel(2, 44, vol=96, pan=42, reverb=60, chorus=18)     # Tremolo double-time strings
    sb.setup_channel(3, 52, vol=94, pan=64, reverb=74, chorus=22)     # GM Choir Aahs
    sb.setup_channel(4, 30, vol=84, pan=74, reverb=42, chorus=18)     # Industrial Distortion Guitar riff
    sb.setup_channel(5, 47, vol=104, pan=56, reverb=60, chorus=0)     # Timpani
    sb.setup_channel(6, 116, vol=96, pan=64, reverb=50, chorus=0)     # Taiko war drums
    sb.setup_channel(7, 61, vol=92, pan=70, reverb=58, chorus=12)     # Overdrive War Brass Lead
    sb.setup_channel(9, 16, vol=100, pan=64, reverb=38, chorus=0)     # Power Kit

    prog_intro = ["Dm", "Dm", "Eb", "Dm", "Dm", "Bb", "A", "A"]  # 8
    prog_16 = ["Dm", "Dm", "Eb", "Dm", "Dm", "Bb", "A", "A",
               "Dm", "Eb", "F", "Eb", "Gm", "Dm", "A", "A"]  # 16
    prog_b = ["Dm", "Dm", "Gm", "A", "Bb", "Eb", "Dm", "A",
              "Gm", "Dm", "Eb", "F", "Gm", "Bb", "A", "A"]  # 16
    prog_furnace = ["Dm", "Eb", "Dm", "A", "Bb", "Gm", "Dm", "A",
                    "Dm", "Eb", "Gm", "A"]  # 12
    prog_climax = ["Dm", "Dm", "Eb", "Dm", "Gm", "Bb", "A", "A",
                   "Dm", "Eb", "F", "Eb", "Gm", "Bb", "Dm", "A",
                   "Dm", "Bb", "Gm", "A"]  # 20
    prog_out = ["Dm", "Eb", "A", "A"]  # 4
    prog = prog_intro + prog_16 + prog_b + prog_furnace + prog_climax + prog_out  # 76 bars

    for bar, sym in enumerate(prog):
        b0 = bar * 4.0
        root, ch_notes = parse_chord_sym(sym, octave=3)
        r_low = note(root, 2)
        is_intro = bar < 8
        is_b = 24 <= bar < 40
        is_furnace = 40 <= bar < 52
        is_climax = 52 <= bar < 72
        is_war = bar >= 16 and not is_furnace

        # Brutal low brass / industrial guitar chug
        if not is_furnace and not (is_intro and bar < 4):
            riff = [0.0, 0.5, 0.75, 1.5, 2.0, 2.5, 3.0, 3.25] if bar % 2 == 0 else [0.0, 0.5, 1.0, 1.5, 2.0, 2.75, 3.5]
            for off in riff:
                sb.add_note(0, r_low, b0 + off, 0.30, vel=106)
                sb.add_note(4, r_low + 12, b0 + off, 0.24, vel=94 if is_war else 76)
            sb.add_chord(1, [n - 12 if n > 55 else n for n in ch_notes[:2]], b0, 1.85, vel=98)
            sb.add_chord(1, [n - 12 if n > 55 else n for n in ch_notes[:2]], b0 + 2.0, 1.75, vel=102)
        else:
            sb.add_note(0, r_low, b0, 3.85, vel=92)

        # Nanometer Overdrive B & Climax aggressive brass melody
        if (is_b or is_climax) and bar not in (52, 53, 60, 61):
            sb.add_note(7, ch_notes[0] + 12, b0 + 0.0, 0.75, vel=96)
            sb.add_note(7, ch_notes[2] + 12, b0 + 0.75, 0.75, vel=100)
            sb.add_note(7, ch_notes[1] + 12, b0 + 1.5, 1.0, vel=94)
            sb.add_note(7, ch_notes[0] + 24, b0 + 2.75, 1.0, vel=102)

        # Double-time frantic tremolo string spiccato
        if not is_intro and not is_furnace:
            for s in range(16):
                p = ch_notes[s % len(ch_notes)] + 12 + (12 if s % 4 == 2 else 0)
                sb.add_note(2, p, b0 + s * 0.25, 0.20, vel=82 if is_climax else (74 if s % 4 == 0 else 58), humanize_ms=0.0)

        # GM Choir Aahs thunder
        if bar >= 8:
            sb.add_chord(3, ch_notes + [ch_notes[0] + 12], b0, 3.85, vel=96 if is_climax else (84 if is_war else 72))

        # Taiko & Timpani volcanic rhythm
        sb.add_note(5, r_low, b0, 0.45, vel=108)
        sb.add_note(6, note("D", 2), b0 + 0.0, 0.3, vel=110)
        sb.add_note(6, note("D", 2), b0 + 1.5, 0.3, vel=98)
        sb.add_note(6, note("D", 2), b0 + 2.0, 0.3, vel=106)
        sb.add_note(6, note("G", 2), b0 + 3.0, 0.3, vel=100)
        if not is_furnace and not (is_intro and bar < 4):
            sb.add_drum(38, b0 + 1.0, 102)
            sb.add_drum(38, b0 + 3.0, 106)
            for e in range(8):
                sb.add_drum(42, b0 + e * 0.5, 74)
        if bar in (0, 8, 24, 40, 52, 72):
            sb.add_drum(49, b0, 98)

    # Nasdaqia Leitmotif War Brass in Lithography Climax!
    add_nasdaqia_leitmotif(sb, 7, "D", 4, 52, vel=108, minor=True, answer=True)
    add_nasdaqia_leitmotif(sb, 7, "D", 4, 60, vel=112, minor=True, answer=True)

    def dsp_foundry(n: int, dur_s: float) -> np.ndarray:
        buf = np.zeros((n, 2), dtype=np.float32)
        spb = 60.0 / bpm
        kick = synth_kick(0.29, 155.0, 44.0, click=0.55, drive=1.80)
        anvil_hi = synth_anvil_hit(0.75, 1.0)
        anvil_lo = synth_anvil_hit(0.85, 0.84)
        for bar in range(bars):
            is_furnace = 40 <= bar < 52
            is_climax = 52 <= bar < 72
            if not is_furnace and bar >= 4:
                for q in (0.0, 1.5, 2.0, 3.25):
                    _add_stereo(buf, (bar * 4 + q) * spb, kick, gain=0.62)
            _add_stereo(buf, (bar * 4 + 1.0) * spb, anvil_hi, gain=0.25 if is_climax else 0.21, pan=-0.38)
            _add_stereo(buf, (bar * 4 + 3.0) * spb, anvil_lo, gain=0.27 if is_climax else 0.24, pan=0.40)
            if is_climax or bar % 4 == 3:
                _add_stereo(buf, (bar * 4 + 3.5) * spb, anvil_hi, gain=0.20, pan=0.15)
        return buf

    # Fierce Baritone/Mixed WAR CHOIR & RHYTHMIC CHANTING!
    def build_war_choir(dur_s: float) -> np.ndarray:
        ens = cs.ChoirEnsemble(sr=SR, seed=9090)
        events: list[cs.ChoirEvent] = []
        spb = 60.0 / bpm
        chants = [
            (["FOR", "GE", "FER", "RUM"], [1.0, 1.0, 1.0, 1.0]),
            (["BEL", "LUM", "NAS", "DA", "QI", "A"], [1.0, 1.0, 0.5, 0.5, 0.5, 0.5]),
            (["SI", "LI", "CON", "REX"], [1.0, 1.0, 1.0, 1.0]),
            (["HY", "PER", "SCA", "LE"], [1.0, 1.0, 1.0, 1.0]),
            (["VIX", "AU", "RUM", "REX"], [1.0, 1.0, 1.0, 1.0]),
            (["NAS", "DA", "QI", "A", "DE", "US"], [0.5, 0.5, 0.5, 0.5, 1.0, 1.0]),
        ]
        for bar, sym in enumerate(prog):
            if bar < 4:
                continue
            t0 = bar * 4.0 * spb
            root, ch_n = parse_chord_sym(sym, octave=3)
            sylls, beats = chants[bar % len(chants)]
            notes_low = [note(root, 2), note(root, 2) + 7, note(root, 3)]
            is_furnace = 40 <= bar < 52
            is_climax = 52 <= bar < 72
            events.extend(
                cs.make_chant_bar(
                    t0, bpm, sylls, beats, notes_low,
                    gain=1.02 if is_climax else (0.94 if is_furnace else 0.86),
                    voices_per_note=5,
                    register_override="baritone" if is_furnace else None,
                )
            )
            if 24 <= bar < 40 or is_climax:
                events.append(cs.make_pad_chord(t0, 4.0 * spb * 0.94, [ch_n[0] + 12, ch_n[2] + 12, ch_n[0] + 24], vowel="ah", gain=0.66 if is_climax else 0.52, voices_per_note=3, attack_s=0.14, release_s=0.22))
        return ens.render_events(events, dur_s, reverb_wet=0.38, rt60=2.3, wrap_loop=True, hp_hz=105.0)

    return _finalize_midi_track("mus_map_fab_foundry", sb, fs_gain=0.72, reverb_room=0.62, dsp_fn=dsp_foundry, choir_fn=build_war_choir, fs_mix=0.90, dsp_mix=0.95, choir_mix=0.82, widen=0.22)


# 10. Metaverse Plaza — Lush Outrun Synthwave (108 BPM, 64 bars = 142.2s)
def build_metaverse_plaza() -> tuple[np.ndarray, float]:
    bpm, bars = 108, 64
    sb = ScoreBuilder(bpm, bars, seed=1010)
    sb.setup_channel(0, 62, vol=90, pan=48, reverb=68, chorus=42)    # Warm Saw Brass Pad (Juno!)
    sb.setup_channel(1, 38, vol=104, pan=64, reverb=16, chorus=16)   # Pulsing 8th Juno Bass
    sb.setup_channel(2, 81, vol=92, pan=72, reverb=66, chorus=38)    # Dreamy Chorus Saw Lead
    sb.setup_channel(3, 98, vol=72, pan=36, reverb=70, chorus=30)    # Shimmer Arpeggio
    sb.setup_channel(4, 89, vol=68, pan=64, reverb=76, chorus=40)    # Warm sub pad
    sb.setup_channel(5, 80, vol=86, pan=38, reverb=64, chorus=34)    # Hologram Harmony Counter-Lead
    sb.setup_channel(9, 25, vol=88, pan=64, reverb=42, chorus=0)     # 808 hats/toms

    prog_intro = ["F#m", "D", "A", "E", "F#m", "D", "Bm", "C#7"]  # 8
    prog_16 = ["F#m", "D", "A", "E", "F#m", "D", "Bm", "C#7",
               "D", "E", "F#m", "A", "D", "E", "C#7", "C#7"]  # 16
    prog_b = ["D", "E", "F#m", "A", "Bm", "D", "E", "C#7",
              "F#m", "E", "D", "A", "Bm", "D", "C#7", "C#7"]  # 16
    prog_brk = ["D", "A", "E", "F#m", "D", "Bm", "E", "C#7"]  # 8
    prog = prog_intro + prog_16 + prog_b + prog_brk + prog_16  # 64 bars

    mel_a = [
        [(0.0, "C#", 5, 1.5), (1.5, "E", 5, 0.75), (2.25, "F#", 5, 1.5)],
        [(0.0, "A", 5, 1.0), (1.0, "F#", 5, 0.75), (2.0, "D", 5, 1.75)],
        [(0.0, "E", 5, 1.25), (1.5, "C#", 5, 0.75), (2.5, "A", 5, 1.25)],
        [(0.0, "G#", 5, 1.5), (1.5, "B", 5, 0.75), (2.5, "E", 5, 1.25)],
    ]
    mel_b = [
        [(0.0, "F#", 5, 1.0), (1.0, "A", 5, 0.75), (1.75, "B", 5, 1.0), (2.75, "A", 5, 1.0)],
        [(0.0, "G#", 5, 1.25), (1.5, "E", 5, 0.75), (2.25, "B", 5, 1.5)],
        [(0.0, "A", 5, 0.75), (0.75, "B", 5, 0.75), (1.5, "C#", 6, 1.25), (2.75, "A", 5, 1.0)],
        [(0.0, "G#", 5, 1.0), (1.0, "F#", 5, 0.75), (2.0, "E", 5, 1.75)],
    ]

    for bar, sym in enumerate(prog):
        b0 = bar * 4.0
        root, ch_notes = parse_chord_sym(sym, octave=3)
        r_b = note(root, 2)
        is_intro = bar < 8
        is_b = 24 <= bar < 40
        is_brk = 40 <= bar < 48
        is_climax = bar >= 48

        # Classic Juno pulsing 8th-note synth bass
        if is_brk or (is_intro and bar < 4):
            sb.add_note(1, r_b, b0, 3.85, vel=82, humanize_ms=0.0)
        else:
            for e in range(8):
                sb.add_note(1, r_b, b0 + e * 0.5, 0.34, vel=100 if e % 2 == 0 else 86, humanize_ms=0.0)

        # Lush warm saw-brass Juno pads
        sb.add_chord(0, [n + 12 for n in ch_notes], b0, 3.88, vel=86 if is_climax else 76)
        sb.add_chord(4, ch_notes, b0, 3.9, vel=64)

        # Dreamy arpeggios
        arp = ch_notes + [ch_notes[0] + 12, ch_notes[1] + 12]
        for s in range(8):
            sb.add_note(3, arp[s % len(arp)] + 24, b0 + s * 0.5, 0.28, vel=76 if is_brk else 66, humanize_ms=0.0)

        # Leads by section
        if 8 <= bar < 24:
            for off, nm, oc, d in mel_a[bar % 4]:
                sb.add_note(2, note(nm, oc), b0 + off, d, vel=90)
        elif is_b:
            for off, nm, oc, d in mel_b[bar % 4]:
                sb.add_note(5, note(nm, oc), b0 + off, d, vel=92)
            for off, nm, oc, d in mel_a[bar % 4]:
                sb.add_note(2, note(nm, oc), b0 + off, d, vel=76)
        elif is_brk:
            for off, nm, oc, d in mel_a[bar % 4]:
                sb.add_note(2, note(nm, oc), b0 + off, d, vel=84)
        elif is_climax:
            if bar not in (48, 49, 56, 57):
                for off, nm, oc, d in mel_a[bar % 4]:
                    sb.add_note(2, note(nm, oc), b0 + off, d, vel=96)
                for off, nm, oc, d in mel_b[bar % 4]:
                    sb.add_note(5, note(nm, oc), b0 + off, d, vel=88)

        # Hats + iconic synthwave tom fill
        if not is_brk and not (is_intro and bar < 4):
            for e in range(8):
                sb.add_drum(42, b0 + e * 0.5, 70 if e % 2 else 58)
        if bar in (7, 23, 39, 47, 63):
            for idx, tm in enumerate([50, 48, 45, 43, 41]):
                sb.add_drum(tm, b0 + 2.0 + idx * 0.38, 94)

    # Nasdaqia Leitmotif in Sunset Overdrive Climax!
    add_nasdaqia_leitmotif(sb, 2, "F#", 5, 48, vel=104, minor=True, answer=True)
    add_nasdaqia_leitmotif(sb, 5, "F#", 4, 48, vel=94, minor=True, answer=True)
    add_nasdaqia_leitmotif(sb, 2, "F#", 5, 56, vel=106, minor=True, answer=True)

    def dsp_outrun(n: int, dur_s: float) -> np.ndarray:
        buf = np.zeros((n, 2), dtype=np.float32)
        spb = 60.0 / bpm
        kick = synth_kick(0.35, 136.0, 46.0, click=0.28, drive=1.28)
        snare = synth_gated_snare(0.38)
        for bar in range(bars):
            if bar < 4 or (40 <= bar < 47):
                continue
            for q in (0, 2):
                if bar == 47 and q >= 2:
                    continue
                _add_stereo(buf, (bar * 4 + q) * spb, kick, gain=0.64)
            for q in (1, 3):
                if bar == 47 and q >= 3:
                    continue
                _add_stereo(buf, (bar * 4 + q) * spb, snare, gain=0.46)
        return buf

    return _finalize_midi_track("mus_map_metaverse_plaza", sb, fs_gain=0.72, reverb_room=0.74, reverb_level=0.64, dsp_fn=dsp_outrun, sidechain_depth=0.28, widen=0.28)


# 11. Battle Forecast of War — Moody Neon-Pastel Night Synthwave (108 BPM, 64 bars = 142.2s)
def build_battle_forecast_war() -> tuple[np.ndarray, float]:
    bpm, bars = 108, 64
    sb = ScoreBuilder(bpm, bars, seed=1111)
    sb.setup_channel(0, 89, vol=88, pan=52, reverb=78, chorus=42)    # Warm Analog Pad
    sb.setup_channel(1, 38, vol=100, pan=64, reverb=22, chorus=14)   # Deep Night Synth Bass
    sb.setup_channel(2, 91, vol=74, pan=74, reverb=82, chorus=38)    # Choir Pad shimmer
    sb.setup_channel(3, 5, vol=82, pan=38, reverb=70, chorus=30)     # Nocturnal bell arp
    sb.setup_channel(4, 53, vol=70, pan=64, reverb=84, chorus=26)    # Soft Voice Oohs (GM 53!)
    sb.setup_channel(5, 11, vol=78, pan=78, reverb=76, chorus=24)    # Midnight Vibraphone Countermelody
    sb.setup_channel(9, 25, vol=78, pan=64, reverb=46, chorus=0)     # Soft 808 night kit

    prog_intro = ["C#m9", "A", "E", "B", "C#m9", "A", "F#m9", "G#7"]  # 8
    prog_16 = ["C#m9", "A", "E", "B", "C#m9", "A", "F#m9", "G#7",
               "Amaj9", "B", "C#m9", "G#m7", "F#m9", "E", "G#7", "G#7"]  # 16
    prog_b = ["Amaj9", "B", "C#m9", "E", "F#m9", "G#m7", "Amaj9", "G#7",
              "C#m9", "F#m9", "Amaj9", "B", "F#m9", "E", "G#7", "G#7"]  # 16
    prog_still = ["C#m9", "Amaj9", "F#m9", "G#7", "E", "B", "F#m9", "G#7"]  # 8
    prog = prog_intro + prog_16 + prog_b + prog_still + prog_16  # 64 bars

    for bar, sym in enumerate(prog):
        b0 = bar * 4.0
        root, ch_notes = parse_chord_sym(sym, octave=3)
        r_b = note(root, 2)
        is_intro = bar < 8
        is_b = 24 <= bar < 40
        is_still = 40 <= bar < 48
        is_climax = bar >= 48

        # Deep calm pulsing bass
        if is_still or (is_intro and bar < 4):
            sb.add_note(1, r_b, b0 + 0.0, 3.8, vel=80)
        else:
            sb.add_note(1, r_b, b0 + 0.0, 1.8, vel=94)
            sb.add_note(1, r_b, b0 + 2.0, 1.2, vel=88)
            sb.add_note(1, r_b + (7 if bar % 2 == 0 else 0), b0 + 3.25, 0.65, vel=82)

        # Moody analog pads
        sb.add_chord(0, [n + 12 for n in ch_notes], b0, 3.92, vel=78 if is_climax else 72)
        sb.add_chord(2, ch_notes, b0, 3.92, vel=64 if is_still else 56)

        # Nocturnal misty arpeggios
        arp = ch_notes + [ch_notes[1] + 12, ch_notes[2] + 12]
        for s in range(8):
            if s != 5:
                sb.add_note(3, arp[s % len(arp)] + 24, b0 + s * 0.5, 0.45, vel=68 if s % 2 == 0 else 54)

        # Midnight Ticker countermelody (B & Climax)
        if is_b or is_climax:
            sb.add_note(5, ch_notes[2] + 24, b0 + 0.5, 1.25, vel=76 if is_b else 84)
            sb.add_note(5, ch_notes[1] + 24, b0 + 2.25, 1.4, vel=72 if is_b else 80)

        # Soft GM Voice Oohs floating melody
        if bar >= 4:
            sb.add_note(4, ch_notes[1] + 24, b0 + 0.5, 2.5, vel=72 if is_still else 64)
            sb.expr_ramp(4, b0, b0 + 3.8, 56, 102 if is_climax else 96, steps=6)

        if not is_still and not (is_intro and bar < 4):
            for e in range(8):
                if e % 2 == 1:
                    sb.add_drum(42, b0 + e * 0.5, 54 if is_climax else 50)
            if bar % 2 == 1:
                sb.add_drum(37, b0 + 3.0, 62)

    def dsp_night(n: int, dur_s: float) -> np.ndarray:
        buf = np.zeros((n, 2), dtype=np.float32)
        spb = 60.0 / bpm
        kick = synth_kick(0.36, 118.0, 42.0, click=0.18, drive=1.12)
        snare = synth_gated_snare(0.32)
        tk = synth_ticker_click(pitch_hz=2600.0)
        for bar in range(bars):
            if bar < 4 or (40 <= bar < 48):
                continue
            _add_stereo(buf, (bar * 4 + 0.0) * spb, kick, gain=0.52)
            _add_stereo(buf, (bar * 4 + 2.5) * spb, kick, gain=0.40)
            _add_stereo(buf, (bar * 4 + 1.0) * spb, snare, gain=0.22)
            _add_stereo(buf, (bar * 4 + 3.0) * spb, snare, gain=0.24)
            if 24 <= bar < 40 or bar >= 48:
                _add_stereo(buf, (bar * 4 + 3.5) * spb, tk, gain=0.10, pan=-0.5 if bar % 2 else 0.5)
        return buf

    # Ethereal wordless "oo"/"m" choir humming pads in the night fog!
    def build_soft_oohs(dur_s: float) -> np.ndarray:
        ens = cs.ChoirEnsemble(sr=SR, seed=11110)
        events: list[cs.ChoirEvent] = []
        spb = 60.0 / bpm
        for bar, sym in enumerate(prog):
            if bar % 2 == 0:
                _, ch_n = parse_chord_sym(sym, octave=4)
                is_still = 40 <= bar < 48
                vowel = "oo" if (bar // 2) % 2 == 0 else "m"
                notes_c = [ch_n[0] - 12, ch_n[0], ch_n[2]] if is_still else [ch_n[0], ch_n[2]]
                events.append(cs.make_pad_chord(bar * 4.0 * spb, 8.0 * spb * 0.96, notes_c, vowel=vowel, gain=0.64 if is_still else 0.48, voices_per_note=4 if is_still else 3, attack_s=0.65, release_s=0.85))
        return ens.render_events(events, dur_s, reverb_wet=0.56, rt60=3.1, wrap_loop=True, hp_hz=180.0, lp_hz=4600.0)

    return _finalize_midi_track("mus_battle_forecast_war", sb, fs_gain=0.72, reverb_room=0.78, reverb_level=0.66, dsp_fn=dsp_night, choir_fn=build_soft_oohs, sidechain_depth=0.18, choir_mix=0.54, widen=0.28)


# 12. The Closing Bell — Urgent High-Tempo Remix + TRADING BELL + FULL CHOIR & CHANT (142 BPM, 84 bars = 142.0s)
def build_closing_bell() -> tuple[np.ndarray, float]:
    bpm, bars = 142, 84
    sb = ScoreBuilder(bpm, bars, seed=1212)
    sb.setup_channel(0, 38, vol=108, pan=64, reverb=12, chorus=12)    # Driving Synth Bass
    sb.setup_channel(1, 81, vol=90, pan=44, reverb=46, chorus=28)     # Urgent 16th Arp Lead
    sb.setup_channel(2, 48, vol=90, pan=76, reverb=58, chorus=20)     # Urgent Strings
    sb.setup_channel(3, 61, vol=98, pan=84, reverb=48, chorus=12)     # Dramatic Brass
    sb.setup_channel(4, 52, vol=98, pan=64, reverb=78, chorus=26)     # GM Choir Aahs full swell
    sb.setup_channel(5, 47, vol=102, pan=48, reverb=56, chorus=0)     # Timpani urgency
    sb.setup_channel(6, 56, vol=96, pan=64, reverb=52, chorus=12)     # Final-Bell Leitmotif Trumpet
    sb.setup_channel(9, 24, vol=102, pan=64, reverb=28, chorus=0)     # Driving Electronic/Break Kit

    # Multi-modulation finale: Intro (4) -> Dm Phase 1 (20) -> Short Squeeze Bridge (16) -> Ebm Phase 3 (20) -> Em Ultimate Climax (20) -> Turnaround (4)
    prog_intro = ["Dm", "Dm", "Bb", "A"]  # 4
    prog_dm = [
        "Dm", "Bb", "Gm", "A", "Dm", "C", "Bb", "A",
        "Dm", "F", "Gm", "A", "Bb", "C", "Dm", "A",
        "Bb", "C", "Dm", "A",
    ]  # 20
    prog_squeeze = [
        "Gm", "A", "Bb", "C", "Dm", "C", "Bb", "A",
        "Gm", "Dm", "Bb", "A", "Bb", "C", "A", "A",
    ]  # 16
    prog_ebm = [
        "Ebm", "B", "Abm", "Bb", "Ebm", "Db", "B", "Bb",
        "Ebm", "Gb", "Abm", "Bb", "B", "Db", "Ebm", "Bb",
        "B", "Db", "Ebm", "Bb",
    ]  # 20
    prog_em = [
        "Em", "C", "Am", "B", "Em", "D", "C", "B",
        "Em", "G", "Am", "B", "C", "D", "Em", "B",
        "C", "D", "Em", "B",
    ]  # 20
    prog_turn = ["Em", "Eb", "Dm", "A"]  # 4
    full = prog_intro + prog_dm + prog_squeeze + prog_ebm + prog_em + prog_turn  # 84 bars

    for bar, sym in enumerate(full):
        b0 = bar * 4.0
        root, ch_notes = parse_chord_sym(sym, octave=3)
        r_b = note(root, 2)
        is_intro = bar < 4
        is_squeeze = 24 <= bar < 40
        is_ebm = 40 <= bar < 60
        is_em = 60 <= bar < 80
        is_climax = bar >= 40

        # Frantic octave 16th-note driving bass
        if not is_squeeze:
            for s in range(16):
                p = r_b + (12 if s % 4 in (2, 3) else 0)
                sb.add_note(0, p, b0 + s * 0.25, 0.18, vel=106 if s % 2 else 82, humanize_ms=0.0)
        else:
            for e in range(8):
                sb.add_note(0, r_b, b0 + e * 0.5, 0.32, vel=94, humanize_ms=0.0)

        # Relentless 16th-note synth arpeggio
        arp = ch_notes + [ch_notes[0] + 12, ch_notes[2] + 12]
        for s in range(16):
            sb.add_note(1, arp[s % len(arp)] + 12, b0 + s * 0.25, 0.17, vel=88 if s % 4 == 0 else 68, humanize_ms=0.0)

        # Dramatic brass punches
        if not is_intro:
            sb.add_chord(3, [n + 12 for n in ch_notes[:3]], b0 + 0.0, 0.30, vel=104 if is_em else (98 if is_ebm else 88))
            sb.add_chord(3, [n + 12 for n in ch_notes[:3]], b0 + 1.5, 0.25, vel=94)
            sb.add_chord(3, [n + 12 for n in ch_notes[:3]], b0 + 3.0, 0.40, vel=104)

        # Urgent strings + full GM Choir swells
        sb.add_chord(2, [n + 12 for n in ch_notes] + [ch_notes[0] + 24], b0, 3.85, vel=92 if is_climax else 78)
        sb.add_chord(4, ch_notes + [ch_notes[0] + 12], b0, 3.85, vel=100 if is_em else (94 if is_ebm else 82))
        sb.expr_ramp(4, b0, b0 + 3.8, 86, 125, steps=6)

        # Timpani heartbeat
        sb.add_note(5, r_b, b0 + 0.0, 0.4, vel=108)
        sb.add_note(5, r_b, b0 + 2.0, 0.4, vel=104)
        if bar % 2 == 1 or is_squeeze:
            sb.add_note(5, r_b + 7, b0 + 3.5, 0.3, vel=106)

        # Urgent drums
        if not is_intro:
            sb.add_drum(38, b0 + 1.0, 108)
            sb.add_drum(38, b0 + 3.0, 112)
            for s in range(8):
                sb.add_drum(46 if s % 2 == 1 else 42, b0 + s * 0.5, 90 if is_climax else 78)
        if bar in (0, 4, 24, 40, 60, 80):
            sb.add_drum(49, b0, 104)

    # Signature Nasdaqia Leitmotif soaring in Ebm & Em Climax Phases!
    add_nasdaqia_leitmotif(sb, 6, "Eb", 5, 40, vel=106, minor=True, answer=True)
    add_nasdaqia_leitmotif(sb, 6, "E", 5, 60, vel=112, minor=True, answer=True)
    add_nasdaqia_leitmotif(sb, 6, "E", 5, 68, vel=114, minor=True, answer=True)

    def dsp_closing(n: int, dur_s: float) -> np.ndarray:
        buf = np.zeros((n, 2), dtype=np.float32)
        spb = 60.0 / bpm
        kick = synth_kick(0.24, 168.0, 48.0, click=0.52, drive=1.70)
        bell_d = synth_nyse_bell(0.45, 1396.9)
        bell_eb = synth_nyse_bell(0.45, 1480.0)
        bell_e = synth_nyse_bell(0.45, 1568.0)
        for bar in range(bars):
            if bar >= 4:
                for q in range(4):
                    if 24 <= bar < 36 and q in (1, 3):
                        continue
                    _add_stereo(buf, (bar * 4 + q) * spb, kick, gain=0.66)
            b_snd = bell_e if bar >= 60 else (bell_eb if bar >= 40 else bell_d)
            if bar < 4 or bar % 2 == 0 or bar >= 40:
                _add_stereo(buf, (bar * 4 + 0.0) * spb, b_snd, gain=0.19, pan=0.45)
                _add_stereo(buf, (bar * 4 + 1.5) * spb, b_snd, gain=0.15, pan=-0.42)
                if bar in (0, 3, 39, 40, 59, 60, 79, 83):
                    for k in range(3):
                        _add_stereo(buf, (bar * 4 + 2.5 + k * 0.35) * spb, b_snd, gain=0.23, pan=0.2 * (k - 1))
        return buf

    # DRAMATIC FULL-CHOIR SWELLS & URGENT CHANTING!
    def build_closing_choir(dur_s: float) -> np.ndarray:
        ens = cs.ChoirEnsemble(sr=SR, seed=12120)
        events: list[cs.ChoirEvent] = []
        spb = 60.0 / bpm
        phrases = [
            (["CLO", "SING", "BEL", "LUM"], [1.0, 1.0, 1.0, 1.0]),
            (["NAS", "DA", "QI", "A"], [1.0, 0.75, 0.75, 1.5]),
            (["TA", "KE", "O", "VER"], [1.0, 1.0, 1.0, 1.0]),
            (["VIX", "DE", "US", "MAG", "NA"], [0.75, 0.75, 0.5, 1.0, 1.0]),
            (["HY", "PER", "SCA", "LE"], [1.0, 1.0, 1.0, 1.0]),
            (["BEL", "LUM", "AU", "RUM"], [1.0, 1.0, 1.0, 1.0]),
        ]
        for bar, sym in enumerate(full):
            t0 = bar * 4.0 * spb
            root, ch_n = parse_chord_sym(sym, octave=3)
            satb = [ch_n[0], ch_n[1], ch_n[2] + 12, ch_n[0] + 24]
            is_peak = bar >= 40
            events.append(cs.make_pad_chord(t0, 4.0 * spb * 0.96, satb, vowel="ah" if is_peak else "oh", gain=0.86 if bar >= 60 else (0.78 if is_peak else 0.65), voices_per_note=4, attack_s=0.14, release_s=0.22))
            if bar >= 4:
                sylls, beats = phrases[bar % len(phrases)]
                events.extend(cs.make_chant_bar(t0, bpm, sylls, beats, [note(root, 2), note(root, 2) + 7, ch_n[0] + 12], gain=0.98 if is_peak else 0.82, voices_per_note=5))
        return ens.render_events(events, dur_s, reverb_wet=0.40, rt60=2.4, wrap_loop=True, hp_hz=110.0)

    return _finalize_midi_track("mus_closing_bell", sb, fs_gain=0.68, reverb_room=0.64, dsp_fn=dsp_closing, choir_fn=build_closing_choir, sidechain_depth=0.22, fs_mix=0.90, choir_mix=0.80, widen=0.24)


# 13. Victory Fanfare — Celebratory 7.0s Orchestral Brass + Chimes + Triumphant Choir (one-shot!)
def build_victory_fanfare() -> tuple[np.ndarray, float]:
    bpm = 124
    dur_s = 7.0
    sb = ScoreBuilder(bpm, 3.62, seed=1313)
    sb.setup_channel(0, 61, vol=110, pan=64, reverb=68, chorus=14)    # Heroic Brass Section
    sb.setup_channel(1, 56, vol=104, pan=50, reverb=66, chorus=10)    # Solo Trumpet Fanfare
    sb.setup_channel(2, 48, vol=92, pan=76, reverb=74, chorus=22)     # Sweeping Strings
    sb.setup_channel(3, 52, vol=96, pan=64, reverb=84, chorus=24)     # Triumphant GM Choir
    sb.setup_channel(4, 14, vol=96, pan=84, reverb=82, chorus=16)     # Tubular Bells / Chimes
    sb.setup_channel(5, 47, vol=106, pan=48, reverb=64, chorus=0)     # Timpani
    sb.setup_channel(9, 48, vol=96, pan=64, reverb=66, chorus=0)      # Orchestral Cymbals

    # Classic victorious JRPG triplet brass call -> Bb -> C -> glorious Dmaj9 resolve!
    calls = [(0.0, 0.25), (0.33, 0.25), (0.66, 0.25), (1.0, 0.90), (2.0, 0.45), (2.5, 0.45), (3.0, 6.2)]
    pitches_trp = [note("D", 5), note("D", 5), note("D", 5), note("D", 5), note("Bb", 4), note("C", 5), note("D", 5)]
    for (b, d), p in zip(calls, pitches_trp):
        sb.add_note(1, p, b, d, vel=112, humanize_ms=2.0)

    # Full Brass chord harmonies
    sb.add_chord(0, chord("D", "maj", 4), 0.0, 0.85, vel=98)
    sb.add_chord(0, chord("D", "maj", 4), 1.0, 0.88, vel=106)
    sb.add_chord(0, chord("Bb", "maj", 3), 2.0, 0.45, vel=100)
    sb.add_chord(0, chord("C", "maj", 4), 2.5, 0.45, vel=104)
    sb.add_chord(0, chord("D", "maj9", 4), 3.0, 6.2, vel=110)
    sb.expr_ramp(0, 3.0, 8.8, 120, 72, steps=10)

    # Sweeping triumphant strings + ascending sparkle
    sb.add_chord(2, chord("D", "maj9", 4) + [note("F#", 5)], 3.0, 6.2, vel=98)
    for i, nm in enumerate(["D", "F#", "A", "D", "F#", "A"]):
        sb.add_note(4, note(nm, 4 + (1 if i >= 3 else 0)), 3.0 + i * 0.22, 3.2, vel=96)

    # GM Choir soaring chord
    sb.add_chord(3, chord("D", "maj", 4) + [note("F#", 5)], 3.0, 6.2, vel=104)
    sb.expr_ramp(3, 3.0, 8.8, 118, 52, steps=10)

    # Timpani roll + cymbal crash
    for s in range(8):
        sb.add_note(5, note("A", 2), 1.0 + s * 0.22, 0.18, vel=72 + s * 6)
    sb.add_note(5, note("D", 2), 3.0, 1.5, vel=118)
    sb.add_drum(57, 3.0, 108)

    def dsp_chimes(n: int, d_s: float) -> np.ndarray:
        buf = np.zeros((n, 2), dtype=np.float32)
        spb = 60.0 / bpm
        for idx, hz in enumerate([1174.7, 1480.0, 1760.0]):
            _add_stereo(buf, (3.0 * spb) + idx * 0.18, synth_nyse_bell(1.4, hz), gain=0.18, pan=-0.35 + idx * 0.35, wrap=False)
        return buf

    def build_victory_choir(d_s: float) -> np.ndarray:
        ens = cs.ChoirEnsemble(sr=SR, seed=13130)
        spb = 60.0 / bpm
        events = cs.make_chant_bar(3.0 * spb, bpm, ["GLOR", "IA", "PAX"], [1.2, 1.2, 4.0], chord("D", "maj", 4) + [note("D", 3)], gain=1.05, voices_per_note=5)
        events.append(cs.make_pad_chord(3.0 * spb, 4.8, [note("D", 3), note("A", 3), note("F#", 4), note("E", 5)], vowel="ah", gain=0.82, voices_per_note=4, attack_s=0.18, release_s=1.4))
        return ens.render_events(events, d_s, reverb_wet=0.46, rt60=2.8, wrap_loop=False)

    return _finalize_midi_track("mus_victory_fanfare", sb, fs_gain=0.76, reverb_room=0.72, dsp_fn=dsp_chimes, choir_fn=build_victory_choir, is_loop=False, target_sec_override=dur_s, choir_mix=0.76, widen=0.26)


# 14. Defeat Sting — Dramatic 4.5s Descending Market-Crash Synth + Somber Choir (one-shot!)
def build_defeat_sting() -> tuple[np.ndarray, float]:
    bpm = 92
    dur_s = 4.5
    sb = ScoreBuilder(bpm, 1.75, seed=1414)
    sb.setup_channel(0, 57, vol=102, pan=58, reverb=72, chorus=12)    # Low somber Trombone
    sb.setup_channel(1, 58, vol=98, pan=44, reverb=62, chorus=8)      # Deep Tuba
    sb.setup_channel(2, 52, vol=92, pan=64, reverb=84, chorus=22)     # Dark GM Choir
    sb.setup_channel(3, 47, vol=102, pan=52, reverb=68, chorus=0)     # Low Timpani
    sb.setup_channel(4, 14, vol=82, pan=80, reverb=86, chorus=14)     # Ominous toll bell

    # Descending crash progression: Dm -> Ab/D tritone -> Gm -> D minor low fade
    sb.add_chord(0, [note("D", 3), note("F", 3), note("A", 3)], 0.0, 0.9, vel=102)
    sb.add_chord(0, [note("C#", 3), note("E", 3), note("G", 3)], 1.0, 0.9, vel=98)
    sb.add_chord(0, [note("Bb", 2), note("D", 3), note("F", 3)], 2.0, 1.1, vel=94)
    sb.add_chord(0, [note("A", 2), note("D", 3)], 3.1, 3.2, vel=88)
    sb.add_note(1, note("D", 2), 0.0, 1.9, vel=104)
    sb.add_note(1, note("G", 1), 2.0, 1.1, vel=100)
    sb.add_note(1, note("D", 1), 3.1, 3.2, vel=96)
    sb.add_chord(2, [note("D", 3), note("F", 3), note("A", 3)], 0.0, 5.8, vel=88)
    sb.expr_ramp(2, 0.0, 5.8, 108, 22, steps=10)
    sb.add_note(3, note("D", 2), 0.0, 1.0, vel=112)
    sb.add_note(3, note("A", 1), 2.0, 1.2, vel=98)
    sb.add_note(4, note("D", 3), 0.0, 3.8, vel=90)

    def dsp_crash(n: int, d_s: float) -> np.ndarray:
        buf = np.zeros((n, 2), dtype=np.float32)
        sweep = synth_crash_sweep(d_s - 0.1)
        _add_stereo(buf, 0.0, sweep, gain=0.46, pan=0.0, wrap=False)
        # Subtle dying ticker clicks
        tk = synth_ticker_click(pitch_hz=1850.0)
        for i in range(6):
            _add_stereo(buf, 0.15 + i * (0.14 + i * 0.045), tk, gain=0.14 * (1.0 - i * 0.12), pan=0.4 if i % 2 else -0.4, wrap=False)
        return buf

    def build_somber_choir(d_s: float) -> np.ndarray:
        ens = cs.ChoirEnsemble(sr=SR, seed=14140)
        events = cs.make_chant_bar(0.05, bpm, ["NOCT", "ES", "UM"], [1.2, 1.2, 3.2], [note("D", 2), note("A", 2), note("F", 3)], gain=0.92, voices_per_note=5, register_override="baritone")
        return ens.render_events(events, d_s, reverb_wet=0.52, rt60=2.6, wrap_loop=False, hp_hz=85.0, lp_hz=4200.0)

    return _finalize_midi_track("mus_defeat_sting", sb, fs_gain=0.74, reverb_room=0.78, dsp_fn=dsp_crash, choir_fn=build_somber_choir, is_loop=False, target_sec_override=dur_s, choir_mix=0.80, widen=0.20)


# 15. Winter Bell Plaza (Holiday Edition) — Festive Synth-Jazz, Orchestral Chimes & Choir (118 BPM, 70 bars = 142.37s)
def build_holiday_exchange() -> tuple[np.ndarray, float]:
    bpm, bars = 118, 70
    sb = ScoreBuilder(bpm, bars, swing=0.10, seed=1225)
    sb.setup_channel(0, 32, vol=106, pan=64, reverb=22, chorus=8)    # Acoustic Upright Bass
    sb.setup_channel(1, 4, vol=92, pan=44, reverb=46, chorus=20)     # Warm Holiday Rhodes
    sb.setup_channel(2, 8, vol=94, pan=82, reverb=62, chorus=24)     # Celesta / Winter Music-Box Sparkle
    sb.setup_channel(3, 14, vol=88, pan=74, reverb=70, chorus=12)    # Tubular Bells / Cathedral Chimes
    sb.setup_channel(4, 48, vol=84, pan=56, reverb=60, chorus=24)    # Lush Festive Strings
    sb.setup_channel(5, 61, vol=90, pan=88, reverb=44, chorus=12)    # Warm Big-Band Brass Section
    sb.setup_channel(6, 9, vol=86, pan=36, reverb=54, chorus=16)     # Glockenspiel Lead Counter-Hook
    sb.setup_channel(9, 0, vol=90, pan=64, reverb=34, chorus=0)      # Brush/Swing Holiday Kit + Sleigh Bells

    prog_intro = ["Fmaj9", "Dm9", "Gm9", "C9", "Fmaj9", "Dm9", "Bbmaj7", "C9"]  # 8
    prog_16 = [
        "Fmaj9", "D7#9", "Gm9", "C9", "Am7", "Dm9", "Gm9", "C9",
        "Bbmaj9", "Bdim7", "Am7", "Dm9", "Gm9", "C9", "Fmaj9", "C9",
    ]  # 16
    prog_brk = [
        "Dm9", "G9", "Cmaj9", "A7#9", "Dm9", "Gm9", "Bbmaj9", "C9",
        "Am7", "Dm9", "Gm9", "C9",
    ]  # 12
    prog_out = ["Bbmaj9", "C9"]  # 2
    full = prog_intro + prog_16 + prog_16 + prog_brk + prog_16 + prog_out  # 70 bars

    motif_a = [
        [(0.0, "C", 5, 0.5), (0.5, "F", 5, 0.5), (1.0, "A", 5, 0.75), (2.0, "G", 5, 0.5), (2.5, "F", 5, 0.5), (3.0, "E", 5, 0.75)],
        [(0.0, "D", 5, 0.5), (0.5, "F", 5, 0.5), (1.0, "A", 5, 1.0), (2.25, "G", 5, 0.5), (3.0, "F", 5, 0.75)],
        [(0.0, "G", 5, 0.5), (0.5, "A", 5, 0.5), (1.0, "Bb", 5, 0.75), (2.0, "A", 5, 0.5), (2.5, "G", 5, 0.5), (3.0, "F", 5, 0.75)],
        [(0.0, "E", 5, 0.75), (1.0, "G", 5, 0.75), (2.0, "C", 6, 1.25), (3.5, "A", 5, 0.4)],
    ]
    glock_solo = [
        [(0.0, "A", 5, 0.5), (0.5, "G", 5, 0.25), (1.0, "F", 5, 0.75), (2.0, "E", 5, 0.5), (2.5, "F", 5, 0.5), (3.0, "A", 5, 0.75)],
        [(0.0, "G", 5, 0.5), (0.75, "E", 5, 0.5), (1.5, "D", 5, 0.75), (2.5, "C", 5, 0.5), (3.0, "E", 5, 0.75)],
        [(0.0, "F", 5, 0.5), (0.5, "A", 5, 0.5), (1.0, "C", 6, 0.75), (2.0, "Bb", 5, 0.5), (2.5, "A", 5, 0.5), (3.0, "G", 5, 0.75)],
        [(0.0, "A", 5, 0.75), (1.0, "G", 5, 0.75), (2.0, "F", 5, 1.5)],
    ]

    for bar, sym in enumerate(full):
        b0 = bar * 4.0
        root, ch_notes = parse_chord_sym(sym, octave=4)
        r_b = note(root, 2)
        is_intro = bar < 8
        is_b = 24 <= bar < 40
        is_brk = 40 <= bar < 52
        is_climax = 52 <= bar < 68

        # Walking holiday jazz bass
        walk = [r_b, r_b + 4, r_b + 7, r_b + 5]
        for q, p in enumerate(walk):
            if is_intro and bar < 4 and q in (1, 3):
                continue
            sb.add_note(0, p, b0 + q, 0.86, vel=98 if q in (0, 2) else 86)

        # Warm Rhodes festive comping
        sb.add_chord(1, ch_notes, b0 + 0.0, 1.4, vel=76)
        sb.add_chord(1, ch_notes, b0 + 1.5, 0.9, vel=70)
        sb.add_chord(1, ch_notes, b0 + 2.75, 1.0, vel=74)

        # Celesta sparkling arpeggio & melody
        if is_intro or is_brk:
            for idx, n in enumerate(ch_notes):
                sb.add_note(2, n + 12, b0 + idx * 0.5, 0.65, vel=80)
        else:
            for off, nm, oc, d in motif_a[bar % 4]:
                sb.add_note(2, note(nm, oc), b0 + off, d, vel=88 if is_climax else 82)

        # Tubular bells on section downbeats & holiday cadences
        if bar % 4 == 0 or is_climax and bar % 2 == 0:
            sb.add_note(3, note(root, 4), b0 + 0.0, 1.8, vel=86 if is_climax else 76)
            if is_climax or bar in (0, 8, 24, 52):
                sb.add_note(3, note(root, 5), b0 + 2.0, 1.4, vel=80)

        # Lush festive strings (B, Climax, Outro)
        if is_b or is_climax or bar >= 68:
            sb.add_chord(4, [n + 12 for n in ch_notes[:3]], b0, 3.8, vel=76 if is_b else 84)
            sb.expr_ramp(4, b0, b0 + 3.8, 86, 118, steps=6)

        # Big-band holiday brass swells
        if (is_b or is_climax) and (bar % 2 == 0 or is_climax):
            sb.add_chord(5, ch_notes[:3], b0 + 0.0, 0.35, vel=92 if is_climax else 84)
            sb.add_chord(5, ch_notes[:3], b0 + 2.5, 0.45, vel=94 if is_climax else 86)

        # Glockenspiel winter solo in breakdown & climax shimmer
        if is_brk or is_climax:
            for off, nm, oc, d in glock_solo[(bar - 40) % 4]:
                sb.add_note(6, note(nm, oc), b0 + off, d, vel=90 if is_brk else 78)

        # Festive swung drums + crisp sleigh-bell 8ths (GM 83 Jingle Bell + 54 Tambourine)
        if not (is_intro and bar < 4):
            sb.add_drum(36, b0 + 0.0, 96)
            sb.add_drum(36, b0 + 2.0, 90)
            sb.add_drum(38, b0 + 1.0, 78)
            sb.add_drum(38, b0 + 3.0, 82)
            for e in range(8):
                sb.add_drum(51 if (is_b or is_climax) else 42, b0 + e * 0.5, 74 if e % 2 == 0 else 58)
                # Sleigh bells shimmer every eighth on non-breakdown bars
                if not is_brk or e % 2 == 0:
                    sb.add_drum(83, b0 + e * 0.5, 76 if e % 2 == 0 else 58)
                    if e % 2 == 1:
                        sb.add_drum(54, b0 + e * 0.5, 50)
            if bar in (7, 23, 39, 51, 67, 69):
                sb.add_drum(49, b0 + 3.5, 86)
            if bar in (8, 24, 40, 52, 68):
                sb.add_drum(49, b0, 90)

    def dsp_holiday(n: int, dur_s: float) -> np.ndarray:
        buf = np.zeros((n, 2), dtype=np.float32)
        spb = 60.0 / bpm
        bell_hi = synth_nyse_bell(0.75, 1396.9)  # F6 holiday bell
        bell_c = synth_nyse_bell(0.65, 1046.5)   # C6 bell
        for bar in (0, 8, 24, 40, 52, 60, 68):
            _add_stereo(buf, bar * 4 * spb, bell_hi, gain=0.14, pan=0.4)
            _add_stereo(buf, (bar * 4 + 1.0) * spb, bell_c, gain=0.11, pan=-0.4)
        return buf

    def build_holiday_choir(d_s: float) -> np.ndarray:
        ens = cs.ChoirEnsemble(sr=SR, seed=12250)
        spb = 60.0 / bpm
        events: list[cs.ChoirEvent] = []
        # Warm holiday SATB "ah / oh" pads on Chorus B (bars 24-39) and Grand Climax (bars 52-67)
        for bar in list(range(24, 40, 2)) + list(range(52, 68, 2)):
            sym = full[bar]
            _, ch_notes = parse_chord_sym(sym, octave=4)
            t0 = bar * 4.0 * spb
            dur_bar = 7.6 * spb
            is_cli = bar >= 52
            voicing = [ch_notes[0] - 12, ch_notes[0], ch_notes[1], ch_notes[2] + 12]
            events.append(
                cs.make_pad_chord(
                    t0,
                    dur_bar,
                    voicing,
                    vowel="ah" if is_cli else "oh",
                    gain=0.72 if is_cli else 0.56,
                    voices_per_note=4,
                    attack_s=0.35,
                    release_s=0.65,
                )
            )
        return ens.render_events(events, d_s, reverb_wet=0.46, rt60=2.4, wrap_loop=True)

    return _finalize_midi_track(
        "mus_map_holiday_exchange",
        sb,
        fs_gain=0.72,
        reverb_room=0.56,
        reverb_level=0.42,
        dsp_fn=dsp_holiday,
        choir_fn=build_holiday_choir,
        is_loop=True,
        choir_mix=0.58,
        widen=0.24,
    )


# 16. Midnight Countdown Plaza (New Year's 2027) — Glamorous Midnight Disco, Chimes & Choir (124 BPM, 74 bars = 143.23s)
def build_new_years_2027() -> tuple[np.ndarray, float]:
    bpm, bars = 124, 74
    sb = ScoreBuilder(bpm, bars, swing=0.04, seed=2027)
    sb.setup_channel(0, 36, vol=108, pan=64, reverb=18, chorus=8)    # Slap Funk Bass
    sb.setup_channel(1, 5, vol=92, pan=42, reverb=42, chorus=22)     # Sparkling DX7 Champagne Rhodes
    sb.setup_channel(2, 48, vol=88, pan=56, reverb=54, chorus=24)    # Sweeping Disco Strings
    sb.setup_channel(3, 14, vol=92, pan=76, reverb=68, chorus=12)    # Midnight Countdown Tubular Bells
    sb.setup_channel(4, 61, vol=96, pan=86, reverb=42, chorus=14)    # Celebratory Big-Band Brass Section
    sb.setup_channel(5, 8, vol=86, pan=36, reverb=58, chorus=20)     # Celesta Champagne Sparkle Arps
    sb.setup_channel(6, 56, vol=92, pan=70, reverb=46, chorus=10)    # Solo Fanfare Trumpet
    sb.setup_channel(9, 0, vol=94, pan=64, reverb=32, chorus=0)      # Four-on-the-floor Midnight Disco Kit

    prog_intro = ["Cmaj9", "Am9", "Dm9", "G9", "Cmaj9", "Am9", "Fmaj9", "G9"]  # 8
    prog_16 = [
        "Cmaj9", "Em7", "Fmaj9", "G9", "Am9", "Dm9", "Fmaj9", "G9",
        "Cmaj9", "A7#9", "Dm9", "G9", "Em7", "Am9", "Dm9", "G9",
    ]  # 16
    prog_brk = [
        "Am9", "Dm9", "G9", "Cmaj9", "Fmaj9", "Dm9", "Em7", "A7#9",
        "Dm9", "Fmaj9", "G9", "G9",
    ]  # 12
    prog_out = ["Fmaj9", "G9", "Am9", "G9", "Fmaj9", "G9"]  # 6
    full = prog_intro + prog_16 + prog_16 + prog_brk + prog_16 + prog_out  # 74 bars

    disco_hook = [
        [(0.0, "G", 5, 0.5), (0.5, "C", 6, 0.5), (1.0, "B", 5, 0.75), (2.0, "A", 5, 0.5), (2.5, "G", 5, 0.5), (3.0, "E", 5, 0.75)],
        [(0.0, "F", 5, 0.5), (0.5, "A", 5, 0.5), (1.0, "C", 6, 1.0), (2.25, "B", 5, 0.5), (3.0, "A", 5, 0.75)],
        [(0.0, "G", 5, 0.5), (0.5, "A", 5, 0.5), (1.0, "B", 5, 0.75), (2.0, "D", 6, 0.5), (2.5, "C", 6, 0.5), (3.0, "B", 5, 0.75)],
        [(0.0, "C", 6, 0.75), (1.0, "G", 5, 0.75), (2.0, "E", 5, 1.25), (3.5, "G", 5, 0.4)],
    ]
    trumpet_solo = [
        [(0.0, "E", 5, 0.5), (0.5, "G", 5, 0.5), (1.0, "C", 6, 0.75), (2.0, "B", 5, 0.5), (2.5, "A", 5, 0.5), (3.0, "G", 5, 0.75)],
        [(0.0, "A", 5, 0.75), (1.0, "F", 5, 0.5), (1.5, "G", 5, 0.5), (2.0, "A", 5, 0.75), (3.0, "C", 6, 0.75)],
        [(0.0, "B", 5, 0.5), (0.5, "D", 6, 0.5), (1.0, "C", 6, 1.0), (2.25, "A", 5, 0.5), (3.0, "G", 5, 0.75)],
        [(0.0, "G", 5, 0.5), (0.75, "A", 5, 0.5), (1.5, "B", 5, 0.75), (2.5, "C", 6, 1.25)],
    ]

    for bar, sym in enumerate(full):
        b0 = bar * 4.0
        root, ch_notes = parse_chord_sym(sym, octave=4)
        r_b = note(root, 2)
        is_intro = bar < 8
        is_b = 24 <= bar < 40
        is_brk = 40 <= bar < 52
        is_climax = 52 <= bar < 68

        # Octave disco slap bass
        if not (is_intro and bar < 4):
            for step in range(8):
                pitch = r_b if step % 2 == 0 else r_b + 12
                vel = 104 if step % 2 == 0 else 86
                sb.add_note(0, pitch, b0 + step * 0.5, 0.42, vel=vel)
        else:
            sb.add_note(0, r_b, b0, 1.8, vel=92)
            sb.add_note(0, r_b + 7, b0 + 2.0, 1.6, vel=84)

        # Champagne Rhodes comping
        sb.add_chord(1, ch_notes, b0 + 0.0, 0.9, vel=78)
        sb.add_chord(1, ch_notes, b0 + 1.5, 0.85, vel=74)
        sb.add_chord(1, ch_notes, b0 + 2.75, 0.95, vel=76)

        # Sweeping disco strings
        if is_b or is_climax or bar >= 68:
            sb.add_chord(2, [n + 12 for n in ch_notes[:3]], b0, 3.7, vel=80 if is_b else 88)
            sb.expr_ramp(2, b0, b0 + 3.7, 88, 120, steps=6)

        # Midnight countdown tubular bells on section anchors & climax
        if bar % 4 == 0 or (is_climax and bar % 2 == 0) or bar in (6, 7, 50, 51):
            sb.add_note(3, note(root, 4), b0 + 0.0, 1.6, vel=88 if is_climax else 78)
            if is_climax or bar in (7, 51):
                sb.add_note(3, note(root, 5), b0 + 2.0, 1.4, vel=86)

        # Celebratory brass stabs & fanfare
        if (is_b or is_climax) and (bar % 2 == 0 or is_climax):
            sb.add_chord(4, ch_notes[:3], b0 + 0.0, 0.35, vel=94 if is_climax else 86)
            sb.add_chord(4, ch_notes[:3], b0 + 1.5, 0.30, vel=88)
            sb.add_chord(4, ch_notes[:3], b0 + 2.5, 0.45, vel=96 if is_climax else 88)

        # Celesta champagne sparkle arpeggio / melody
        if is_intro or is_brk:
            for idx, n in enumerate(ch_notes):
                sb.add_note(5, n + 12, b0 + idx * 0.5, 0.55, vel=82)
        else:
            for off, nm, oc, d in disco_hook[bar % 4]:
                sb.add_note(5, note(nm, oc), b0 + off, d, vel=88 if is_climax else 82)

        # Solo fanfare trumpet in breakdown & climax counter-melody
        if is_brk or is_climax:
            for off, nm, oc, d in trumpet_solo[(bar - 40) % 4]:
                sb.add_note(6, note(nm, oc), b0 + off, d, vel=94 if is_brk else 84)

        # Four-on-the-floor disco drums + tambourine shimmer
        if not (is_intro and bar < 4):
            for q in range(4):
                sb.add_drum(36, b0 + q, 102 if q in (0, 2) else 94)
            sb.add_drum(38, b0 + 1.0, 88)
            sb.add_drum(38, b0 + 3.0, 92)
            for e in range(8):
                hat = 46 if e % 2 == 1 else 42
                sb.add_drum(hat, b0 + e * 0.5, 76 if e % 2 == 1 else 62)
                if (is_b or is_climax) and e % 2 == 1:
                    sb.add_drum(54, b0 + e * 0.5, 58)
            if bar in (7, 23, 39, 51, 67, 73):
                sb.add_drum(49, b0 + 3.5, 88)
            if bar in (8, 24, 40, 52, 68):
                sb.add_drum(49, b0, 94)

    def dsp_new_years(n: int, dur_s: float) -> np.ndarray:
        buf = np.zeros((n, 2), dtype=np.float32)
        spb = 60.0 / bpm
        bell_hi = synth_nyse_bell(0.75, 1567.98)  # G6 champagne bell
        bell_c = synth_nyse_bell(0.70, 1046.50)   # C6 midnight chime
        # Countdown chime cadence at intro, pre-climax, and climax drops
        for bar in (0, 7, 8, 24, 40, 51, 52, 60, 68):
            _add_stereo(buf, bar * 4 * spb, bell_hi, gain=0.14, pan=0.35)
            _add_stereo(buf, (bar * 4 + 1.0) * spb, bell_c, gain=0.12, pan=-0.35)
        return buf

    def build_new_years_choir(d_s: float) -> np.ndarray:
        ens = cs.ChoirEnsemble(sr=SR, seed=20270)
        spb = 60.0 / bpm
        events: list[cs.ChoirEvent] = []
        # Soaring celebratory SATB pads on Chorus B (bars 24-39) and Grand Midnight Climax (bars 52-67)
        for bar in list(range(24, 40, 2)) + list(range(52, 68, 2)):
            sym = full[bar]
            _, ch_notes = parse_chord_sym(sym, octave=4)
            t0 = bar * 4.0 * spb
            dur_bar = 7.6 * spb
            is_cli = bar >= 52
            voicing = [ch_notes[0] - 12, ch_notes[0], ch_notes[1], ch_notes[2] + 12]
            events.append(
                cs.make_pad_chord(
                    t0,
                    dur_bar,
                    voicing,
                    vowel="ah" if is_cli else "oh",
                    gain=0.74 if is_cli else 0.56,
                    voices_per_note=4,
                    attack_s=0.32,
                    release_s=0.60,
                )
            )
        return ens.render_events(events, d_s, reverb_wet=0.44, rt60=2.3, wrap_loop=True)

    return _finalize_midi_track(
        "mus_map_new_years_2027",
        sb,
        fs_gain=0.72,
        reverb_room=0.54,
        reverb_level=0.40,
        dsp_fn=dsp_new_years,
        choir_fn=build_new_years_choir,
        is_loop=True,
        choir_mix=0.56,
        widen=0.25,
    )


# ---------------------------------------------------------------------------
# Master Catalog (All 16 Tracks)
# ---------------------------------------------------------------------------

TRACKS: list[TrackSpec] = [
    TrackSpec("mus_title_lobby", "Opening Bell Lounge", "Synth-Jazz Trading Floor Groove", 112, True, False, "Upbeat, sophisticated, welcoming",
              "Extended 2:26 trading-floor lounge: opening bell intro, Rhodes & vibraphone groove, after-hours ticker breakdown, solo trumpet, and big-band Nasdaqia leitmotif climax.", build_title_lobby),
    TrackSpec("mus_map_silicon_strip", "Silicon Strip Pulse", "Driving Techno / Electro-Pulse", 128, True, False, "Energetic, sleek, kinetic",
              "Extended 2:22 silicon techno: clock-cycle intro, rolling 16th bass, overclock synth-brass counter-hook, thermal telemetry breakdown & hyper-clock Nasdaqia motif drop.", build_silicon_strip, map_id="small_silicon_strip"),
    TrackSpec("mus_map_data_center_bridges", "Liquid-Cooled Acid", "Hypnotic Acid / Server-Room Techno", 132, True, False, "Hypnotic, cybernetic, relentless",
              "Extended 2:25 server-room acid: rack spin-up intro, evolving dual-pattern TB-303 basslines, packet-burst bell countermelody, cryo-coolant filter climb & overload climax.", build_data_center_bridges, map_id="small_data_center_bridges"),
    TrackSpec("mus_map_garage_startup", "Bootstrapped Garage", "Punchy Lo-Fi Indie Synth-Rock", 122, True, False, "Scrappy, upbeat, anthemic",
              "Extended 2:22 garage anthem: stick count-in intro, double-tracked guitars, seed-round organ chorus, pizza-night guitar/synth trade-off solo & Series-A climax.", build_garage_startup, map_id="small_garage_startup"),
    TrackSpec("mus_map_ipo_trading_floor", "Bell Ringer Boogie", "Glitzy Nu-Disco / Wall Street Funk", 120, True, False, "Glamorous, funky, confident",
              "Extended 2:24 Wall Street nu-disco: NYSE opening bell intro, slap bass & funk guitar, sweeping disco strings, trading-pit clavinet solo & double-bell IPO climax.", build_ipo_trading_floor, map_id="medium_ipo_trading_floor"),
    TrackSpec("mus_map_antitrust_canyon", "Subpoena Requiem", "Orchestral & Cathedral Choir", 114, True, True, "Monumental, tense, dramatic",
              "Extended 2:23 orchestral requiem: tubular bell & baritone chant intro, driving cello ostinato, Senate Hearing lift, a cappella cathedral verdict & roaring SATB Nasdaqia climax.", build_antitrust_canyon, map_id="medium_antitrust_canyon"),
    TrackSpec("mus_map_cloud_campus", "Glass Courtyard Funk", "Breezy Future-Funk / Indie Electronic", 116, True, False, "Bright, airy, optimistic",
              "Extended 2:29 future-funk: sunlit atrium DX7 intro, bouncy slap bass, skybridge flute/synth duet, espresso-bar Rhodes solo breakdown & golden-hour climax.", build_cloud_campus, map_id="medium_cloud_campus"),
    TrackSpec("mus_map_holiday_exchange", "Winter Bell Exchange", "Festive Synth-Jazz, Orchestral Chimes & Choir", 118, True, True, "Festive, wintry, joyful",
              "Extended 2:22 seasonal holiday suite: celesta snowfall intro, upright jazz bass & sleigh-bell groove, glockenspiel breakdown, tubular bells & warm SATB holiday choir climax.", build_holiday_exchange, map_id="medium_holiday_exchange"),
    TrackSpec("mus_map_new_years_2027", "Midnight Bell Countdown", "Glamorous Midnight Disco, Chimes & Choir", 124, True, True, "Glamorous, celebratory, electric",
              "Extended 2:23 New Year's celebration suite: midnight chime countdown intro, slap funk bass & sweeping disco strings, solo fanfare trumpet, champagne celesta & soaring SATB Nasdaqia choir climax.", build_new_years_2027, map_id="medium_new_years_2027"),
    TrackSpec("mus_map_wall_street_corridor", "Bull Run Boulevard", "Orchestral Disco / Big-Band Funk", 124, True, False, "Triumphant, brassy, high-roller",
              "Extended 2:27 big-band disco: ticker parade brass intro, sweeping violins, two-chorus alto saxophone spotlight solo & full Bull-Run shout chorus with Nasdaqia trumpet fanfare.", build_wall_street_corridor, map_id="large_wall_street_corridor"),
    TrackSpec("mus_map_fab_foundry", "EUV Foundry Requiem", "Industrial Orchestral & War Choir", 130, True, True, "Fierce, volcanic, relentless",
              "Extended 2:20 industrial war suite: molten anvil & taiko intro, brutal low brass, nanometer overdrive melody, baritone furnace chant & double-anvil lithography climax.", build_fab_foundry, map_id="large_fab_foundry"),
    TrackSpec("mus_map_metaverse_plaza", "Wireframe Horizon", "Lush Outrun Synthwave", 108, True, False, "Nostalgic, expansive, neon-lit",
              "Extended 2:22 outrun synthwave: neon grid Juno pad intro, pulsing 8th bass, hologram harmony counter-lead, starlight wireframe breakdown & sunset overdrive Nasdaqia climax.", build_metaverse_plaza, map_id="large_metaverse_plaza"),
    TrackSpec("mus_battle_forecast_war", "After-Hours Fog", "Moody Neon-Pastel Night Synthwave", 108, True, True, "Nocturnal, mysterious, stealthy",
              "Extended 2:22 nocturnal synthwave: dark-pool mist intro, deep night bass, midnight vibraphone & sonar ticker clicks, ambient wordless choir stillness & pre-market tension.", build_battle_forecast_war),
    TrackSpec("mus_closing_bell", "The Closing Bell", "Urgent High-Tempo Remix + Choir", 142, True, True, "Urgent, climactic, electric",
              "Extended 2:22 closing-bell finale: rapid NYSE alarm intro, Dm margin-call rush, short-squeeze bridge, double half-step modulation (Ebm -> Em) & roaring SATB Nasdaqia climax.", build_closing_bell),
    TrackSpec("mus_victory_fanfare", "Hostile Takeover Fanfare", "Orchestral Brass & Choir Fanfare", 124, False, True, "Celebratory, triumphant, grand",
              "7-second celebratory brass triplet fanfare, timpani roll, crystalline chimes & triumphant major-9th choral shout.", build_victory_fanfare),
    TrackSpec("mus_defeat_sting", "Delisted Crash", "Market-Crash Synth & Somber Choir", 92, False, True, "Dramatic, somber, final",
              "4.5-second descending market-crash synth sweep, dying ticker clicks, low brass & solemn baritone choir fade.", build_defeat_sting),
]

TRACK_BY_ID: dict[str, TrackSpec] = {spec.id: spec for spec in TRACKS}


def _build_single_track(track_id: str) -> tuple[str, dict, str]:
    spec = TRACK_BY_ID[track_id]
    t0 = time.time()
    audio, _ = spec.builder()
    master_wav = SCRATCH_DIR / f"{spec.id}_master.wav"
    write_wav_stereo(master_wav, audio, sr=SR)

    ogg_path = MUSIC_OUT_DIR / f"{spec.id}.ogg"
    mp3_path = MUSIC_OUT_DIR / f"{spec.id}.mp3"
    actual_dur = export_mastered_formats(master_wav, ogg_path, mp3_path, is_loop=spec.loop)
    ogg_kb = ogg_path.stat().st_size / 1024.0
    mp3_kb = mp3_path.stat().st_size / 1024.0
    summary = f"  ✓ {spec.id}: {actual_dur:.2f}s | OGG {ogg_kb:.0f} KB | MP3 {mp3_kb:.0f} KB | {time.time()-t0:.1f}s"

    entry: dict = {
        "id": spec.id,
        "title": spec.title,
        "genre": spec.genre,
        "bpm": spec.bpm,
        "durationSec": actual_dur,
        "loop": spec.loop,
        "hasChoir": spec.has_choir,
        "mood": spec.mood,
        "ogg": f"assets/audio/music/{spec.id}.ogg",
        "mp3": f"assets/audio/music/{spec.id}.mp3",
        "description": spec.description,
    }
    if spec.map_id:
        entry["mapId"] = spec.map_id
    return spec.id, entry, summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Compose & master Nasdaqia Tactics Online OST.")
    parser.add_argument("--only", nargs="*", help="Only rebuild specific track IDs.")
    parser.add_argument("--workers", type=int, default=min(4, os.cpu_count() or 1), help="Parallel worker processes.")
    args = parser.parse_args()

    MUSIC_OUT_DIR.mkdir(parents=True, exist_ok=True)
    SCRATCH_DIR.mkdir(parents=True, exist_ok=True)

    # Preserve existing manifest metadata for untouched tracks when using --only
    existing_map: dict[str, dict] = {}
    if MANIFEST_PATH.exists():
        try:
            old = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
            for item in old.get("tracks", []):
                existing_map[item["id"]] = item
        except Exception:
            pass

    selected = set(args.only) if args.only else None
    to_build = [spec.id for spec in TRACKS if not selected or spec.id in selected]
    t_all = time.time()
    built_entries: dict[str, dict] = {}

    workers = max(1, min(args.workers, len(to_build) or 1))
    print(f"▶ Building {len(to_build)} track(s) with {workers} worker(s)...", flush=True)
    if workers == 1:
        for tid in to_build:
            _, entry, summary = _build_single_track(tid)
            built_entries[tid] = entry
            print(summary, flush=True)
    else:
        with ProcessPoolExecutor(max_workers=workers) as ex:
            for tid, entry, summary in ex.map(_build_single_track, to_build):
                built_entries[tid] = entry
                print(summary, flush=True)

    manifest_tracks: list[dict] = []
    for spec in TRACKS:
        if spec.id in built_entries:
            manifest_tracks.append(built_entries[spec.id])
        elif spec.id in existing_map:
            manifest_tracks.append(existing_map[spec.id])

    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(
        json.dumps({"schema_version": "1.0.0", "tracks": manifest_tracks}, indent=2) + "\n",
        encoding="utf-8",
    )
    total_bytes = sum(p.stat().st_size for p in MUSIC_OUT_DIR.glob("*") if p.is_file())
    print(f"\nDONE! {len(manifest_tracks)} tracks in manifest | total music dir: {total_bytes / (1024*1024):.2f} MB | elapsed: {time.time()-t_all:.1f}s", flush=True)


if __name__ == "__main__":
    main()
