# Nasdaqia Tactics Online — AAA UI & Visual Design System

> **Document Version:** `v1.0.0` (Production Design & Engineering Handoff)  
> **Project:** Nasdaqia Tactics Online — Division 6 / Silent Nights Project  
> **Scope:** Unified Responsive Browser Client (`.is-desktop` / `.is-mobile`)  
> **Authoritative Alignments:** `ui_browser_spec.md` (UX v2), `maps_terrain_spec.md` (v1.1), `lore_bible.md` (§1–2, §5), `game_config.json`, `goddesses.json`, `market_state.schema.json`, `multiplayer_and_audio_plan.md`

---

## 0. Aesthetic North Star — *"Anime-Tactics meets Bloomberg Terminal"*

Nasdaqia Tactics Online sits at the intersection of four gold-standard reference pillars. Every screen, component, and frame of animation must intentionally balance kinetic JRPG personality against institutional financial precision:

| Reference Pillar | What We Borrow | Concrete Rule in This System |
| :--- | :--- | :--- |
| **Persona 5** | Kinetic display typography, crisp angled cuts, bold figure-ground contrast, snappy transitions | `-6deg` / `-8deg` slanted **Ultimate Cut-In** & **Bell Banners**, chamfered primary CTAs (`clip-path`), sharp `120–240ms` snap easing — **never** angled inside dense data tables or grid HUD rails. |
| **Fire Emblem Heroes / Engage** | Clean Kawaii/chibi unit cards, crisp Battle Clash vignettes, Hyperscale transformation spectacle | Readable 2D cutouts flush on solid rimless tabletop discs, skippable `1.1s` **Battle Clash** vignette, `1.5s` **Hyperscale Transformation** sequence, crisp portrait crop frames. |
| **Into the Breach** | Zero-ambiguity tactical telegraphing before commit | **Zero-Click Combat Forecast** showing exact HP bar delta, multi-model KO breaks (`3→2`), Hit% breakdown math, Crit% (`1.5×`), `LETHAL`, `NO COUNTER`, Flank-Crossing `-3 MOV` toll, and Undo-Lock warnings *before* click. |
| **Bloomberg Terminal / Linear** | Dark-slate glass surfaces, live ticker discipline, `tabular-nums`, dense scannable telemetry | Deep midnight-navy glass (`#0d1321`–`#131c2e`), `1px` crisp hairlines (`#233048`), live scrolling `AAPL/MSFT/GOOGL/META/NVDA/^VIX` ribbon, strictly aligned `tabular-nums` monospaced metrics, zero visual bloat. |

### Core Design Constraints (Non-Negotiable)
1. **Board First:** Playmat, terrain tiles, and the 11 locked rimless standee bases own the highest chroma budget on screen. UI chrome stays low-saturation cool navy-slate so vibrant unit discs pop instantaneously.
2. **Zero Team-Color Hijacking:** Cyan (`#38bdf8`) belongs **exclusively** to Player 1 (`▲`) and Rose (`#fb7185`) belongs **exclusively** to Player 2 (`▼`). Neutral interactive chrome (buttons, active tabs, keyboard focus rings) uses Electric Indigo-Periwinkle (`#818cf8`) and Platinum (`#e2e8f0`).
3. **Single Unified Codebase:** Zero forked desktop/mobile HTML bundles. All layout shifts drive off `.is-desktop` / `.is-mobile` on `document.documentElement` with an explicit `UI: Auto / Mobile / Desktop` QA override.
4. **Performance-Budgeted Glassmorphism:** Never animate `backdrop-filter`, `box-shadow` spread, or `width`/`height`. Limit live `backdrop-filter: blur()` to persistent top/side chrome on desktop and active mobile drawers only (capped at `8px` on mobile with solid translucent fallback under `.low-fx`).

---

## 1. Design Tokens (CSS Custom Properties)

Drop directly into `src/ui/styles/tokens.css` as the single source of truth for DOM HUD, overlays, and Canvas/Three.js UI bridges.

### 1.1 Master `:root` Token Sheet

```css
/* ==========================================================================
   NASDAQIA TACTICS ONLINE — MASTER DESIGN TOKENS v1.0
   Zero pure #000000 backgrounds; zero #1e293b UI backdrop chrome (reserved
   for 2x2 Signature Obsidian plinth contrast separation).
   ========================================================================== */
:root {
  /* --- Backgrounds & Canvas Void --- */
  --bg-void: #05080f;                        /* Deepest outer letterbox/edge scrim */
  --bg-canvas: #080d18;                      /* Default night tabletop bleed base */
  --bg-glass: rgba(13, 19, 33, 0.82);        /* Desktop glass rails & top bar */
  --bg-glass-strong: rgba(13, 19, 33, 0.94); /* Mobile drawers / low-fx fallback */
  --bg-backdrop-scrim: rgba(5, 8, 15, 0.72); /* Modal / cut-in dimming veil */
  --bg-fog-veil: rgba(8, 13, 28, 0.62);      /* Forecast of War un-spotted tile veil */

  /* --- Structural Surfaces (Elevation Ladder) --- */
  --surface-topbar: #0a101d;                 /* 46px Desktop / 42px Mobile header */
  --surface-ticker: #070b14;                 /* Live stock ticker tape strip */
  --surface-rail: #0d1321;                   /* Left Command & Right Intel rails */
  --surface-panel: #0f172a;                  /* Drawer / modal body canvas */
  --surface-card: #131c2e;                   /* Interactive cards, draft items, forecast */
  --surface-elevated: #182235;               /* Popovers, tooltips, sticky footer CTAs */
  --surface-hover: #1e2940;                  /* Fine-pointer hover highlight ONLY */
  --surface-inset: #090e1a;                  /* Recessed wells, gauge tracks, inputs */

  /* --- Borders & Hairlines --- */
  --border-hairline: #233048;                /* Default Linear-style 1px frame */
  --border-default: #2d3f5e;                 /* Active card edges, dividers */
  --border-strong: #3d5478;                  /* Emphasized table/dock seams */
  --border-glass-top: rgba(243, 246, 251, 0.12); /* Specular top-edge bevel highlight */
  --border-focus: #818cf8;                   /* Keyboard :focus-visible ring */
  --border-danger: #ff4d6a;                  /* Invalid draft / lethal / error ring */

  /* --- Typography Colors --- */
  --text-primary: #f3f6fb;                   /* Primary headings, unit names, metrics */
  --text-secondary: #b8c6db;                 /* Body copy, descriptions, stat labels */
  --text-muted: #8395b0;                     /* Hints, timestamps, inactive tabs */
  --text-disabled: #5c6e8a;                  /* Disabled controls (paired w/ opacity) */
  --text-inverse: #05080f;                   /* Dark ink on bright CTAs / gold badges */
  --text-on-bright: #05080f;                 /* Alias for explicit button contrast */

  /* --- Neutral Interactive Accents (Strictly Non-Team) --- */
  --accent-primary: #818cf8;                 /* Primary UI active state, links, focus */
  --accent-primary-hover: #a5b4fc;           /* Fine-pointer hover state */
  --accent-primary-deep: #4f46e5;            /* Pressed button gradient anchor */
  --accent-primary-tint: rgba(129, 140, 248, 0.14);
  --accent-signal: #e2e8f0;                  /* Crisp platinum badges & keycaps */
  --accent-warn: #fbbf24;                    /* Flank toll warning, stale feed, alert */
  --accent-danger: #ff4d6a;                  /* Lethal, Closing Bell lock, illegal move */
  --accent-select-bloom: #fde047;            /* LOCKED active unit selection ground bloom */

  /* --- Team Ownership Tokens (LOCKED from ui_browser_spec.md §2.2) --- */
  --p1-primary: #38bdf8;                     /* ▲ Cyan badge, HP fill, P1 chrome */
  --p1-soft: #7dd3fc;                        /* P1 high-contrast text on elevated cards */
  --p1-deep: #0369a1;                        /* P1 gradient base / tile wash */
  --p1-tint: rgba(56, 189, 248, 0.16);
  --p1-glow: rgba(56, 189, 248, 0.42);

  --p2-primary: #fb7185;                     /* ▼ Rose badge, HP fill, P2 chrome */
  --p2-soft: #fda4af;                        /* P2 high-contrast text on elevated cards */
  --p2-deep: #be123c;                        /* P2 gradient base / tile wash */
  --p2-tint: rgba(251, 113, 133, 0.16);
  --p2-glow: rgba(251, 113, 133, 0.42);

  /* --- Hype & Share Economy (Intentional Goddess Gold Family) --- */
  --hype-primary: #fbbf24;                   /* Bar fill, readable Hype values */
  --hype-core: #f59e0b;                      /* Canonical Share/Goddess amber-gold */
  --hype-peak: #fef08a;                      /* 10H-12H Hyperscale-ready spark sheen */
  --hype-ember: #b45309;                     /* Bar recessed gradient / cost border */
  --hype-tint: rgba(245, 158, 11, 0.16);
  --hype-gradient: linear-gradient(90deg, #b45309 0%, #f59e0b 55%, #fef08a 100%);

  /* --- Live Market Bull / Bear Tokens (Distinct from Soldier/DmgDealer/P2) --- */
  --bull-primary: #00e5a0;                   /* Terminal mint: positive ticks, Bull Surge */
  --bull-text: #2af5b8;                      /* High-contrast ticker %Δ positive text */
  --bull-deep: #047857;                      /* Badge fill backdrop */
  --bull-tint: rgba(0, 229, 160, 0.13);

  --bear-primary: #ff5277;                   /* Terminal crimson-pink: negative ticks, Bear Crash */
  --bear-text: #ff7a8b;                      /* High-contrast ticker %Δ negative text */
  --bear-deep: #9f1239;                      /* Badge fill backdrop */
  --bear-tint: rgba(255, 82, 119, 0.14);

  --market-flat: #9eb0c9;                    /* Neutral Day / stale feed baseline */

  /* --- Locked Rimless Standee Base Colors (READ-ONLY Mirror of game_config.json) --- */
  --unit-soldier: #22c55e;
  --unit-soldier-bevel: #15803d;
  --unit-long-distance: #facc15;
  --unit-long-distance-bevel: #a16207;
  --unit-tank: #3b82f6;
  --unit-tank-bevel: #1d4ed8;
  --unit-fast-mover: #14b8a6;
  --unit-fast-mover-bevel: #0f766e;
  --unit-damage-dealer: #ef4444;
  --unit-damage-dealer-bevel: #b91c1c;
  --unit-death-fodder: #94a3b8;
  --unit-death-fodder-bevel: #475569;
  --unit-special-forces: #a855f7;
  --unit-special-forces-bevel: #7e22ce;
  --unit-siege: #f97316;
  --unit-siege-bevel: #c2410c;
  --unit-goddess: #f59e0b;
  --unit-goddess-bevel: #92400e;
  --unit-signature: #1e293b;
  --unit-signature-bevel: #090d16;
  --unit-executive: #cbd5e1;
  --unit-executive-bevel: #475569;

  /* --- Spacing Scale (4px Base Grid) --- */
  --space-1: 4px;
  --space-2: 8px;     /* Min mobile touch-target separation */
  --space-3: 12px;
  --space-4: 16px;
  --space-5: 20px;
  --space-6: 24px;
  --space-8: 32px;

  /* --- Radius & Kinetic Chamfer Geometry --- */
  --radius-xs: 4px;
  --radius-sm: 6px;
  --radius-md: 8px;
  --radius-lg: 12px;
  --radius-pill: 9999px;
  --clip-cta: polygon(10px 0, 100% 0, calc(100% - 10px) 100%, 0 100%);
  --clip-cutin: polygon(0 12%, 100% 0, 100% 88%, 0 100%);
  --clip-badge: polygon(6px 0, 100% 0, calc(100% - 6px) 100%, 0 100%);

  /* --- Glass Blur & Shadows --- */
  --blur-glass-desktop: blur(14px) saturate(130%);
  --blur-glass-mobile: blur(8px) saturate(115%);
  --shadow-panel: 0 8px 28px rgba(3, 6, 12, 0.55), inset 0 1px 0 var(--border-glass-top);
  --shadow-popover: 0 12px 36px rgba(2, 4, 10, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.14);
  --shadow-cta: 0 4px 16px rgba(79, 70, 229, 0.35);

  /* --- Z-Index Stacking Architecture (Strict, Zero Collisions) --- */
  --z-canvas: 0;            /* 2.5D tabletop & perimeter diorama bleed */
  --z-board-hud: 10;        /* #hud-flanks, #deploy-banner, floating badges */
  --z-shell: 20;            /* Top bar, left/right rails, unit dock, ticker */
  --z-forecast: 30;         /* Zero-Click Combat Forecast card */
  --z-sheet: 40;            /* Mobile 3-state bottom unit sheet */
  --z-drawer: 50;           /* Mutually exclusive Goddess/Log/Legend/Settings drawers */
  --z-modal: 60;            /* Title, Draft, Codex, Builder, Replay, Help dialogs */
  --z-coach: 70;            /* Tutorial spotlight coach overlay */
  --z-vignette: 80;         /* Battle Clash vignette */
  --z-cutin: 90;            /* Ultimate Cut-In & Hyperscale transform flashes */
  --z-banner: 95;           /* Opening Bell / Closing Bell / Monopoly banners */
  --z-toast: 100;           /* Ephemeral alerts & error notifications */
}

/* Reduced-FX mobile GPU relief & fallback */
.low-fx {
  --blur-glass-desktop: none;
  --blur-glass-mobile: none;
  --bg-glass: var(--bg-glass-strong);
}

@supports not (backdrop-filter: blur(4px)) {
  :root {
    --blur-glass-desktop: none;
    --blur-glass-mobile: none;
    --bg-glass: var(--bg-glass-strong);
  }
}
```

### 1.2 Mathematical Proof of Zero Visual Clash Against All 11 Locked Standee Bases

Every UI surface and semantic accent was verified against **all 11 locked rimless solid base hexes** (`game_config.json`) using **CIE76 perceptual color distance (`ΔE*ab`)** and HSL saturation inspection.

| Token | Hex | HSL | Minimum `ΔE*ab` vs. All 11 Bases | Nearest Standee Base | Clash Verdict & Mitigation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `--bg-void` | `#05080f` | `222° 50% 4%` | **17.3** | Signature (`#1e293b`) | **PASS** — Outer canvas bleed stays deeply recessed below Obsidian plinths. |
| `--bg-canvas` | `#080d18` | `221° 50% 6%` | **14.1** | Signature (`#1e293b`) | **PASS** — Clear luminance separation from dark `2×2` plinths. |
| `--surface-rail` | `#0d1321` | `222° 43% 9%` | **10.8** | Signature (`#1e293b`) | **PASS** — Perimeter DOM rail never touches standees. |
| `--surface-card` | `#131c2e` | `220° 42% 13%` | **6.2** | Signature (`#1e293b`) | **PASS** — DOM card container only (never rendered behind board pieces). |
| `--surface-elevated` | `#182235` | `219° 38% 15%` | **3.4** | Signature (`#1e293b`) | **DOM-ONLY** — Strictly forbidden as playmat fill; inside modals, Signature swatches show crisp `#f59e0b` inner chamfer + drop shadow. |
| `--border-default` | `#2d3f5e` | `218° 35% 27%` | **12.8** | Signature (`#1e293b`) | **PASS** — Cleanly brighter than `#1e293b`. |
| `--text-primary` | `#f3f6fb` | `217° 50% 97%` | **12.7** | Executive (`#cbd5e1`) | **PASS** — Crisp cool-white ink, brighter than brushed silver. |
| `--accent-primary` | `#818cf8` | `234° 89% 74%` | **12.8** | Tank (`#3b82f6`) | **PASS** — Lavender-indigo UI chrome; visually distinct from cobalt Tank & P1 Cyan (`#38bdf8`). |
| `--p1-primary` | `#38bdf8` | `198° 93% 60%` | **31.2** | Death Fodder (`#94a3b8`) | **PASS** — Massive separation from all 11 standee bases (reserved for `▲` & P1 HP bars). |
| `--p2-primary` | `#fb7185` | `351° 95% 71%` | **27.8** | Damage Dealer (`#ef4444`) | **PASS** — Pastel coral-rose separates cleanly from Crimson (`#ef4444`). |
| `--bull-primary` | `#00e5a0` | `162° 100% 45%` | **22.2** | Soldier (`#22c55e`) | **PASS** — Electric terminal mint avoids both Soldier green (`ΔE=22.2`) & Fast Mover teal (`#14b8a6`, `ΔE>30`). |
| `--bear-primary` | `#ff5277` | `347° 100% 66%` | **22.7** | Damage Dealer (`#ef4444`) | **PASS** — Hot terminal magenta-crimson clears Damage Dealer (`ΔE=22.7`) & differentiates from P2 Rose (`ΔE=14.0`, always paired with `↘ −%`). |
| `--hype-core` | `#f59e0b` | `38° 92% 50%` | **0.0** *(intentional)* | Goddess (`#f59e0b`) | **INTENTIONAL DIEGETIC LINK** — Share/Hype IS Goddess power. Only Goddess meters/banners use amber-gold; selection bloom uses `#fde047`. |
| `--accent-select-bloom` | `#fde047` | `50° 98% 64%` | **12.4** | Long Distance (`#facc15`) | **PASS** — Ground-projected radial bloom *beneath* base with soft falloff, never strokes the disc edge. |

> **All 11 Locked Standee Bases Checked:** `#22c55e` (Soldier), `#facc15` (Long Distance), `#3b82f6` (Tank), `#14b8a6` (Fast Mover), `#ef4444` (Damage Dealer), `#94a3b8` (Death Fodder / Token), `#a855f7` (Special Forces), `#f97316` (Siege), `#f59e0b` (Goddess), `#1e293b` (Signature `2×2`), `#cbd5e1` (Executive).

#### Critical Canvas-vs-Standee Separation Rules (Discovered via ΔE Audit)
1. **Signature (`#1e293b`) on Night Plain (`#1c283d`) has raw `ΔE = 2.2`:** Per `maps_terrain_spec.md` §6.1, keep the `2×2` Obsidian plinth **un-outlined on its outer silhouette** while applying a crisp top-plane directional bevel highlight (`#2c3b52`), dark recessed skirt (`#090d16`), soft ambient-occlusion shadow (`rgba(0,0,0,0.48)`), and inlaid inner `#f59e0b` corner plaque brackets so it snaps cleanly off dark floor tiles.
2. **Executive (`#cbd5e1`) on Daylight Plain (`#d8dee9`) has raw `ΔE = 3.8`:** During **Open Market** lighting, render marble floor tiles slightly warmer/darker (`#cbd3df` / `#c3ccd8`) beneath a grounded elliptical drop shadow (`rgba(15, 23, 42, 0.36)`) under the `#475569` brushed-silver bevel edge.
3. **Alpha Primary Blue (`#4285f4`) vs. Tank (`#3b82f6`) has `ΔE = 3.3`:** Enforce strict micro-accent containment for Alpha's 4-color accents (Section 3.3).

---

## 2. Typography System

### 2.1 Google Fonts Pairing & Safe Fallbacks

Limit loaded font families to **3 lean families** (fast first paint, zero FOIT, `display=swap`, Latin + Extended):

```html
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link
  href="https://fonts.googleapis.com/css2?family=Chakra+Petch:ital,wght@0,600;0,700;1,700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600;700&display=swap"
  rel="stylesheet"
/>
```

```css
:root {
  /* Persona-meets-tactics angular display face (10 styles incl. bold italic for cut-ins) */
  --font-display: 'Chakra Petch', 'Space Grotesk', system-ui, -apple-system, sans-serif;

  /* Linear-grade neutral geometric UI sans (clean at 11–16px on HiDPI & mobile) */
  --font-ui: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;

  /* Bloomberg-terminal precision mono (tickers, combat math, coords, hashes, logs) */
  --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
```

### 2.2 Type Scale, Weights & Tracking

Hard readability floor: **`11px`** (never render legal/caption/stat labels smaller than `11px` — prevents sub-pixel mush on `390×844` mobile and `1280×720` scaled laptops).

| Token | Size | Line Height | Weight | Font Family | Tracking | Primary Usage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `--type-hero` | `clamp(2rem, 5.2vw, 3.75rem)` | `0.95` | `700 italic` | `--font-display` | `-0.02em` | Title Hero wordmark, Victory/Defeat banner |
| `--type-cutin` | `clamp(1.6rem, 4.2vw, 3.1rem)` | `0.98` | `700 italic` | `--font-display` | `0.02em` | Ultimate Cut-In & Closing Bell slash titles |
| `--type-h1` | `clamp(1.35rem, 2.2vw, 1.85rem)` | `1.10` | `700` | `--font-display` | `0.01em` | Modal headers, Screen titles (Draft, Codex) |
| `--type-h2` | `1.125rem` (`18px`) | `1.20` | `700` | `--font-display` | `0.02em` | Drawer headings, Unit card title, Forecast dmg |
| `--type-h3` | `0.875rem` (`14px`) | `1.25` | `600` | `--font-display` | `0.04em` (UC) | Panel section headers, Faction labels |
| `--type-body` | `0.8125rem` (`13px`) | `1.45` | `400` | `--font-ui` | `0` | Passives, lore, skill descriptions, tooltips |
| `--type-ui` | `0.75rem` (`12px`) | `1.30` | `600` | `--font-ui` | `0.01em` | Buttons, tabs, pills, unit legend rows |
| `--type-micro` | `0.6875rem` (`11px`) | `1.25` | `600` | `--font-mono` | `0.05em` (UC) | Hard floor: stat abbreviations (`HP/ATK/DEF/MOV/RNG`), coords, ticker tags, keycaps |

### 2.3 Mandatory `tabular-nums` Discipline (Zero UI Jitter)

Every dynamic numeric surface **MUST** declare `font-variant-numeric: tabular-nums lining-nums;`:

```css
.tnum,
[data-metric],
.ticker-ribbon,
.hud-turn-counter,
.hud-flank-cp,
.hud-exchange-score,
.hud-timer-clock,
.hype-value,
.stat-grid,
.forecast-math,
.budget-bar,
.battle-log-entry,
.replay-scrubber-time,
.coord-badge {
  font-variant-numeric: tabular-nums lining-nums;
}
```

**Required selectors:** Turn counter, Round / Closing Bell countdown, Flank CP (`L/C/R`), Exchange score (`0–5` & Monopoly `1/3..3/3`), HP / Max HP, Model count (`3/3`), ATK / DEF / MOV / RNG, Hit% / Crit% / Damage range, Hype (`0–12`), Funding Cap (`$24 / $48 / $72`), Copy caps (`0/3`), Turn/Fischer clocks, Ticker quotes & `%Δ`, `^VIX`, Replay step/hash timestamps, and Elo rating.

---

## 3. Faction Visual Identity Tokens

Each of the 5 launch factions owns a scoped `[data-faction="..."]` attribute bundle applied to Blind Pick cards, Left Command Rail Goddess portraits, Army Draft filters, Codex cards, and Ultimate Cut-In slash banners. All text colors meet **WCAG AA ≥ 4.5:1** on `--surface-card` (`#131c2e`).

| Faction | Ticker | Hyperscale Form | Signature Motif / Emblem | Cut-In Ultimate (`goddesses.json`) |
| :--- | :--- | :--- | :--- | :--- |
| **Appla** | `AAPL` | *White Core* | Minimalist beveled notch tab, brushed titanium ring, M5 X-wing lattice | `ONE MORE THING` (`8H` / `7H`) |
| **Micro** | `MSFT` | *Azure Window* | 4-pane geometric diamond window, enterprise gold rule, subtle spreadsheet grid | `HOSTILE TAKEOVER` (`8H` / `7H`) |
| **Alpha** | `GOOGL` | *Chrome Iris* | Crisp white lab-card, 3px segmented 4-color bar, concentric iris reticle | `PAGE TWO BANISHMENT` (`8H` / `7H`) |
| **Metty** | `META` | *Horizon Heart* | Faceted infinity-loop glyph, diagonal neon wireframe halftone, shard cuts | `METAVERSE MELTDOWN` (`8H` / `7H`) |
| **Nivi** | `NVDA` | *Emerald Blackwell* | Hexagonal GPU tensor-die weave, glowing CUDA circuit corner traces, gold crown | `BLACKWELL OVERDRIVE` (`9H` / `8H`) |

```css
/* 3.1 Appla (Cupertino) — Platinum / Titanium / Retina Ice */
[data-faction="appla"] {
  --fac-primary: #e5e9f0;          /* Platinum ink (13.98:1 on #131c2e) */
  --fac-secondary: #9ea4b0;        /* Brushed Titanium (6.80:1 on #131c2e) */
  --fac-accent: #67e8f9;           /* Retina PROLED XDR cyan highlight (11.75:1) */
  --fac-surface: #181f2c;          /* Anodized Space-Gray frosted card tint */
  --fac-border: rgba(229, 233, 240, 0.28);
  --fac-text-on-primary: #05080f;  /* 16.45:1 on #e5e9f0 */
  --fac-gradient: linear-gradient(135deg, #1e2633 0%, #3a4252 55%, #e5e9f0 100%);
  --fac-cutin-bg: linear-gradient(100deg, #0b1019 0%, #273041 55%, #cbd5e1 100%);
  --fac-glow: rgba(103, 232, 249, 0.28);
}

/* 3.2 Micro (Redmond) — Azure / Navy / Enterprise Gold
   Note: Primary #4aa3ff slightly shifts off P1 Cyan #38bdf8 so a P2 Micro
   player never visually reads as P1 ownership. */
[data-faction="micro"] {
  --fac-primary: #4aa3ff;          /* Azure window blue (6.47:1 on #131c2e) */
  --fac-secondary: #172554;        /* Deep Enterprise Navy structural fill */
  --fac-accent: #fbbf24;           /* Enterprise Gold trim (10.20:1 on #131c2e) */
  --fac-surface: #0f1b38;          /* Midnight Azure panel tint */
  --fac-border: rgba(74, 163, 255, 0.34);
  --fac-text-on-primary: #05080f;  /* 7.61:1 on #4aa3ff */
  --fac-gradient: linear-gradient(135deg, #0e193a 0%, #172554 50%, #4aa3ff 100%);
  --fac-cutin-bg: linear-gradient(100deg, #091229 0%, #172554 50%, #1d4ed8 100%);
  --fac-glow: rgba(74, 163, 255, 0.34);
}

/* 3.3 Alpha (Mountain View) — Crisp White / Charcoal + Primary Micro-Accents
   GUARDRAIL: Primary 4-color accents (#4285f4/#ea4335/#fbbc05/#34a853) are
   STRICTLY limited to 2-4px stripe bars & <=16px icon dots — NEVER large fills
   or canvas overlays (protects Tank #3b82f6 & Soldier #22c55e separation). */
[data-faction="alpha"] {
  --fac-primary: #f8fafc;          /* Crisp Lab White (16.28:1 on #131c2e) */
  --fac-secondary: #202124;        /* Google Charcoal */
  --fac-accent-blue: #4285f4;      /* Graphic pip only (ΔE=3.3 vs Tank) */
  --fac-accent-red: #ea4335;       /* Graphic pip only (use #ff7a6b for small text: 6.69:1) */
  --fac-accent-yellow: #fbbc05;    /* Graphic pip / large display (9.97:1) */
  --fac-accent-green: #34a853;     /* Graphic pip (5.57:1) */
  --fac-accent-text-red: #ff7a6b;  /* Accessible small red text (6.69:1 on #131c2e) */
  --fac-surface: #181a1f;          /* Clean charcoal card surface */
  --fac-border: rgba(248, 250, 252, 0.24);
  --fac-text-on-primary: #202124;  /* 15.39:1 on #f8fafc */
  --fac-stripe: linear-gradient(90deg, #4285f4 0 25%, #ea4335 25% 50%, #fbbc05 50% 75%, #34a853 75% 100%);
  --fac-cutin-bg: linear-gradient(100deg, #16181c 0%, #202124 62%, #f8fafc 100%);
  --fac-glow: rgba(248, 250, 252, 0.22);
}

/* 3.4 Metty (Menlo) — Royal Blue / Electric Cyan
   Note: #2563eb is fill/gradient only (3.29:1 on dark card). Use --fac-primary-text
   (#60a5fa, 6.70:1) or --fac-accent (#00d4ff, 9.62:1) for readable text labels. */
[data-faction="metty"] {
  --fac-primary: #2563eb;          /* Saturated Royal Blue fill (#f8fafc text = 4.94:1) */
  --fac-primary-text: #60a5fa;     /* Accessible text blue on dark glass (6.70:1) */
  --fac-accent: #00d4ff;           /* Electric Horizon Cyan (9.62:1 on #131c2e) */
  --fac-surface: #0e1936;          /* VR void royal tint */
  --fac-border: rgba(0, 212, 255, 0.34);
  --fac-text-on-primary: #f8fafc;  /* 4.94:1 on #2563eb */
  --fac-gradient: linear-gradient(135deg, #101d42 0%, #2563eb 58%, #00d4ff 100%);
  --fac-cutin-bg: linear-gradient(100deg, #0b122b 0%, #1d4ed8 55%, #00d4ff 100%);
  --fac-glow: rgba(0, 212, 255, 0.34);
}

/* 3.5 Nivi (Santa Clara) — Emerald / Obsidian / Gold
   Note: #76b900 yields ΔE=33.5 vs Soldier #22c55e (zero clash) and 7.06:1 contrast! */
[data-faction="nivi"] {
  --fac-primary: #76b900;          /* Iconic Tensor Emerald (7.06:1 on #131c2e) */
  --fac-secondary: #0f1419;        /* Blackwell Leather Obsidian */
  --fac-accent: #eab308;           /* Royal Venture Gold (8.88:1 on #131c2e) */
  --fac-surface: #0f1916;          /* Obsidian-emerald dark card tint */
  --fac-border: rgba(118, 185, 0, 0.38);
  --fac-text-on-primary: #05080f;  /* 8.31:1 on #76b900 */
  --fac-gradient: linear-gradient(135deg, #0f1419 0%, #233b0c 52%, #76b900 100%);
  --fac-cutin-bg: linear-gradient(100deg, #0a0f12 0%, #1f3309 55%, #76b900 92%, #eab308 100%);
  --fac-glow: rgba(118, 185, 0, 0.36);
}
```

---

## 4. Motion & Choreography System

### 4.1 Timing & Easing Tokens (120–240ms Micro-Interaction Budget)

```css
:root {
  /* Micro-Interaction Durations */
  --dur-instant: 90ms;    /* Keycap press, focus ring pop, radio flip */
  --dur-fast: 140ms;      /* Hover tint, tab underline slide, badge pulse */
  --dur-ui: 180ms;        /* Tooltip / Forecast reveal, button state, chip filter */
  --dur-panel: 240ms;     /* Right rail collapse, drawer slide, modal fade */
  --dur-sheet: 280ms;     /* Mobile 3-state bottom unit sheet snap */
  --dur-banner: 420ms;    /* Screen-wide tactical alert entrance */

  /* Easing Curves */
  --ease-snap: cubic-bezier(0.16, 1, 0.3, 1);         /* Crisp Persona-like slam settle */
  --ease-out-expo: cubic-bezier(0.19, 1, 0.22, 1);    /* High-velocity cut-in decelerate */
  --ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1);   /* Subtle 1-bounce badge/card pop */
  --ease-in-sharp: cubic-bezier(0.7, 0, 0.84, 0);     /* Snappy wipe/dismiss exit */
  --ease-linear: linear;                              /* Ticker marquee & progress bars */
}
```

**GPU Compositing Rule:** Animations may mutate **only** `transform`, `opacity`, and `clip-path`. Attach `will-change: transform, opacity` dynamically immediately before a scripted animation and strip it on `transitionend` / `animationend`.

### 4.2 Battle Clash Vignette Timeline (`1100ms` Normal / `1350ms` Crit)

Triggered on combat commit when Combat Speed is `Full` (`Fast` compresses durations ×`0.55`; `Instant` skips vignette and plays floating HP delta + SFX directly on canvas). **100% skippable** at any ms by clicking/tapping anywhere, pressing `Space` or `Esc`.

| Time Window (ms) | Visual Choreography (DOM + Cutout Layer) | Canvas / Camera Sync | Audio Cue (`multiplayer_and_audio_plan.md`) |
| :--- | :--- | :--- | :--- |
| `0 – 120` | Split diagonal glass card (`clip-path`) snaps in over board at `18deg` angle; attacker slides from left (`-40px → 0`, `--ease-snap`), defender locks right (`+40px → 0`). | Dim board scrim (`0 → 0.55` opacity); keep terrain behind softly visible. | `sfx_ui_click` / quiet swoosh |
| `120 – 320` | **Wind-up & Telegraph:** Weapon trail gleam; stat badge chips (`CHG +15%`, `AP 50%`, `BELL +1`) flash once. Attack range class sets motion (Melee lunge / Ranged muzzle glint / Siege parabolic arc). | Slight micro-zoom (`1.0 → 1.03`) toward combat tile. | Weapon wind-up (part of attack cue) |
| `320 – 440` | **Impact Frame:** Melee slash / laser bolt / artillery impact explodes at center seam; **Crit only** triggers crisp `2-frame` high-contrast inverted flash (`opacity 0.9` white-gold diagonal bolt). | **Hitstop Freeze:** `60ms` (Normal) / `100ms` (Crit). **Shake:** `±3px` (Normal) / `±7px` (Crit) decayed over `140ms`. | `sfx_atk_melee` / `sfx_atk_ranged` / `sfx_atk_siege` + `sfx_hit_crit` or `sfx_hit_miss` or `sfx_shield_block` |
| `440 – 760` | **Damage & HP Drain:** Floating bold italic `-XX` (or `CRIT! -XX`, `MISS`) punches up (`scale 1.4 → 1.0`, `--ease-spring`). Defender HP bar trails down in two stages (instant bright cut + `220ms` white ghost bar drain). Multi-model squad drops a cutout pip (`3→2` / `2→1`). | Mirror damage popup over standee on map canvas. | `sfx_model_ko` (if threshold crossed) |
| `760 – 1000` *(Crit: `1200`)* | **Resolution Hold:** If `0 HP`, defender desaturates, cracks horizontally, and drops `18px` with `opacity → 0`. `LETHAL / KO` stamp locks for `220ms`. | On defeat, play shatter particles on playmat tile. | `sfx_unit_defeat` (if `0 HP`) |
| `1000 – 1100` *(Crit: `1350`)* | Diagonal `clip-path` wipes closed (`--ease-in-sharp`), restoring board interactivity immediately (no input lock leak). | Scrim fades `0.55 → 0`; focus returns to next ready unit / tile. | — |

### 4.3 Hyperscale Transformation Flash Sequence (`1500ms` — Synced to `sfx_hyperscale_transform`)

Triggered when a Goddess activates **Hyperscale Form** (`10H`, `0 CP`, Activation-Turn Grace). Skippable after a `250ms` safety floor.

| Time Window (ms) | Visual Event | Layer / Effect |
| :--- | :--- | :--- |
| `0 – 180` | Full-screen radial iris contracts onto Goddess board tile; ambient audio ducks `-6dB`; `sfx_hyperscale_transform` starts. | `#overlay-hyperscale` backdrop (`rgba(5,8,15,0.86)`) |
| `180 – 520` | Vertical faction-color light pillar erupts; Human cutout lifts, flashes pure white silhouette with diagonal cyan/gold **scanline compile sweep** (`transform: translateY(-100% → 100%)`). | Faction `--fac-glow` + geometric crest watermark (`15%` alpha) |
| `520 – 900` | Hard flash peak (`60ms` white bloom `opacity: 0.72`) → swaps portrait cleanly to **Hyperscale Form** (*White Core / Azure Window / Chrome Iris / Horizon Heart / Emerald Blackwell*), wings flare out (`scale 0.85 → 1.05 → 1.0`, `--ease-spring`). | Centered slanted banner: `HYPERSCALE ENGAGED // <FORM NAME>` |
| `900 – 1300` | Three tabular stat chips cascade right (`+2 ATK`, `+2 DEF`, `+1 MOV`, `-1H SKILL COST`) + Earnings Call Ping radar ring pulses outward on board tile (if Forecast of War active). | `sfx_fow_reveal` chirp layered silently under swell |
| `1300 – 1500` | Diagonal shatter wipe exits; Left Command Rail portrait & Hype bar switch permanently to Hyperscale metallic frame (`border-color: var(--hype-core)`). | — |

**Hyperscale Revert Sequence (`650ms`, `sfx_hyperscale_revert`):** Triggered at `0H` on turns after activation grace — desaturated cyan/amber downward scan sweep, portrait crossfades back to Human Form, brief amber toast `HYPERSCALE DEPLETED — REVERTED`.

### 4.4 Ultimate Cut-In Slash Banner (`1150ms` — Synced to `sfx_cutin_ultimate`)

Played for `8H–9H` (`7H–8H` discounted) Goddess Ultimates (*One More Thing*, *Hostile Takeover*, *Page Two Banishment*, *Metaverse Meltdown*, *Blackwell Overdrive*). **Skippable** via tap/click/`Space`/`Esc`.

- **Geometry:** Full-bleed horizontal ribbon rotated `-6deg` across viewport center (`height: clamp(132px, 24vh, 220px)`), clipped via `polygon(0 14%, 100% 0, 100% 86%, 0 100%)`, outer borders `3px solid var(--fac-accent)`.
- **Background:** `--fac-cutin-bg` overlaid with animated CSS diagonal halftone speed lines (`background-size: 48px 48px`, `translateX` loop — zero blur).
- **Timeline:**
  - `0 – 140ms`: Ribbon slices horizontally from right to left (`scaleX(0→1)`, `--ease-out-expo`).
  - `90 – 260ms`: Counter-skewed (`skewX(+6deg)`) Hyperscale portrait busts in from left edge with bold drop-offset echo silhouette (`opacity: 0.35`, `translateX(-12px)`).
  - `180 – 360ms`: Kinetic display title slams in from right (`--type-cutin`, `700 italic`, uppercase, crisp `2px` dark outline) paired with Ticker + Hype cost badge (`MSFT · 7H`).
  - `360 – 960ms`: Hold at slight parallax drift (`±10px` slow pan) for full dramatic legibility + subtitle tag (e.g., *"69B-SHARE ACQUISITION CONTRACT"* / *"FLANK HIJACK"*).
  - `960 – 1150ms`: Vertical ribbon pinch collapse (`scaleY(1→0)`, `--ease-in-sharp`), followed by board skill VFX.

### 4.5 Systemic Match Banners

| Banner Event | Duration | Palette & Stripe Motif | Exact Copy Structure | Audio |
| :--- | :--- | :--- | :--- | :--- |
| **Opening Bell** | `1400ms` | Golden amber (`--hype-core`) shockwave ring + crisp dark glass slab | `🔔 OPENING BELL` · `MARKET OPEN — <MAP NAME>` (or `AFTER-HOURS: FORECAST OF WAR`) | `sfx_exchange_capture` / chime |
| **Closing Bell** | `1800ms` | Diagonal amber/crimson caution stripes (`#f59e0b` / `#ff5277` muted) + hard shake (`4px`) | `CLOSING BELL · 4 ROUNDS LEFT` · `+1 ATK · +4% CRIT · HEALING LOCKED` | `sfx_closing_bell_ring` (3 rapid rings) + `1.2s` crossfade to `mus_closing_bell` |
| **Market Monopoly (`1/3`, `2/3`, `3/3`)** | `1200ms` (`2200ms` on `3/3`) | Owner team color (`--p1-primary` / `--p2-primary`) + 5 octagonal `$` pips lighting in sequence | `MARKET MONOPOLY · TURN X / 3` · `<P1/P2> HOLDS ALL 5 EXCHANGES` | `sfx_monopoly_tick` (escalating pitch) |
| **Monopoly Broken** | `900ms` | Muted slate flash + single cracked `$` icon | `MONOPOLY BROKEN — COUNTDOWN RESET` | `sfx_ui_invalid` low drop |
| **Turn Start** | `600ms` *(non-blocking)* | Slim upper-center toast (`pointer-events: none`), team arrow `▲`/`▼` | `▲ P1 TURN · ROUND 04` · `+<N> HYPE` | `sfx_turn_start` |
| **Flank Monetized (`$`)** | `950ms` *(non-blocking)* | Alpha 4-color 3px hairline + gold `$` pulse | `MONETIZED FLANK → <WEST/CENTER/EAST>` · `+$4H ON KO` | `sfx_hype_gain` |
| **ProPilot Disruption** | `1100ms` *(interactive modal)* | Enterprise Azure/Gold retro-dialog frame (`Clippy` header) | `PROPILOT ALERT: PAY 1H TO MOVE OR LOCK` | `sfx_skill_debuff_freeze` |

### 4.6 `prefers-reduced-motion: reduce` Specification

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 120ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 120ms !important;
    scroll-behavior: auto !important;
  }

  /* Ticker converts from continuous marquee to calm static/manual horizontal strip */
  .ticker-track {
    animation: none !important;
    overflow-x: auto;
    scrollbar-width: none;
  }

  /* Zero vestibular hazards: no screen shake, speed lines, zoom pulses, or parallax */
  .vignette-shake,
  .cutin-speedlines,
  .hyperscale-pillar,
  .board-camera-shake {
    animation: none !important;
    transform: none !important;
  }

  /* Replace dramatic wipes with crisp 120ms opacity fades */
  .battle-vignette,
  .ultimate-cutin,
  .hyperscale-overlay,
  .system-banner {
    clip-path: none !important;
    transition: opacity 120ms linear !important;
  }
}
```

A matching in-app **Reduced Motion** toggle in Settings (`data-reduced-motion="true"`) activates the exact same rules for users whose OS preference isn't set.

---

## 5. Layout Wireframes & Responsive Breakpoints

Strictly enforces `ui_browser_spec.md` §3–7 and `game_config.json`:
- **Root Class Resolver:** Evaluate `matchMedia('(pointer: coarse)')`, `matchMedia('(hover: none)')`, `window.innerWidth < 1024`, and touch capability on load, `resize`, and `orientationchange` → apply `.is-desktop` or `.is-mobile` to `document.documentElement`. Manual `UI: Auto / Mobile / Desktop` toggle forces override and persists in `localStorage`.
- **Required Viewport Meta:**
  ```html
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">
  ```
- **Mobile CSS Hygiene:** `height: 100dvh; overscroll-behavior: none;`, `touch-action: none` on `<canvas>`, `touch-action: pan-y` on scrollable drawers, `env(safe-area-inset-*)` on floating HUD containers *only* (canvas bleeds edge-to-edge), all hover rules gated behind `@media (hover: hover) and (pointer: fine)`, touch targets **`>= 44×44px`** (`48×48px` recommended) with **`>= 8px`** separation.
- **Layer Deduplication:** `#deploy-banner` strictly mounts *below* `#hud-flanks`. Class labels strip redundant tier prefixes (never `"Signature Signature"`).

### 5.1 Breakpoint & Camera `fitBounds` Benchmark Summary

| Target Viewport | Root Class | Master Shell | Title `top` Offset | `.hud-top` & `#unit-dock` Overflow | 2.5D Orbit Fill (`fitBounds`) | Eye-Level Fill |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`1280×720`** (Desktop Standard) | `.is-desktop` | 3-col Grid (`230px \| 807px \| 243px`) | `95px` | `0px` / `0px` | `74% × 90%` (`104px` L/R gutters) | `99% × 73%` |
| **`1440×900`** (Desktop Wide) | `.is-desktop` | 3-col Grid (`259px \| 907px \| 274px`) | `185px` | `0px` / `0px` | `88% × 93%` (`56px` L/R gutters) | `99% × 63%` |
| **`1024×640`** (Compact Laptop QA Floor) | `.is-desktop` | 3-col Grid (`220px \| 564px \| 240px`) | `>= 16px` | `0px` / `0px` | Dynamic 4-corner fit | Dynamic 4-corner fit |
| **`390×844`** (Mobile Portrait) | `.is-mobile` | Flex-col (`42px+sa \| flex:1 \| 56px+sa`) | `14px` *(was `-258px`)* | `0px` / `0px` | `95% × 45%` (`10px` gutters) | `99% × 33%` |
| **`844×390`** (Mobile Landscape) | `.is-mobile` | Flex-row (`618px \| 226px`) | `14px` *(was `-128px`)* | `0px` / `0px` | `63% × 90%` (`115px` gutters) | `99% × 85%` |

*(4-corner projected `fitBounds`: transform `(0,0)`, `(cols,0)`, `(0,rows)`, `(cols,rows)` by `yaw` & `cos(pitch)`, derive `minX..maxX` / `minY..maxY`, compute `min(targetW/spanX, targetH/spanY) * paddingFactor`, translate camera center to bounding midpoint. DPR capped at `Math.min(devicePixelRatio || 1, 2)`.)*

---

### 5.2 Wireframe A — Desktop Standard (`1280×720`, `.is-desktop`)

Grid CSS: `grid-template-columns: clamp(220px, 18vw, 270px) 1fr clamp(240px, 19vw, 290px); grid-template-rows: 46px 1fr 22px; height: 100dvh; overflow: hidden;`

```text
+======================================================================================+ 0px
| TOP BAR (46px, full width 1280px, 0px overflow)                                      |
| [▲ T04 · R04/20 · BELL:13] [CP W:2 C:3 E:1] [$ 2-1]   [1:Top|2:2.5D*|3:Eye] [🔊][Auto][?][⇥][⚙] |
+-----------------+----------------------------------------------------+---------------+ 46px
| LEFT RAIL       | CENTER STAGE (807px × 652px)                       | RIGHT RAIL    |
| (230px fixed)   |  +----------------------------------------------+  | (243px fixed, |
|                 |  | [#hud-flanks] W:▲2  |  C:▲3 ($)  |  E:▲1     |  |  collapsible) |
| ┌─────────────┐ |  | [#deploy-banner] (strictly below #hud-flanks)|  | [LOG* | KEY]  |
| │ GODDESS     │ |  |                                              |  |               |
| │ Appla       │ |  |     FULL-BLEED 2.5D PLAYMAT CANVAS           |  | 02:14 ▲ Craigy|
| │ AAPL +1.10% │ |  |     + Illustrated Perimeter Diorama          |  |  → SkyTag ping|
| │ HP 36/40    │ |  |                                              |  | 02:11 ▼ Tank  |
| └─────────────┘ |  |     (Zero-Click Forecast Card floats         |  |  → -9HP (92%) |
| HYPE [████░░] 8 |  |      adjacent to hovered target)             |  |               |
| [⚡ HYPERSCALE] |  |                                              |  | (scroll pan-y)|
|                 |  |                                              |  |               |
| • Walled G.  3H |  |                                              |  |               |
| • Prod. L.   5H |  |                                              |  |               |
| • One More.. 8H |  +----------------------------------------------+  |               |
|                 |  | #unit-dock (78px exp / 28px col, 0px ovflw)  |  | [↩ Undo Move] |
| C-SUITE         |  | [●] Craigy ▲  HP 26/26 ATK 17 DEF 4 MOV 5    |  | [END TURN ⏭] |
| [Timmy] [Craig] |  |     Passive: SkyTag   [Active: Prem. 7H] [▾] |  | (pinned CTA)  |
| SIG 2×2: READY  |  +----------------------------------------------+  |               |
+-----------------+----------------------------------------------------+---------------+ 698px
| LIVE TICKER RIBBON (22px compact tape): [OPEN] AAPL ↗+1.10% | MSFT —-0.26% | NVDA ↗+3.67% | ^VIX 16.42 |
+======================================================================================+ 720px
```

### 5.3 Wireframe B — Desktop Wide (`1440×900`, `.is-desktop`)

At `1440×900`, `18vw = 259px` (Left), `19vw = 274px` (Right), Center Stage = **`907px × 830px`** (`750px` canvas + `80px` Unit Dock). Extra breathing room showcases wider perimeter diorama art (`56px` L/R Orbit gutters) and shows 2 extra C-Suite/Log rows without scrolling. Top bar stays **`46px`**; ticker ribbon stays **`24px`**.

```text
+================================================================================================+ 0px
| TOP BAR (46px · 1440px width · 0px overflow)                                                   |
| [▲ P1 T04 · R04/20 · BELL R17] [W:2 C:3 E:1] [$ 2-1]   [1:Top][2:2.5D*][3:Eye] [🔊][UI:Auto][?][⇥][⚙] |
+-------------------+---------------------------------------------------------+------------------+ 46px
| LEFT COMMAND RAIL | CENTER STAGE (907px × 830px)                            | RIGHT INTEL RAIL |
| (259px)           |  [#hud-flanks]  West (6)  |  Center (6) $  |  East (6)  | (274px)          |
|                   |  [#deploy-banner] (only during PHASE_DEPLOY)            | [BATTLE LOG*|KEY]|
| Goddess Portrait  |                                                         | Live feed +      |
| (larger 16:10 art)|        2.5D TACTICAL BOARD (88% × 93% Orbit Fill)       | Fischer Clock    |
| Hype 12-pip Gauge |        Seamless perimeter bleed (56px L/R gutters)      | (Online PvP)     |
| Skills (3 tiers)  |                                                         |                  |
| C-Suite (2 slots) |                                                         |                  |
| 2×2 Sig Status    +---------------------------------------------------------+ [↩ Undo Move]    |
| Market Buff Card  | #unit-dock (80px exp / 28px col · 0px overflow)         | [END TURN ⏭]    |
+-------------------+---------------------------------------------------------+------------------+ 876px
| LIVE TICKER RIBBON (24px): [OPEN] AAPL 238.50 ↗+1.10% (+1/+1) | MSFT ... | GOOGL ... | META ... | NVDA ... | ^VIX 16.42 NORMAL |
+================================================================================================+ 900px
```

### 5.4 Wireframe C — Mobile Portrait (`390×844`, `.is-mobile`)

NO persistent side rails. NO desktop multi-column header. Single-line `42px` top status bar + safe area, full-width `flex: 1` canvas (`~10px` side gutters), 3-state floating Unit Sheet, persistent `56px` thumb dock.

```text
+-----------------------------------+  0px (physical screen edge)
| [env(safe-area-inset-top)]        |  (canvas diorama bleeds behind notch!)
+-----------------------------------+
| SLIM TOP BAR (42px, 0px overflow) |  No action buttons; read-only status + gear
| [▲ R04/20 · W2 C3 E1] [VIX ▾] [⚙] |  ("VIX ▾" opens compact Ticker popover)
+-----------------------------------+
|                                   |
|   FULL-BLEED 2.5D BOARD CANVAS    |  flex: 1 (~10px L/R board gutters)
|   (Continuous diorama bleed above |  touch-action: none (pan/pinch/8px tap-slop)
|    R00 and below P1 deploy row)   |
|                                   |
|  ┌─────────────────────────────┐  |  <- 3-STATE BOTTOM UNIT SHEET
|  │ ─── (State 1 Summary ~112px)│  |     State 0: translateY(100%) (hidden)
|  │ [●] Craigy ▲  HP 26/26  [×] │  |     State 1: fits 390px w/ 0px overflow
|  │ ATK 17 DEF 4 MOV 5 RNG 1-2  │  |     State 2: expands to 38dvh (~320px),
|  │ [Skill 7H]  [▲ Details]     │  |              scrolls w/ touch-action: pan-y
|  └─────────────────────────────┘  |
+-----------------------------------+
| BOTTOM THUMB DOCK (56px)          |  Every button >= 44×44px (48px rec), 8px gap
| [⚡God] [📜Log] [🎨Key] [🎥Cam] [⏭]|  Dedicated End Turn button >= 44×44px
+-----------------------------------+
| [env(safe-area-inset-bottom)]     |  (Home Indicator clearance)
+-----------------------------------+  844px
```

### 5.5 Wireframe D — Mobile Landscape (`844×390`, `.is-mobile`)

**Strict Anti-Pattern Guardrail:** NEVER stack header + footer bars vertically across the landscape tactical field. Dedicate full `390px` vertical height to the board canvas on the left (`618px`, `~73.2%`), pinned beside a `226px` Right Command Rail.

```text
+-------------------------------------------------------+----------------------+ 0px
| LEFT TACTICAL FIELD (618px × 390px, flex: 1, 100dvh)  | RIGHT COMMAND RAIL   |
|                                                       | (226px + safe-right) |
|  ┌──────────────────────────────┐  (pointer-events:   | [▲ T04 · R04 · H:8]  |
|  │ ▲ R04/20 · W2 C3 E1 · H:8/12 │   none; inset from  | ┌──────────────────┐ |
|  └──────────────────────────────┘   safe-left, clear  | │ Unit Inspector / │ |
|                                     of R00 tiles!)    | │ Match Status     │ |
|     FULL-HEIGHT 2.5D PLAYMAT                          | │ (pan-y scroll)   | |
|     (63% × 90% Orbit · 99% × 85% Eye-Level)           | │                  │ |
|     touch-action: none                                | │ [Skill] [Stats]  │ |
|                                                       | └──────────────────┘ |
|     Continuous diorama bleed fills 115px L/R gutters  | [⚡][📜][🎨][🎥][⚙] | (44×44px row)
|                                                       | +------------------+ |
|                                                       | |   END TURN ⏭    | | (48px full-w,
|                                                       | +------------------+ |  safe-bottom)
+-------------------------------------------------------+----------------------+ 390px
```

---

## 6. Concrete Component Specifications

### 6.1 Live Stock Ticker Ribbon
- **Data Contract:** Consumes `match.locked_market_state` in-match or live `/data/market_state.json` on Title/Lobby (`daily_market_feed_integration.md`).
- **Placement:** `28px` persistent top ribbon on Title/Lobby/Draft/Builder/Codex/Replay; `22–24px` bottom tape ribbon on Desktop in-match; collapsible `VIX ▾` popover chip on Mobile Portrait (`390×844`) and bottom-compact row in Landscape Right Rail drawer.
- **Content Sequence:** Session Badge (`OPEN MARKET` emerald dot / `FORECAST OF WAR` indigo moon / `WEEKEND` / `HOLIDAY` / **`MARKET NEUTRAL (OFFLINE / STALE FEED)`** amber pill when `ageHours > 78`) → 5 Ticker Items (`AAPL`, `MSFT`, `GOOGL`, `META`, `NVDA`: `SYMBOL  PRICE  ↗/↘/— %Δ  [BUFF CHIP]`) → `^VIX` Regime Chip (`calm <15`, `normal 15–20`, `elevated 20.01–30`, `panic >=30`).
- **Buff-Tier Badges:**
  - `bull_surge` (`>= +3.00%`): `--bull-tint` bg, `--bull-text` `#2af5b8`, `↗ +2/+2 +1H`
  - `green_day` (`+0.75..+2.99%`): `--bull-tint` bg, `--bull-text`, `↗ +1/+1`
  - `neutral_day` (`-0.74..+0.74%`): subtle border, `--market-flat`, `— 0/0`
  - `red_day` (`-2.99..-0.75%`): `--bear-tint` bg, `--bear-text` `#ff7a8b`, `↘ -1/-1`
  - `bear_crash` (`<= -3.00%`): `--bear-tint` bg, `--bear-text`, `↘ -2/-2`
- **Motion & Interaction:** Smooth CSS `translateX(-50%)` seamless duplicated track (`32s` calm, `24s` normal, `16s` elevated, `11s` panic). Pauses on fine-pointer hover (`animation-play-state: paused`); clicking a ticker opens compact breakdown tooltip (`5d trend`, `match-start locked timestamp`, `stale fallback`). Converts to scrollable static strip under `prefers-reduced-motion`.

### 6.2 Title Screen Hero & Mode Cards
- **Safe-Scroll Rule (Strict):** Full-viewport overlay MUST use `display: flex; flex-direction: column; justify-content: flex-start; overflow-y: auto; padding: max(14px, env(safe-area-inset-top)) 16px max(24px, env(safe-area-inset-bottom));` with inner hero container `margin: auto 0;`. Guarantees `getBoundingClientRect().top >= 0` (`95px` at `1280×720`, `185px` at `1440×900`, `14px` at `390×844` and `844×390`).
- **Hero Lockup:** Animated isometric playmat live backdrop (low-contrast, zero text distraction) + angled kinetic wordmark **`NASDAQIA`** (`--type-hero`, `700 italic`, subtle scanline sheen) / sub-tag **`TACTICS ONLINE // v1.0`** (`--font-mono`, tracked `0.18em`) + live market snapshot pill.
- **Mode Cards (`2×2` Desktop / `1-col` Mobile):**
  1. **Live Ranked / Online Lobby** (Primary chamfered `--clip-cta` Indigo CTA, *"4-char Room Code · Medium `$48` Standard · Fischer Clock"*)
  2. **Quick Skirmish vs. AI** (*Small `$24` / Medium `$48` / Large `$72` selector + map carousel*)
  3. **Local Hotseat / Sandbox** (*Pass-and-play or v1.1 Terrain / VIX Rift sandbox toggles*)
  4. **Meta Utility Row** (5 compact equal pills: `Army Builder`, `Codex`, `Replay`, `Jukebox`, `Tutorial`).

### 6.3 Blind Goddess Pick — 5-Card Deck (ZERO Orphan 6th Slot)
- **Strict Layout Rule:** Never use `grid-template-columns: repeat(3, 1fr)` (creates an ugly blank 6th cell!). Use centered flexible wrapping:
  ```css
  .goddess-pick-deck {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 12px;
    max-width: 1120px;
    margin: 0 auto;
  }
  /* Desktop >= 1024px: 5-up single balanced row */
  .is-desktop .goddess-card { flex: 0 1 calc((100% - 48px) / 5); min-width: 184px; }
  /* Tablet / Mobile Landscape (600–1023px): balanced 3 + 2 centered wrap */
  .is-mobile .goddess-card { flex: 0 1 calc((100% - 24px) / 3); min-width: 152px; }
  /* Mobile Portrait (<= 520px): horizontal snap-carousel with peek edge */
  @media (max-width: 520px) {
    .goddess-pick-deck {
      flex-wrap: nowrap;
      justify-content: flex-start;
      overflow-x: auto;
      scroll-snap-type: x mandatory;
      padding: 4px 12px 12px;
    }
    .goddess-card { flex: 0 0 78vw; max-width: 300px; scroll-snap-align: center; }
  }
  ```
- **Card Anatomy:** `[data-faction]` rim + `3px` top accent stripe (Alpha uses 4-color gradient!) · Ticker + live buff badge (`AAPL ↗ +1/+1`) · Human/Hyperscale interactive flip toggle button · Name & Archetype tag · Compact `tabular-nums` 6-stat bar (`HP/ATK/DEF/MOV/LDR/BRV`) · Passive summary + 3 skill chips showing base / Hyperscale Hype cost (`3H/2H`) · **Secret Lock Button** in PvP (*"LOCKED — WAITING FOR OPPONENT"* frosted seal concealing pick until simultaneous reveal!).

### 6.4 Army Draft Deck & Budget Bar
- **Sticky Top Budget Bar:** Tier selector pill (`Small $24` · `Medium $48 [Ranked]` · `Large $72`) + animated funding gauge (`$38 / $48`, turns `--bear-primary` pulse if exceeded) + live counter pills with strict caps:
  - Squads: `X / 10` (`14` / `20`)
  - Exec: `X / 0` (`1` / `2`) — grayed w/ lock icon on Small `$24`
  - Sig (`2×2`): `X / 0` (`1` / `1`) — locked on Small `$24` (`max_signatures: 0` canon!)
  - Death Fodder: `X / 4` (max `4` across all tiers)
- **Filter Strip:** Faction pills + Class color-dot chips (exact 11 locked standee hexes, **no** outline stroke around dot swatch!) + Keyword pills (`Armor-Piercing`, `Shield`, `Anti-Large`, `Precise`, `Charge`, `Unstealable`).
- **Roster Grid & Army Cart:** Split-pane on Desktop (`Roster 1fr | Selected Army 300px` with `3×` copy cap badges `2/3` and `−`/`+` quick buttons); tabbed toggle (`Catalog | My Army (8)`) on Mobile (`>=44px` stepper buttons). Validation errors surface inline as non-blocking `--accent-danger` chips next to **Lock Army** CTA.

### 6.5 Desktop Command Cockpit
- **Top Bar (`46px` fixed, `overflow: hidden`):**
  - Left: Active Turn badge (`▲ P1`), Round/Closing Bell tracker (`R04/20 · BELL R17` — switches to pulsing amber/red `CLOSING BELL · 3 LEFT` during final 4 rounds), compact 3-Flank CP chips (`W:2 C:3 E:1`, Monetized flank carries gold `$`), Exchange score differential (`$ 2–1`, or Monopoly ring `1/3`..`3/3`), optional Fischer Clock (`01:12 +30s`) in Online PvP.
  - Right: Segmented Camera Preset pills (`1 Top-Down`, `2 2.5D Orbit`, `3 Eye-Level` with visible `.active` Indigo fill), `SFX Mute`, `UI: Auto` cycle toggle, `?` Help, `⇥` Right Rail collapse toggle, `⚙` System Menu.
- **Left Command Rail (`clamp(220px, 18vw, 270px)`):**
  - Active/P1 Goddess mini-portrait (switches dynamically between Human & Hyperscale art + frame glow), HP bar (`--p1-primary`/`--p2-primary`), **12-Segment Hype Gauge** (lit segments shift `--hype-core` → `--hype-peak` at `10H+`, pulsing subtle gold halo when Hyperscale ready), **`⚡ HYPERSCALE (10H)`** chamfered button (`0 CP`), 3 skill trigger buttons showing live discounted cost & `BELL LOCKED` padlock on heals during Closing Bell (`Product Launch`, `Patch Tuesday`).
  - C-Suite readiness cards (up to 2) showing HP, active Hype cost, and ready dot; `2×2` Signature unit status card with Primary Flank badge.
- **Center Stage (`1fr`):**
  - Full-bleed Canvas (`touch-action: none`) + `#hud-flanks` translucent top strip marking West/Center/East widths & tolls + `#deploy-banner` strictly **below** `#hud-flanks` during `PHASE_DEPLOY`.
  - **Unit Inspector Dock (`#unit-dock`):** Anchored below canvas, `72–82px` expanded (collapsible to `28px` summary pill with unit dot + name + HP). Displays rimless color dot, unit name (normalized, zero `"Signature Signature"` dupes!), team badge (`▲`/`▼`), `HP/ATK/DEF/MOV/RNG`, terrain cover summary (`Rubble: +2 DEF, -15% Rng`), traits/status chips (`LOCKED`, `IMMUNE`, `MONETIZED`), active skill button, and `0px` horizontal overflow.
- **Right Intel Rail (`clamp(240px, 19vw, 290px)`, collapsible):**
  - Two tabs: **Battle Log** (monospaced timestamped entries, color-coded P1/P2/Crit/Bell, `aria-live="polite"`) & **Unit Legend** (all 11 solid rimless swatch discs + class icon + name + hex role hint + terrain canon summary: *Grove `-10%/+1`, Rubble `-15%/+2`, Road `+1 start`, XP `+0 DEF`*).
  - Pinned bottom dock: contextual **`↩ Undo Move`** (disabled with tooltip *"`LOCKED: Fog revealed / Exchange flipped`"* per `TC-UNDO-02`) + high-contrast **`END TURN ⏭`** CTA (`Space`/`E`).

### 6.6 Mobile 3-State Bottom Unit Sheet (`390×844` `.is-mobile`)
- **State 0 (Idle):** `transform: translateY(100%); pointer-events: none; visibility: hidden;`. Canvas fully unobstructed.
- **State 1 (Summary — Tapped Unit):** Rises smoothly (`280ms --ease-snap`) directly above the `56px` Bottom Thumb Dock (`~112px` tall, `width: calc(100% - 16px)`, `0px` horizontal overflow). Contains: drag handle pill, solid rimless color dot, unit name + team `▲`/`▼`, HP bar, compact 5-stat row (`HP/ATK/DEF/MOV/RNG` in `tabular-nums`), single primary action/skill chip (`>=44px` tall), `▲` expand button, and `×` dismiss (`44×44px` hit target).
- **State 2 (Full Inspector):** Expands to `height: 38dvh` (`~320px` at `844px`) with internal scroll (`touch-action: pan-y; overscroll-behavior: contain;`). Reveals full passive text, active skill description + Hype cost, traits/keywords, current tile terrain stats, active buffs/debuffs (e.g., *Algorithm +2/-2*, *Blue Bubble -1/-1*, *CUDA Lock*).
- **Auto-Dismiss & Mutual Exclusivity:** Tapping an empty tile collapses sheet to State 0. Opening `Goddess`, `Log`, `Key`, or `Settings` drawer collapses the Unit Sheet and closes all sibling drawers.

### 6.7 Zero-Click Combat Forecast Card (*Into the Breach* Precision)
Appears instantly (`140ms --ease-snap`, zero click required!) on fine-pointer hover over any valid enemy target (or first-tap target preview on touch mobile before second-tap confirm). Anchors dynamically in screen-space clear of both attacker and defender tiles (flips left/right/above/below viewport edges automatically).

```text
+----------------------------------------------------+
| [●] Craigy ▲ ──(Range 2)──► ▼ Steel Guard [●]     |
|     HP 26/26                  HP 24/24             |
|                         [████████████░░░░░] → 8 HP |  <- Striped red delta bar
|  EST. DMG   14 – 16    (CRIT 21–24)  [LETHAL 12%!] |     + tick marks for 3→2 / 2→1
|  HIT  88%   [Base 80 · Rng 0 · Rubble -15% · +Idx] |     model KO thresholds!
|  CRIT 12%   [Precise +6 · Base 6 · Bell +0]        |
| -------------------------------------------------- |
| [NO COUNTER]  [AP 50%]  [CHG +15%]  [TOLL -3 MOV!] |  <- Semantic modifier chips
| [!] Ending on XP_CENTER flips point · LOCKS UNDO   |  <- Objective/Undo warning
+----------------------------------------------------+
```

- **Must Include:**
  1. Visual **post-hit HP bar preview** with pulsing hatch segment showing damage delta + crisp vertical tick marks for squad model thresholds (`67%/34%` for 3-model, `51%` for 2-model) + bold `MODEL KO` / **`LETHAL`** (`--accent-danger` badge, skull/X glyph).
  2. Transparent **Hit% additive math pills** explicitly displaying **`COVER BYPASSED`** when Melee attacks a unit in Grove/Rubble OR when Alpha's `ALP-RNG-3` (*Street View Marksman*) fires!
  3. **Objective & Constraint Warnings:** `-3 MOV FLANK TOLL` (amber) vs. `TOLL WAIVED (Alpha Bot / Pivot)` (gold/mint), `CUDA LOCK BLOCKED` (cyan padlock), `HAZARD -2 HP EOT`, `EXCHANGE CAPTURE`, `UNDO LOCK` (`TC-UNDO-02`).
  4. **Explicit `NO COUNTER` chip** reinforcing core rule (`counterattacks_enabled: false`).
  5. **Forecast of War Fog Rule:** Never leak concealed enemy stats inside the forecast card; unknown target displays `HIDDEN — NO VISION`.

### 6.8 Sound Test / Jukebox Visualizer
- Accessible from Title Utility Row & Settings Drawer (`modal`, `--surface-panel`).
- **Header:** Active track title, Mood/BPM badge (`112 BPM · Synth-Jazz`), **Real-Time Canvas Frequency Visualizer** (24–32 vertical rounded bars driven by Web Audio `AnalyserNode.getByteFrequencyData`, peak-hold caps colored `--bull-primary` → `--hype-core` → `--bear-primary`, paused gracefully to flat baseline under `prefers-reduced-motion` or mute!).
- **Adaptive Crossfade Simulator:** Segmented test buttons simulating the live match arc (`Open Market 124 BPM` ↔ `Forecast of War 108 BPM` ↔ `Closing Bell 142 BPM` with real `1.2s` crossfade preview!).
- **Cue Sheet Library:** Tabbed across all 6 Music Loops (`mus_*`) + 35 SFX cues grouped into `UI & Nav`, `Movement & Flanks`, `Combat`, and `Hype & Goddesses` (`multiplayer_and_audio_plan.md` Part 2), each row displaying `cue_id`, trigger description, play button (`▶`), and duration chip. Master / Music / SFX sliders synced to global audio state + `Mute All`.

### 6.9 Codex / Unit Gallery
- Covers all **141 canonical entities** (`120` squads + `10` Executives + `5` Signatures + `1` `MET-TOK-1` Mini-Daemon + `5` Goddesses w/ Human & Hyperscale art).
- **Layout:** Left filter rail (`Faction`, `Class`, `Tier`, `Keyword`, `Search` — collapses to horizontal chip drawer on mobile) · Center gallery grid of crisp miniature cards (solid rimless color dot, unit name, cost `$`, `2×2` badge for Signatures) · Right detail inspector showing 2× HiDPI cutout frame with **Human ↔ Hyperscale** toggle (Goddesses), stat card, passive/active rules, lore blurb, and quick terrain interaction cheat chip.
- **Asset Hygiene:** Always resolves artwork via canonical ID map from `asset_manifest.json` (never string-interpolating filenames, respecting the `APP-RNG-1` lowercase `d` quirk and excluding superseded drafts).

### 6.10 Army Builder
- Extends the Draft Deck (Section 6.4) with **persistent offline deck management**:
  - Save / Load / Duplicate / Delete up to `20` rosters in `localStorage` (`nasdaqia_saved_armies_v1`).
  - **Import / Export JSON & Shareable Deck Code** (Base64url compact roster string + 1-click Copy confirmation toast).
  - **Analytics Strip:** Stacked **Funding Cost Curve** bar chart (`$1..$12`), **Class Distribution** mini-bars colored with the 11 locked rimless hexes, and live **Synergy Checklist** (*`SkyTag` + Long Range*, *`Web Crawling` + High-MOV Flankers*, *`Lockdown Mode` vs. Micro/Metty*, *Closing Bell Heal Warning* if deck carries `Product Launch`/`Patch Tuesday`/`ApplaCare+`).

### 6.11 Replay Timeline
- Replays archived matches from compact **8–16 byte deterministic action packets** (`multiplayer_and_audio_plan.md` §1.1) with bit-for-bit playback parity:
  - **Pinned Bottom Scrubber Dock (`64px` Desktop / `76px` Mobile):** Play/Pause (`Space`), Step Back/Forward (`◀`/`▶` or `←`/`→`), Speed selector (`0.5× / 1× / 2× / 4×`), timeline bar with clickable **Event Tick Markers** (gold star = Hyperscale, cyan/rose diamond = Ultimate, amber bar = Closing Bell, `$` = Exchange flip, crimson dot = Goddess/Sig KO).
  - **Integrity Header Pill:** Displays `match_seed` (post-match revealed), **`STATE HASH OK`** (`--bull-text` check) or **`DRIFT DETECTED`** (`--accent-danger` alert), plus toggleable **Fog View** (`Observer All` / `P1 POV` / `P2 POV`) and **Locked Market Snapshot** badge.

### 6.12 Tutorial Coach Overlay
- Styled as a sharp, self-aware **Bloomberg-meets-Clippy Assistant** card (optional satirical tone, crisp utility — never obstructs play!):
  - **Spotlight Cutout:** Dark SVG mask (`rgba(5,8,15,0.72)`) punching a rounded rect directly around the target button/tile (`padding: 6px`), with subtle pulsing `--accent-primary` ring (static under reduced motion).
  - **Tooltip Card:** Max `320px` wide, `step 1/6` monospace counter, concise `<= 2 lines` instruction, optional interactive completion gate (*"Select a unit on Road to see +1 MOV"*), **`Skip Tutorial`** ghost button, **`Back` / `Next`** controls. Never covers `End Turn` or traps keyboard focus (Esc dismisses).

### 6.13 Settings & QA Drawer
- Mutually exclusive slide-over drawer (`340px` wide on Desktop, full-width bottom/side drawer on Mobile, `×` dismiss + `Esc`, `role="dialog"`, `aria-modal="true"`).
- **Grouped Controls:**
  1. **Layout & QA:** `UI: Auto / Mobile / Desktop` 3-way segmented override · Live Telemetry readout (`1280×720 · .is-desktop · DPR 2 · Overflow: 0px`) · `Show Tile Coords` toggle · `Show Flank Dividers` toggle.
  2. **Visual & Accessibility:** `Combat Speed (Full / Fast / Instant)` · `Reduced Motion` · `Colorblind Pattern Assist` · `Low-FX Glass (No Blur)` · `Theme Preview (Auto Market / Day Open / Night FoW)`.
  3. **Audio:** `Master`, `Music`, `SFX` sliders + `Mute All` toggle + quick **`Open Jukebox`** button.
  4. **Match & Data:** `Market Feed Status` (`Live / Cached / Neutral Fallback`) · `VIX Hazard Policy` note · `Export / Clear Saved Data` · `PWA Install App` button (when `beforeinstallprompt` fires).
  5. **Keybindings Cheat Sheet:** Compact 2-column table mirroring Section 7.3.

---

## 7. Accessibility, Colorblind Safety & Contrast Matrix

### 7.1 Verified WCAG 2.1 AA/AAA Contrast Matrix

Every ratio below was computed directly against relative sRGB luminance:

| Foreground Token | Background Surface | Exact Ratio | WCAG Grade | Permitted Scope |
| :--- | :--- | :--- | :--- | :--- |
| `--text-primary` (`#f3f6fb`) | `--surface-rail` (`#0d1321`) | **17.12 : 1** | **AAA** | All body, UI & headings |
| `--text-primary` (`#f3f6fb`) | `--surface-card` (`#131c2e`) | **15.72 : 1** | **AAA** | All body, UI & headings |
| `--text-primary` (`#f3f6fb`) | `--surface-elevated` (`#182235`) | **14.70 : 1** | **AAA** | Popovers & tooltips |
| `--text-secondary` (`#b8c6db`) | `--surface-card` (`#131c2e`) | **9.84 : 1** | **AAA** | Descriptions & labels |
| `--text-muted` (`#8395b0`) | `--surface-rail` (`#0d1321`) | **6.09 : 1** | **AA** | Timestamps & hints |
| `--text-muted` (`#8395b0`) | `--surface-elevated` (`#182235`) | **5.22 : 1** | **AA** | Small caption floor (`>=11px`) |
| `--accent-primary` (`#818cf8`) | `--surface-rail` (`#0d1321`) | **6.22 : 1** | **AA** | Links, active icons, focus rings |
| `--p1-primary` (`#38bdf8`) | `--surface-card` (`#131c2e`) | **7.95 : 1** | **AAA** | P1 `▲` badges, names, bars |
| `--p2-primary` (`#fb7185`) | `--surface-card` (`#131c2e`) | **6.33 : 1** | **AA** | P2 `▼` badges, names, bars |
| `--hype-primary` (`#fbbf24`) | `--surface-card` (`#131c2e`) | **10.20 : 1** | **AAA** | Hype counters & active gold labels |
| `--bull-text` (`#2af5b8`) | `--surface-card` (`#131c2e`) | **12.04 : 1** | **AAA** | Positive ticker `%Δ` & buffs |
| `--bear-text` (`#ff7a8b`) | `--surface-card` (`#131c2e`) | **6.82 : 1** | **AA** | Negative ticker `%Δ` & penalties |
| `--accent-danger` (`#ff4d6a`) | `--surface-rail` (`#0d1321`) | **5.76 : 1** | **AA** | Lethal & error text |
| `--text-inverse` (`#05080f`) | `--p1-primary` (`#38bdf8`) | **9.35 : 1** | **AAA** | Filled P1 CTA buttons |
| `--text-inverse` (`#05080f`) | `--p2-primary` (`#fb7185`) | **7.44 : 1** | **AAA** | Filled P2 CTA buttons |
| `--text-inverse` (`#05080f`) | `--hype-core` (`#f59e0b`) | **9.33 : 1** | **AAA** | Filled Hyperscale CTA |
| `--text-inverse` (`#05080f`) | `--accent-select-bloom` (`#fde047`) | **15.20 : 1** | **AAA** | Active selection pill |
| `--text-inverse` (`#05080f`) | `--bull-primary` (`#00e5a0`) | **12.13 : 1** | **AAA** | Bull Surge badge ink |
| `--text-inverse` (`#05080f`) | `--fac-primary` Nivi (`#76b900`) | **8.31 : 1** | **AAA** | Nivi faction CTA ink |
| `#f8fafc` | Metty Royal (`#2563eb`) | **4.94 : 1** | **AA** | Metty filled buttons |

> **Hard Prohibitions:** Never set white `#f3f6fb` text on `#38bdf8` (`1.96:1`), `#fb7185` (`2.46:1`), `#f59e0b` (`1.96:1`), `#00e5a0` (`1.49:1`), or `#fde047` (`1.20:1`). Always switch bright-fill button labels to `--text-inverse` (`#05080f`).

### 7.2 Colorblind Shape, Symbol & Pattern Redundancy (Deuteranopia / Protanopia / Tritanopia)

Color is **never** the sole carrier of tactical information:

| Domain | Cue A (Normal Color) | Cue B (Shape / Orientation / Glyph) | Cue C (Pattern / Text Label) |
| :--- | :--- | :--- | :--- |
| **Team Ownership** | P1 `#38bdf8` vs. P2 `#fb7185` | **▲ Upward Triangle** vs. **▼ Downward Triangle** | Explicit `P1` / `P2` + opposing HP bar fill direction (L→R vs. R→L optional) |
| **Market Ticker Delta** | Mint `#2af5b8` vs. Coral `#ff7a8b` | **`↗`** vs. **`↘`** vs. **`—`** | Explicit `+` / `−` sign + buff tier text (`BULL`, `BEAR`) |
| **Standee Class (Legend / Draft)** | 11 locked rimless hexes | Distinct SVG class glyph inside DOM swatches (Sword / Crosshair / Shield / Bolt / Flame / Skull / Spark / Mortar / Crown / Monolith / Briefcase) | Class name text (`Soldier`, `Tank`, etc.). *On-board standee discs remain pure rimless solid fills per §2.1!* |
| **Flank Borders** | Amber vs. Gold vs. Cyan | Dashed paywall `¦` vs. solid padlock `🔒` (*CUDA Lock*) vs. double-chevron `»` (*Waiver*) | `-3 MOV` / `LOCKED` / `FREE` chip |
| **Combat Forecast** | Mint/Red bar | Diagonal hatched delta segment + skull `✕` (`LETHAL`) + crossed-shield (`NO COUNTER`) | Explicit numeric damage range & Hit% formula pills |
| **Colorblind Assist Mode** | Optional Settings toggle | Adds high-contrast diagonal hatching to P2 tile overlays & class initials (`S/LD/T/FM/DD/DF/SF/SG/G/SIG/EX`) inside **Inspector/Legend/Draft** | Zero mutation of locked on-board rimless disc colors |

### 7.3 Keyboard Navigation, Focus Rings & Keybindings

```css
/* High-visibility dual-ring keyboard focus indicator (>= 6.2:1 on every dark surface) */
:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: 2px;
  box-shadow: 0 0 0 4px rgba(5, 8, 15, 0.85);
  border-radius: var(--radius-xs);
}
:focus:not(:focus-visible) {
  outline: none;
}
```

| Key | Action | Scope |
| :--- | :--- | :--- |
| **`1` / `2` / `3`** | Camera preset: `Top-Down` (`1`), `2.5D Orbit` (`2`), `Eye-Level` (`3`) | In-match |
| **`Tab` / `Shift+Tab`** | Step to next/prev unacted ready unit on board (or DOM controls inside modal) | Global |
| **`Arrow Keys`** | Move keyboard tile cursor across grid (`Enter` selects/confirms) | In-match |
| **`Space` / `E`** | Execute **End Turn** *(ignored while typing in search input or inside modal)* | In-match |
| **`Esc` / Right-Click** | Deselect unit, cancel target, or close active drawer/modal | Global |
| **`L`** | Toggle Right Intel Rail Legend tab | In-match (Desktop) |
| **`G`** | Toggle Goddess Panel / trigger Goddess drawer | In-match |
| **`U`** | Execute **Undo Move** (if unlocked) | In-match |
| **`M`** | Toggle SFX/Music Mute | Global |
| **`?`** | Toggle Help / Keybindings modal | Global |

### 7.4 ARIA Landmarks, Live Regions & Forced-Colors Guardrails

- **Landmarks:** `<header role="banner">` (Top Bar), `<aside aria-label="Command Rail">` (Left Rail), `<main aria-label="Tactical Board">` (Center Stage canvas wrapper with `aria-describedby` pointing to compact screen-reader board summary), `<aside aria-label="Battle Intel">` (Right Rail), `<nav aria-label="Mobile Controls">` (Bottom Thumb Dock), `<section aria-label="Live Stock Ticker">`.
- **Tab Interfaces:** `role="tablist"`, `role="tab"`, `aria-selected="true|false"`, `role="tabpanel"` on Right Rail (`Battle Log` / `Legend`), Draft Deck (`Catalog` / `My Army`), Jukebox, and Codex.
- **Drawers & Modals:** `role="dialog"`, `aria-modal="true"`, `aria-labelledby="..."`, focus trapped inside while open, focus automatically restored to the triggering button upon `Esc` / `×` dismissal.
- **Live Regions:**
  - `aria-live="polite" aria-atomic="false"` → Battle Log stream, Turn start updates, Forecast target announcements.
  - `aria-live="assertive" aria-atomic="true"` → Closing Bell activation, Market Monopoly countdown, Invalid Move / Insufficient CP / Draft Error notices.
- **High Contrast / Windows Forced Colors:**
  ```css
  @media (prefers-contrast: more) {
    :root {
      --border-hairline: #4b658f;
      --border-default: #6f8ab5;
      --text-muted: #b8c6db;
    }
  }
  @media (forced-colors: active) {
    .cta-primary, .drawer-panel, .unit-sheet, .forecast-card {
      border: 2px solid ButtonText;
    }
  }
  ```

---

## 8. Implementation Acceptance Checklist (UI QA Gate)

- [ ] **Tokens Loaded:** `tokens.css` defines every `--bg-*`, `--surface-*`, `--border-*`, `--text-*`, `--accent-*`, `--p1-*`, `--p2-*`, `--hype-*`, `--bull-*`, `--bear-*`, and `[data-faction]` variable with zero raw hex duplication in component CSS.
- [ ] **Standee Fidelity:** All 11 locked standee discs render with **zero outer outline/rim strokes**, team cues strictly via `▲` `#38bdf8` / `▼` `#fb7185`, active selection strictly via `#fde047` ground bloom.
- [ ] **Viewport Overflow Gate:** Automated Chromium tests confirm `scrollWidth === clientWidth` (`0px` overflow) on `document.documentElement`, `.hud-top`, and `#unit-dock` at `1280×720`, `1440×900`, `1024×640`, `390×844`, and `844×390`.
- [ ] **Title Safe-Scroll Gate:** Title card `getBoundingClientRect().top >= 0` across all 5 test viewports; Blind Goddess Pick wraps 5 cards with zero orphan 6th slot.
- [ ] **Touch & Safe-Area Gate:** Every `.is-mobile` interactive control >= `44×44px` with `>=8px` gap; `touch-action: none` on canvas, `pan-y` on drawers; `8–10px` tap-slop verified; `env(safe-area-inset-*)` respected on iPhone Dynamic Island & Android gesture bars.
- [ ] **Motion & Skip Gate:** Battle Clash (`1.1s`), Hyperscale (`1.5s`), and Ultimate Cut-In (`1.15s`) are skippable and collapse cleanly to `<=120ms` opacity fades under `prefers-reduced-motion: reduce`.
- [ ] **Mutual Exclusivity Gate:** Opening any floating drawer (`Goddess`, `Log`, `Legend`, `Settings`) closes all sibling drawers and resets `.active` states.
- [ ] **Zero-Click Forecast Gate:** Melee and `ALP-RNG-3` show `COVER BYPASSED`; `TC-UNDO-02` displays `LOCKS UNDO` warning; Forecast of War strips concealed enemies.
- [ ] **Typography & Accessibility Gate:** `tabular-nums` applied to every counter; `:focus-visible` visible everywhere; zero white-on-bright contrast violations.
