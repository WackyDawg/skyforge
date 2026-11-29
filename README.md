# Skyforge — Alpine Flight Test

A browser-based fighter-jet flight and dogfight game over procedurally generated, eroded snowy mountains. Built with Three.js (r170, vendored). No build step and no dependencies.

## Run it

Requires [Node.js](https://nodejs.org) 16+ and a WebGL2 browser (Chrome or Edge recommended).

```bash
npm start          # or: node server.js 8080   (Windows: double-click start.bat)
```

Then open http://localhost:8080 and press **FLY**.

## Features

- GPU-generated 24 km heightfield with hydraulic + thermal erosion, CDLOD terrain to ~120 km, scanned CC0 materials
- Physically-based lighting, analytic sky and aerial perspective, volumetric-style clouds, bloom and colour grading
- Flight model with lift/drag, stall, wave drag, afterburner and fly-by-wire G limiting
- Five camera modes: chase, cockpit, wide chase, orbit, flyby
- Enemy fighters that hunt you: lead pursuit, overshoot/extend and defensive breaks, cannon bursts and rockets
- Hull damage, kill tracking, radar, HUD threat warnings
- Smoke plumes, exhaust trails, wingtip vortices, contrails, explosions
- Controller support with haptics (including direct DualShock 4 rumble + light bar over WebHID)

## Controls

| Action | Keyboard / mouse | Gamepad |
| --- | --- | --- |
| Pitch / roll | W S / A D | Left stick |
| Yaw | Q / E | Bumpers |
| Throttle | R / F | RT / LT |
| Afterburner | Shift | Full RT |
| Airbrake | Space | Full LT |
| Cannon | J or left click | A / Cross |
| Bomb | B | B / Circle |
| Camera | C or 1–5 | Y / Triangle |
| Look around | Drag mouse or V | Right stick |
| Link PS4 vibration · rumble test | K · T | Touchpad (test) |
| Invert pitch · mute · pause · help | I · M · P · H | |
| Respawn | Enter / Backspace | Options |

### PS4 controller vibration

On Windows, Chrome's built-in gamepad vibration does not reach a DualShock 4 connected over Bluetooth. Press **K** (or click **LINK PS4 VIBRATION** on the start screen) and pick *Wireless Controller* once; the game then drives the motors and light bar directly over WebHID. The light bar shows hull health.

## Optional custom aircraft

Drop a model at `assets/jet.glb` (and optionally `assets/jet.json` with `{"rotationY": deg, "length": m, "offset": [x, y, z]}`) to replace the player aircraft.

## Project layout

```
index.html        page, HUD overlay, loader
server.js         zero-dependency static server
src/              game code (terrain, flight model, AI, weapons, effects, audio, HUD)
assets/           aircraft model, terrain textures, clouds, cockpit art, vendored Three.js
soundFX/          engine, flyby and cannon sounds
```

## Credits

- [Three.js](https://threejs.org) — MIT, see `assets/vendor/three-r170/LICENSE`
- Terrain scans from [Poly Haven](https://polyhaven.com) — CC0, see `assets/terrain/LICENSES.md`
