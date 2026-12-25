# Dustline

An original browser FPS for a LAN, with a free-for-all room and a team room of 16 players each. Every player starts with a rifle, a pistol, a knife, a grenade, a smoke and 100 HP. Rounds are played in two desert towns. Sirocco is compact, with two raised terraces, market alleys, crouch passages and a central courtyard. Khamsin covers about two and a half times the ground, with eight housing blocks around a plaza, four arched gates and long outer streets. A five-minute match is followed by eight seconds of results, in which the players vote for the next map. Eliminated players return after two seconds and read meanwhile who eliminated them, with what and from how far. In the free-for-all, kills decide the match, then fewer deaths. Identical scores share rank. In the team room the Breachers face the Nomads, up to eight a side, and the team with more eliminations wins.

![Sirocco in the Windows browser test](docs/sirocco.png)

## Play on Windows

1. In a packaged copy open **start-server.bat** or run **dustline.exe** in the `release` folder. The standalone executable includes the browser game and assets. A fresh clone has no `release` folder yet. There, open **[start-server.bat](start-server.bat)** in the project root, which builds the release first if it is missing.
2. Open **http://localhost:8080** on the host. On the other computers use the LAN URL printed for the host's shared network adapter.
3. Choose **Free-for-all** or **Teams**. For a team game also pick your side, the Breachers or the Nomads. Enter a nickname or roll the dice, then click **Join game**. The first player starts the clock. Bring another player for a firefight. The server has no gameplay bots.

To move the game to another Windows x64 host, copy the release folder. No internet, Node.js, Rust, account or browser plug-in is needed during play. Use Ctrl+C in the console to stop hosting. [Hosting and Windows Firewall instructions](docs/hosting.md) cover private networks, custom ports, snapshot rates and troubleshooting.

| Action | Default |
| --- | --- |
| Move, strafe, aim, fire | W A S D, mouse, left mouse button |
| Jump or maintain hops | Space |
| Crouch, walk | Hold Ctrl or C, hold Shift |
| Knife stab, knife slash | Left mouse button, right mouse button |
| Reload | R |
| Rifle, pistol, knife | 1, 2, 3 or wheel |
| Grenade, smoke | 4, 5 or wheel |
| Throw far, lob short | Hold and release the left, right mouse button |
| Last weapon held | Q |
| Standings, game menu | Hold Tab, Esc |
| Vote for the next map | 1, 2 during the results |

Fire short rifle bursts or crouch for accuracy. The pistol fires once per click, and a click during its cooldown fires as soon as the pistol is ready. The knife moves fastest. Its stab is quicker, reaches further and does 55 damage. Two hits kill unless both are slashes. A click during its cooldown or while drawing it lands as soon as the knife is ready. Its slash does 45 but also hits an opponent beside the crosshair. Walking is silent with every weapon. Either Ctrl key crouches. Use C when moving forward because browsers reserve Ctrl+W to close the tab. The game asks for confirmation before closing or reloading a match in progress. During the results the number keys vote for the next map, and a later vote replaces the first. The map with the most votes is played, which may be the same one again. On a tie or without votes the maps alternate. The Esc menu releases the pointer and clears held inputs while play continues. Settings include sensitivity, vertical field of view, audio, shadow quality, render scale, effects, crosshair color and size, FPS and network telemetry. Preferences are local to the browser origin.

For 3 seconds after a spawn nothing can hurt you, and others see a glow around you. Your first shot, knife attack or throw ends the protection at once.

Health returns by itself: after 7 seconds without a wound you regain about 10 HP a second. An eliminated player leaves unused grenades, smokes and rounds on the ground for 5 seconds. Run over them to take what you can carry, which is two grenades, two smokes and the 120 and 60 spare rounds you start with.

You start each life with one grenade and one smoke. Holding the button readies it and letting go throws it, so you can take aim first. Switching weapons puts it away unused. The grenade goes off 1.6 seconds after the throw and kills within about 1.5 m, fading to nothing at 6.5 m. Walls stop it. It spares teammates but not you. The smoke opens where it comes to rest, hides everything behind and inside it for 12 seconds and hurts nobody. A throw at eye level ends about 20 m away and a lob about 9 m.

Choose **Fighters** in the lobby to inspect [the Breacher](docs/breacher.png) and [the Nomad](docs/nomad.png). Drag to rotate, then try each weapon and movement. The Breachers use C2 and the Nomads C4. In the free-for-all every player gets one of the two at random, drawn again at each spawn. Each fighter carries weapons of their own: the Breacher an M4, an M9 and a bayonet, the Nomad the AR-30, K-12 and Talon. They differ only in looks and name, so damage, range and reload times are the same. The local camera stays in first person.

### Team play

[Each side](docs/teams.png) holds eight players and you decide which one to join. The server never moves anyone to balance the teams. A chevron marks living teammates, also behind walls, and your shots do not hurt them. A round starts from opposite halves of the map. The score of both teams is beside the clock. To change sides, leave the game from the menu and join the other team. That starts your personal score again.

If the browser cannot lock the mouse pointer, hold the right mouse button and drag to aim. Click the left button to fire as usual. The knife slash and the short lob need the pointer lock, because the right button turns the view here. Each click also asks for the lock again, so a temporary refusal, such as Chrome's short pause after Esc, ends with the next click. Use `npm run browser --prefix client -- --full --narrow` to test weapon switching and the menu in a narrow second browser with pointer lock disabled.

## Build from source

Use Node.js 24.12+ or 26, npm, stable Rust with edition 2024 support and a native linker. The first build needs registry access. From the project root run **build.bat** on Windows or the following command on any supported build host.

```sh
node scripts/build.mjs
```

The script installs missing client dependencies, runs TypeScript and Vite, compiles the locked Rust release and copies the executable and notices to `release/`. Use `node scripts/build.mjs --ci` to force npm ci. Stop any existing release executable before replacing it. On Linux or macOS run `./release/dustline` after a native build. These platforms have not been tested here.

On Windows the standard build expects Visual Studio C++ Build Tools and a Windows SDK. A second supported build path is the Rust GNU host toolchain and a portable LLVM-MinGW bin folder containing dlltool.exe. Install the GNU toolchain with `rustup toolchain install stable-x86_64-pc-windows-gnu --profile minimal` and set `DUST_LLVM_BIN` to that bin path. The script also detects the local build tools staged in the ignored .test folder on this workstation. No global Rust default change is required.

### Development

Build once before serving the compiled game. For live client editing launch the built server on port 8080, then run `npm run dev --prefix client` in another terminal and open the Vite URL. The dev proxy forwards /ws and /ws/status. Rebuild and restart after editing Rust or shared JSON. Use the packaged server to serve a LAN match.

### Player models

The client loads two characters with their walking and running clips, C2 from `client/src/breacher.glb` and C4 from `client/src/nomad.glb`. The Blender scenes for [C2](art/C2.blend) and [C4](art/C4.blend) contain the rigs and both motion tracks. To repack the three original GLBs of a character under `art/meshy/characters`, use Blender 5.3 from the project root and rebuild the game. The script names the fingers of the C4 rig and gives it the bind pose of C2, which the weapon grips rely on.

```sh
blender --background --factory-startup --python-exit-code 1 --python scripts/meshy_character.py -- C4
```

### Weapon models

Open [Dustline-Walnut.blend](art/Dustline-Walnut.blend) to inspect or edit [the AR-30](docs/sirocco.png), [K-12](docs/k12.png) and [Talon](docs/talon.png). The hands are hidden in the viewport so you can inspect the grips. The repository also contains the earlier [A1, P1 and K1 scene](art/Dustline-Desert.blend). The source ZIP omits that scene to save space. Append `-- --desert` to the export command to recreate it and restore those weapons. The original procedural scene remains in [Dustline.blend](art/Dustline.blend).

The Breacher's M4, M9 and bayonet are in [Dustline-Service.blend](art/Dustline-Service.blend).

The game uses the bundled `client/src/armory.glb` for the Nomad's weapons and all hands, and `client/src/service.glb` for the Breacher's weapons. A regular build works without Blender or Meshy. To regenerate the GLB and the editable Blender scene from the selected A3, P3 and K3 meshes in `art/meshy`, run the following command from the project root using Blender 5.3, then rebuild. Keep a separate copy of any manual edits before regenerating.

```sh
blender --background --factory-startup --python-exit-code 1 --python scripts/meshy_weapons.py
```

Append `-- --service` to regenerate the Breacher's set from the A6, P6 and K6 meshes instead.

The script fits each weapon to its grip, splits off both magazines and the pistol slide, then exports the animated parts with a shared origin per weapon. It arranges the weapons for display after export. The original procedural generator writes its separate asset to `art/legacy.glb`.

## Tests and profiling

Run these from the root after a build. The integration and profiling tools launch a temporary release server on loopback port 18361. They exit with a nonzero status if an assertion fails.

```sh
node scripts/build.mjs --test
npm run load --prefix client
npm run load --prefix client -- --impaired
npm run browser --prefix client -- --full
npm run browser --prefix client -- --full --round
npm run load --prefix client -- --both
npm run teams --prefix client
npm run teams --prefix client -- --round
```

The browser test uses installed Chrome with playwright-core. Set BROWSER to msedge for an installed Edge channel. The default browser test uses two isolated browser contexts. The full option adds 14 synthetic connections. The round option waits for final standings and restart. The teams test plays the team room in two browsers with 12 synthetic players. The load option `--both` fills both rooms. Screenshots are saved in .test. The synthetic input generator is only part of the development tools.

The load utility accepts CLIENTS (1–16), SECONDS_TO_RUN (default 15, use 311 for a match cycle), DUST_TEST_PORT and DUST_BIN (absolute executable path). DUST_TEST_HOST selects this computer's local adapter IP and enables wildcard binding during that run. DUST_TEST_URL targets an already running isolated test server. Never direct these tests at a match in progress.

## Project reference

- [Architecture](docs/architecture.md) covers the fixed-step worker, movement, rewind, prediction and presentation.
- [Binary protocol](docs/protocol.md) lists all messages and offsets.
- [Benchmarks and limitations](docs/performance.md) distinguishes host measurements from physical LAN testing.
- [Title artwork](docs/art.md) records the generation prompt. Meshy generated the weapon models from the selected artwork for [the Nomad](art/meshy/selection.png) and [the Breacher](art/meshy/breacher-selection.png). Gloves, environment textures and all audio are generated locally, so the game plays offline. `client/src/synth.ts` synthesizes the gunshots, reloads, knife, grenades and footsteps. Three.js, Anton and Barlow Condensed notices ship with the build.

Server modules are in `server/src`, client and test tools in `client/src` and `client/test`. Tune movement, weapon damage and delays in `shared/rules.json`. Level geometry and spawn positions live in `shared/sirocco.json` and `shared/khamsin.json`. To add a map, list its file in `server/src/world.rs` and `client/src/physics.ts` in the same order. Rebuild both sides together.
