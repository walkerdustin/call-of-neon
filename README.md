<img src="assets/icon.svg" width="64" height="64" alt="">

# CALL OF NEON — Black Ops Tactical Vertical Slice

A browser-based **Call of Duty: Black Ops 4**-inspired first-person shooter vertical slice running in **WebGL2 PBR** (Three.js + `postprocessing` + `N8AO` + real-time planar reflections + Blender 5.3 hard-surface GLB models + 48kHz studio tactical audio).

## Quick Start

```bash
npm install
npm run dev
```

Open **http://localhost:5173/** in desktop Chrome and click **DEPLOY — PLAY 5S TRAILER HOOK & LIVE FIRE**.

## Controls

| Key | Action |
| --- | --- |
| `W A S D` | Tactical Movement |
| `Shift` | Tactical Sprint |
| `Space` | Jump |
| `Mouse` | Look & Aim |
| `Left Click` | Fire NX-7 Modular AR |
| `Right Click` | Aim Down Sights (Parallax Holographic Reflex Optic) |
| `R` | Tactical Reload |
| `F` | Weapon Inspect |
| `T` | Replay 5-Second Trailer Hook Cutscene anytime |
| `H` | Toggle Clean Trailer Capture Mode (HUD off) |

## Architecture Highlights

- **Rendering Pipeline** ([PostFX.ts](src/engine/PostFX.ts)): HDR `HalfFloatType` WebGL2 `EffectComposer` with 4× MSAA, full-resolution **N8AO** ambient occlusion, dedicated depth-cleared FPS **Viewmodel Pass** (independent hip/ADS FOV, zero wall clipping), Mipmap **Unreal Bloom**, Chromatic Aberration, Vignette, **ACES Filmic** tone mapping, and **SMAA High**.
- **Environment** ([KillhouseLevel.ts](src/world/KillhouseLevel.ts)): Sector 04 near-future tactical killhouse with 2K CC0 Poly Haven PBR materials, real-time planar concrete floor reflections, 3-bank volumetric floodlight shafts, bokeh dust motes, ceiling drone deployment hatches, and backlit holographic telemetry signage.
- **Hero Weapon** ([WeaponSystem.ts](src/weapon/WeaponSystem.ts), [build_weapon_glb.py](scripts/build_weapon_glb.py)): Hard-surface beveled Blender GLB **NX-7 NEON** rifle + articulated tactical arms, live diegetic ammo counter, custom GLSL **Optical-Infinity Parallax Holographic Sight** ([HoloOpticMaterial.ts](src/shaders/HoloOpticMaterial.ts)), critically-damped walk/sprint/ADS/recoil springs, reciprocating bolt carrier, 3D muzzle flash, and ejected brass casings.
- **Combat & 5s Trailer Hook** ([DroneManager.ts](src/entities/DroneManager.ts), [TrailerCutscene.ts](src/cutscene/TrailerCutscene.ts)): Articulated **TALON-X** dual-turbine hunter drones with crimson scanning lasers, armor vs. optical-core critical hitboxes, and a choreographed 5.0-second cold-open cutscene transitioning seamlessly into live combat with zero cut.
- **Audio** ([AudioManager.ts](src/engine/AudioManager.ts), [generate-audio.mjs](scripts/generate-audio.mjs)): 26 mastered 48kHz stereo WAV assets including 3-variation killhouse-reverbed gunshots, brass shell clinks, mechanical reload/charging-handle Foley, spatialized drone turbines, iconic hitmarker/kill-confirm chimes, cinema trailer riser/BRAAAM drop, and DSP radio Overwatch voiceover.
