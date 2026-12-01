# Skyforge — Alpine Flight Test

A browser-based fighter-jet flight and dogfight game over the Kargil Himalaya. Built with Three.js (r170, vendored). No build step and no dependencies.

## Run it

Requires [Node.js](https://nodejs.org) 16+ and a WebGL2 browser (Chrome or Edge recommended).

```bash
npm start          # or: node server.js 8080   (Windows: double-click start.bat)
```

Then open http://localhost:8080, press any button, pick a map and a mode (Dogfight, Practice, Free Flight or Multiplayer) on the home screen, and take off. Add `?play&map=alps&mode=free` to the URL to skip the menus.

## Features

- 90 × 88 km Kargil Himalaya terrain with fine rock detail, rivers, snow line and long ridge shadows, CDLOD to ~120 km
- Four more real-world maps: Swiss Alps (Matterhorn, Jungfrau), Grand Canyon (with the Colorado River), Patagonia (Fitz Roy, Cerro Torre) and Everest (Khumbu)
- Procedural eroded Alps also available
- Physically-based lighting, analytic sky and aerial perspective, volumetric-style clouds, bloom and colour grading
- Arcade-physical flight model with induced drag, G limit, stall and high-G airbrake turns; assisted (lift-vector) or expert controls
- Five camera modes: chase, cockpit, wide chase, orbit, flyby
- Enemy fighters that hunt you: lead pursuit, overshoot/extend and defensive breaks, cannon bursts and rockets
- Hull damage, kill tracking, radar, HUD threat warnings
- Smoke plumes, exhaust trails, wingtip vortices, contrails, explosions
- Controller support with haptics (including direct DualShock 4 rumble + light bar over WebHID)

## Modes

- **Dogfight**: three AI bandits hunt you and shoot back.
- **Practice**: the bandits fly and dodge but never fire; unlimited ammo.
- **Free Flight**: no enemies.
- **Multiplayer**: dogfight other players in a room (pick a callsign and room code). The relay is built into `server.js`.
  - Same computer: open a second window and join the same room.
  - Same network: run `node server.js 8080 --lan`; others open the address it prints. Windows may ask to allow Node through the firewall.
  - The server only relays messages and trusts each client to report its own hits, so play with people you know.

## Controls

| Action | Keyboard / mouse | Gamepad |
| --- | --- | --- |
| Pitch / roll | W S / A D | Left stick |
| Yaw | Q / E | Bumpers |
| Accelerate / afterburner (release for cruise) | Shift | RT |
| Decelerate / airbrake | Ctrl or Z | LT |
| Cannon | F, J or left click | A / Cross |
| Auto aim on / off | L | D-pad up |
| Bomb | Space, B or right click | B / Circle |
| Camera | C or 1–5 | View / Share (Triangle also cycles) |
| Look around | Middle drag or hold V and move the mouse | Right stick |
| Standard / Expert controls | M | D-pad down |
| Link PS4 vibration · rumble test | K · T | Touchpad (test) |
| Pause menu (resume, restart, controls, quit to home) | Esc / P | Options |
| Invert pitch · mute · help | I · U · H | |
| Respawn | Enter / Backspace | Pause menu |

On touchscreens, drag on the left to steer. Hold Boost or Brake to change power. Expert mode also exposes a throttle slider.

### Graphics quality (low-end laptops)

**Settings → Graphics quality** offers Auto, Low, Medium and High. Auto reads the GPU name: Intel UHD / HD Graphics (for example a Core i3-1315U laptop with 8 GB RAM) gets **Low**, Iris Xe / Arc and other integrated GPUs get **Medium**, dedicated GPUs get **High**.

Low renders at a reduced resolution without MSAA or bloom, uses smaller hard-edged shadows, shorter terrain detail range, half the cloud banks and fewer trees. On every preset the render resolution also adapts while flying to hold roughly 30 fps (55 on High). Force a preset with `?gfx=low|medium|high` in the URL; the chosen tier is shown in a toast at take-off and logged to the console.

Tips for 8 GB laptops: plug in the charger, close other browser tabs, and make sure Chrome uses hardware acceleration.

### PS4 controller vibration

On Windows, Chrome's built-in gamepad vibration does not reach a DualShock 4 connected over Bluetooth. Press **K** (or click **LINK PS4 VIBRATION** on the start screen) and pick *Wireless Controller* once; the game then drives the motors and light bar directly over WebHID. The light bar shows hull health.

## Adding a real-world map

Regions live in `tools/terrain/regions.json` (crop box, outer box, optional river inflows). Download every 1x1 degree SRTM tile inside the outer box from `https://elevation-tiles-prod.s3.amazonaws.com/skadi/<N46>/<N46E007>.hgt.gz` into a folder, then:

```bash
node tools/terrain/build-region.mjs --region alps --src <folder with the .hgt.gz tiles>
```

This writes `assets/terrains/<region>/<region>-lo.stp` (~5 MB). Add an entry to `MAPS` in `src/ui/home.js` with its snow line, tree line and cloud height.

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
- Kargil terrain pack, ground textures, height function and flight physics from [Safed Sagar](https://github.com/2600th/oss-web-3d) by Pranshul Chandhok — MIT; elevation from NASA SRTM (public domain). See `assets/kargil/THIRD_PARTY.md`
