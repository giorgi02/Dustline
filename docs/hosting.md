# Host Dustline on a LAN

1. Choose a Windows x64 computer on the same network as the players. Double-click **start-server.bat** or **dustline.exe**. Leave its console open. The client, map and assets are embedded. Neither the players nor the host need a runtime, package manager or internet connection for play.
2. On the host open **http://localhost:8080**. On other computers open the **LAN URL** printed by the console that corresponds to your shared Ethernet or Wi-Fi adapter. Ignore VPN and virtual adapters. Use a desktop browser with WebGL 2, a mouse and a keyboard.
3. Choose **Free-for-all** or **Teams** and, for a team game, one of the two sides. Enter a nickname or use the dice, then choose **Join game**. Click **Resume** if the browser released the mouse. Hold Tab to see the standings. Esc opens the menu. The game continues while the menu is open.
4. To shut down use Ctrl+C in the host console. To update the executable stop the running copy first.

## Network settings

The default listen address is `0.0.0.0:8080`. To select another interface, port or snapshot frequency, open PowerShell in the release folder and run, for example,

```powershell
$env:DUST_BIND = "0.0.0.0:8088"
$env:DUST_SNAPSHOTS = "24"
.\dustline.exe
```

Use the host adapter's IPv4 address instead of 0.0.0.0 to restrict listening to that interface. Use 127.0.0.1 for local-only tests. The supported snapshot range is 20–32. Simulation stays at 64 Hz.

One server runs both rooms at once, each with 16 seats, its own clock and its own map rotation. No setting is needed.

Rounds alternate between Sirocco and the larger Khamsin unless the players vote otherwise during the results. The server starts on Sirocco. Set `$env:DUST_MAP = "Khamsin"` before launch to start both rooms on the other map.

## If a second computer cannot connect

Use the same LAN with client isolation disabled. Check the computer's current address and that the console is still running. If Windows Firewall prompts, allow the app on your private network. Alternatively, in Windows Defender Firewall with Advanced Security, create a new inbound rule for TCP on the configured local port, choose Allow, limit it to the Private profile and, in rule properties under Scope, restrict remote addresses to Local subnet. Remove the rule when no longer needed. There is no UDP port to open. This build provides plain HTTP and WebSocket with no accounts or encryption. Host on a trusted LAN and keep the port off the public internet.
