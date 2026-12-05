# Xiaomi air purifier for DeepSeek Harness

English | [中文](README.zh.md)

A local-first DSH plugin for Xiaomi air purifiers that speak the **miIO** protocol.
It talks UDP/54321 directly to the device — no Xiaomi account, no cloud, no MQTT bridge.

- Live state: power, mode, PM2.5, temperature, humidity, fan level, rpm, filter life, fault.
- Control: power, mode (auto / sleep / favorite), fan level 1–14.
- Right-sidebar panel: live cards, a responsive PM2.5 chart for 6/24/72 hours, power/mode/fan
  controls, and an automatic-control switch with target and deadband steppers.
- History: opt-in background sampling into a local JSONL log, with statistics and bucketing.
- Automatic control: a deadband controller with asymmetric steps, slope prediction and a
  steady-state lock that chases a PM2.5 target from below.

![Panel preview](assets/screenshot-panel-en.png)

<sub>Preview with representative data; the surrounding DSH chrome is omitted.</sub>

## Requirements

- DeepSeek Harness `>=0.2.2-rc.5`.
- The purifier and the DSH machine on the same LAN.
- The device's 32-character miIO token. The token is not derivable from the LAN handshake;
  obtain it yourself once (see **Get the token yourself**) and store it with this plugin.

Tested against a **Xiaomi Air Purifier 4 Lite** (`xiaomi.airp.rma4`, firmware 1.0.9).
The property map is calibrated for that model. Other models usually need a different
`siid`/`piid` table, so treat a mismatched reading as a model difference, not a bug.

## Get the token yourself

The plugin never obtains a token for you and never asks for a Xiaomi account password.
The token is a 32-character device secret and cannot be derived from the LAN handshake.

A community option is [PiotrMachowski/Xiaomi-cloud-tokens-extractor](https://github.com/PiotrMachowski/Xiaomi-cloud-tokens-extractor).
It is a third-party project, not audited or endorsed by this plugin: read its source first,
run it in an environment you are willing to expose to your Xiaomi account, and accept the
risk yourself. Mi Cloud may rate-limit or require a verification step. Never paste your
account password or token into a public issue, screenshot, or shared chat.

Once you have the token, prefer an environment variable (see **Configure**) so it does not
enter a conversation log.

## Other purifier models

The write map is deliberately small: power `2/1`, mode `2/4`, fan level `11/1`. The read map
in `index.js` (`READ_FIELDS`) is calibrated for `xiaomi.airp.rma4`; another model can expose
different coordinates or value scales.

To calibrate a different model safely:

1. Run `air_purifier_probe` (read-only) over a coordinate range, for example
   `siid 1-13 / piid 1-8`, and compare values against the device panel or the Mi Home app.
2. Treat a reading as a candidate only when it moves in the expected direction (temperature,
   humidity, PM2.5, rpm) and matches the panel. Do not write an unidentified coordinate.
3. Update `READ_FIELDS` and, if needed, the control coordinates in `index.js`; an agent with
   file access can do this from the probe results. Make the change in a fork of this
   repository — editing the installed copy under the DSH profile is overwritten by upgrades.
   Reinstall/reload, then re-check every reading against the panel before enabling automatic
   control.

`8/5` is a filter-reset command on the tested model and is irreversible. The probe only reads
it; never add it to a write path.

## Install

From the DSH **Plugins** page use **Add plugin** and pick this directory. From a CLI install:

```bash
dsh plugin add github:JackRBlack/dsh-xiaomi-air-purifier
```

This plugin is distributed as a public GitHub repository plus a Release tarball; no npm
account or package is required.

## Configure

The cleanest path is an environment variable, so the token never enters the conversation log:

```bash
export XIAOMI_AIRPURIFIER_TOKEN=0123456789abcdef0123456789abcdef
```

then ask:

> Configure my air purifier at 192.168.1.20

`air_purifier_setup` verifies the handshake and writes only the LAN address to the plugin's
own state. The credential resolver also accepts a token passed once to `air_purifier_setup`
(stored in the DSH credential store), but tool arguments are part of the session log — prefer
the environment variable or the credential store when that matters.

Manual configuration is also possible in `cordis.patch.yml`:

```yaml
config:
  host: 192.168.1.20
  port: 54321
  tokenRef: XIAOMI_AIRPURIFIER_TOKEN
  sampleMinutes: 0   # initial recorder default; the panel switch takes over at runtime
```

## The right-sidebar panel

After installing, refresh the DSH page once. The panel opens itself once per browser tab;
reopen it later from the right sidebar's guide card **Air purifier**, or from the tab strip.
It shows the current PM2.5/temperature/humidity cards, mode, the **actual** fan level
(Favorite shows its setpoint; Auto/Sleep estimate it from rpm and show `cruise` below level 1),
rpm, filter life, and the automatic-control card. Automatic control is collapsed to a switch
while off; enabling it reveals target/deadband steppers, switches the purifier to favorite,
and runs one immediate decision tick. The chart card carries the recorder switch and its
interval at its footer (5-minute steps, minimum 5 minutes); enabling it records a first
sample immediately and then at that interval. The
PM2.5 curve covers 6/24/72 hours, shades powered periods, and keeps a fixed type size while
the plot grows with the pane. Segments are colored by the US EPA 24h breakpoints
(9 / 35.4 / 55.4 / 125.4 / 225.4 µg/m³) with those two reference lines and a legend; the
curve refreshes within one state poll (~10 s) when a new sample is recorded, without a click.
If a live read misses the 4-second deadline, the panel shows the last recorded sample with a
timeout notice instead of staying on “Reading…”. The panel polls only while the page and the
pane are both visible; closing the tab stops it, and collapsing the sidebar pauses it.

## Tools

| Tool | Purpose |
|---|---|
| `air_purifier_setup` | Store the token and host, verify the handshake, return model/firmware/MAC/RSSI. |
| `air_purifier_status` | Read one live snapshot (about 1.3 s). |
| `air_purifier_control` | Set exactly one of `power`, `mode`, `level`. |
| `air_purifier_probe` | Read-only coordinate scan for calibrating another model; never writes. |
| `air_purifier_history` | Query the recorded timeline (`hours`, `bucketMinutes`, `limit`), or record now. |
| `air_purifier_auto` | `get` / `set` / `tick` / `disable` the automatic fan-level controller. |

### Fan level

Level writes go to `siid 11 / piid 1` and only work in **favorite** mode. The plugin refuses
the write in other modes instead of pretending it succeeded. RPM follows 15–20 seconds later;
the tool re-reads after 1.2 s but says so.

The device rate-limits rapid changes (`-4005`). The plugin enforces at least 15 seconds
between level writes and reports the limit instead of retrying in a tight loop.

### Automatic control

The controller uses a deadband design:

- **Deadband** — no action while the error is inside ±`deadband`. The deadband *is* the
  debounce layer; there is no additional "confirm N times" rule.
- **Asymmetric steps** — raise by up to 5 levels, lower by at most 2. Noise is cheap to add
  and expensive to remove.
- **Slope prediction** — if the ten-minute projection reaches the target, do not raise.
- **Steady-state lock** — after two raises without a 5% drop, hold the level.
- **Night cap** — a lower level limit inside a configurable window; crossing midnight works.
- **User takeover** — any mode other than favorite disables the controller.

It is off by default. Start with a dry run:

> Run one purifier control tick with apply=false.

then enable it with `air_purifier_auto` (`enabled: true`) after checking the reason string.

## Data and privacy

Samples and controller state live in `$DSH_HOME/air-purifier/`:

- `samples.jsonl` — one JSON object per sample, appended.
- `auto.json` — controller settings and the last decision.
- `record.json` — recorder switch and interval.
- `setup.json` — LAN address and device id (no token).

The token is stored as a DSH credential. All device traffic stays on the local network.
The plugin never contacts Xiaomi servers.

## Known limitations

- A token is mandatory; the local protocol cannot be read without it.
- The property table is model-specific. Unknown coordinates are never written.
- `filter life` is read-only. Resetting a filter is a separate, irreversible command and is
  intentionally not exposed.
- Background sampling runs only while DSH is running.
- The device stamp is a session counter, not wall-clock time; a lost packet triggers one
  re-handshake and retry, not an immediate failure.

## License

MIT. Not affiliated with Xiaomi. miIO protocol facts are public; this implementation is
original JavaScript and does not vendor GPL code.
