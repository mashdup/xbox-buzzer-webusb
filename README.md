# Scene It buzzers — WebUSB

**Try the tester online:** <https://mashdup.github.io/xbox-buzzer-webusb/> (Chrome/Edge — after the one-time
[WinUSB driver step](#windows-tested-windows-1011--chrome)).

Use the **Xbox 360 "Scene It?" Big Button Pad** wireless IR buzzers (four handsets + the USB IR receiver
dongle) in any web page or browser game — no native app, no SDK, no install: just WebUSB in Chrome or Edge.

The buzzers are great quiz-show buttons: a big buzzer on each handset plus four small answer buttons. This
repo is the missing piece that lets a web page read them.

```
┌───────────────────────────────┐        ┌───────────────────────────┐
│ 4 IR buzzers                  │  IR    │ USB IR receiver dongle    │      ┌──────────────────────┐
│ green · red · blue · yellow   │ ─────▶ │ Microsoft 045e:02a0       │ ───▶ │ your page (WebUSB)   │
└───────────────────────────────┘        └───────────────────────────┘      └──────────────────────┘
```

## What's in here

| File | What it is |
|---|---|
| `src/buzzers.js` | The library — a dependency-free ES module (~200 lines). Connects to the receiver with WebUSB, decodes all four buzzers, emits `{ pad, key, down }` events. |
| `demo.html` | A one-file tester: open it in Chrome, click **Connect buzzers**, press buttons and watch the reports. Works straight from disk (also fine over HTTPS / localhost). |
| `demo.template.html` + `scripts/build_demo.py` | The template for `demo.html` and the little script that inlines `src/buzzers.js` into it. |
| `tests/buzzers.test.mjs` | Node tests for the decoder, the repeat/release timing and the WebUSB plumbing (`node tests/buzzers.test.mjs` or `npm test`). |

## What you need

- The **Xbox 360 Scene It Big Button Pads**: four wireless buzzers **and the IR receiver dongle** (a small
  white dome on a USB cable). The buzzers alone can't be read — the receiver is the USB device.
  (Sold as "Scene It? Lights, Camera, Action" / "Scene It? Box Office Smash" bundles on Xbox 360.)
- A desktop computer with **Chrome or Edge** (WebUSB is not available in Firefox or Safari).
- The page must be a secure context: **HTTPS**, **localhost**, or a local `file://` page (like `demo.html`).

## Quick start

1. Plug the IR receiver dongle into a USB port.
2. **Windows only:** install the WinUSB driver for it once — see below. (It takes a minute.)
3. Open **`demo.html`** in Chrome (or the hosted copy at <https://mashdup.github.io/xbox-buzzer-webusb/>).
4. Click **Connect buzzers** and pick the receiver in the browser's chooser (it shows up as
   *Xbox 360 Big Button IR Controller* or similar).
5. Press the big button on each buzzer — its row lights up, shows the raw report in hex and which buttons
   are down.

If rows stay on "no packets yet", see [Troubleshooting](#troubleshooting).

## Setting up the driver

### Windows (tested: Windows 10/11 + Chrome)

The receiver is a **vendor-specific USB device** (`VID 045E`, `PID 02A0`) — not HID, not an Xbox controller.
Windows has no driver for it, so Chrome won't list it until a generic driver is bound to it. The standard fix
is **WinUSB** via [Zadig](https://zadig.akeo.ie):

1. Plug in the receiver.
2. Download and run **Zadig** (no install needed).
3. Menu **Options → List All Devices**.
4. In the big dropdown pick the receiver: **Xbox 360 Big Button IR Controller**, USB ID `045E 02A0`.
   (Make sure it's the receiver, not some other USB device.)
5. The target driver box (right of the green arrow) should say **WinUSB**. Click **Install Driver** (or
   **Replace Driver**). Accept the Windows "can't verify the publisher" prompt if one appears.
6. Done — Device Manager now shows it under **Universal Serial Bus devices** without a warning, and Chrome
   lists it. You only do this once.

To undo it later: run Zadig again and choose *Uninstall Driver*.

> No test mode or disabled driver-signature enforcement is needed for the WinUSB route.
> (Another option is [sverrirs/XboxBigButton](https://github.com/sverrirs/XboxBigButton)'s custom WinUSB
> package, but its installer is unsigned and needs driver-signature tricks on Windows 8+ — not recommended.)

### Linux (untested — feedback welcome)

Chrome needs permission to open the USB device. Add a udev rule:

```sh
# /etc/udev/rules.d/99-scene-it-buzzers.rules
SUBSYSTEM=="usb", ATTR{idVendor}=="045e", ATTR{idProduct}=="02a0", TAG+="uaccess"
```

```sh
sudo udevadm control --reload-rules && sudo udevadm trigger
```

Then replug the dongle. (Chrome uses udev permissions directly; no kernel module is needed for the WebUSB
route.)

### macOS

There's no driver for the receiver on macOS, but WebUSB talks to USB devices directly and may still be able
to claim it. We haven't tested it — if you do, please say how it went. (For a native route there is none:
the Linux module doesn't build on macOS.)

## Using the library in your own page

```html
<button id="connect">Connect buzzers</button>
<script type="module">
  import { BuzzerLink } from './src/buzzers.js';

  const buzzers = new BuzzerLink();

  // every press / release on every buzzer
  buzzers.onEvent = ({ pad, key, down }) => {
    if (!down) return;
    // pad: 0 green · 1 red · 2 blue · 3 yellow
    // key: 'buzz' (big button) · 'a' 'b' 'x' 'y' (the 4 small buttons) · 'up' 'down' 'left' 'right' · 'start' 'back' 'mode'
    console.log('buzzer', pad, 'pressed', key);
  };

  // connection state
  buzzers.onState = (connected) => console.log(connected ? 'buzzers connected' : 'buzzers lost');

  // optional: see every raw report (Uint8Array, 32 bytes) — handy for diagnostics
  buzzers.onRaw = (bytes) => {};

  // connect() must be called from a user gesture (a click) — Chrome shows the device chooser
  document.querySelector('#connect').addEventListener('click', async () => {
    if (buzzers.running) await buzzers.disconnect();
    else await buzzers.connect();
  });
</script>
```

Then map the events however your game likes — for example:

```js
buzzers.onEvent = ({ pad, key, down }) => {
  if (!down) return;
  if (key === 'buzz') buzzIn(pad);                       // big buzzer button
  else if (key === 'a') answer(pad, 0);                  // top small button = A
  else if (key === 'b') answer(pad, 1);                  // 2nd = B
  else if (key === 'x') answer(pad, 2);                  // 3rd = C
  else if (key === 'y') answer(pad, 3);                  // bottom = D
};
```

### API

| Export | Description |
|---|---|
| `BuzzerLink` | The WebUSB connection. `connect()` (user gesture required — shows the chooser), `attach(device)` (use an already-chosen `USBDevice`), `disconnect()`, `running`, `tracker`, `onEvent`, `onState`, `onRaw`. |
| `BuzzerTracker` | Pure state machine turning the repeated reports into press/release edges: `report(bytes, now)`, `tick(now)`, `releaseAll()`, `reset()`. Use it if you feed bytes yourself. |
| `decodeReport(bytes)` | Decode one report into `{ pad, keys }` — or `null` if the bytes aren't a buzzer report. |
| `findInterruptIn(device)` | Finds the receiver's interrupt-IN endpoint in a `USBDevice`'s configurations. |
| `webusbSupported()` | `true` when `navigator.usb.requestDevice` exists (Chrome/Edge). |
| `VENDOR_ID`, `PRODUCT_ID`, `PAD_COLOURS`, `PACKET_SIZE`, `RELEASE_MS` | Constants: `0x045e`, `0x02a0`, `['green','red','blue','yellow']`, `32`, `250`. |

`BuzzerLink` events:

- `onEvent({ pad, key, down })` — `down: true` on press, `false` on release. `pad` 0–3; `key` one of
  `buzz`, `a`, `b`, `x`, `y`, `up`, `down`, `left`, `right`, `start`, `back`, `mode`.
- `onState(connected)` — `true` when attached and streaming, `false` when the device is unplugged or closed.
- `onRaw(bytes)` — every 32-byte report before decoding (great for a diagnostics overlay).

Chrome requires `requestDevice()` to be called from a user gesture, so wire `connect()` to a button click.

## The handsets

Four handsets, colour-coded — the colour is also the pad number in every report:

| Pad | Colour |
|---|---|
| 0 | green |
| 1 | red |
| 2 | blue |
| 3 | yellow |

Each handset has:

- a **big buzzer button** at the top → key `buzz`
- a vertical column of **four small buttons**, top to bottom **green, red, blue, yellow** → keys `a`, `b`, `x`,
  `y` respectively (the Xbox face-button colours: A=green, B=red, X=blue, Y=yellow)

There is no real D-pad on the Scene It handsets, though the report format has bits for one (`up`, `down`,
`left`, `right`) plus `start`, `back` and `mode`; the library reports those keys if a device ever sends them.

How you *use* the four small buttons is up to your game — as answer buttons A–D, or as arrow keys
(top = up, 2nd = left, 3rd = right, bottom = down).

## The protocol

Every report is a 32-byte interrupt-IN packet:

| Bytes | Meaning |
|---|---|
| `data[2]` | pad number `0`–`3` (green, red, blue, yellow) |
| `data[3]` | bit flags: `0x01` up · `0x02` down · `0x04` left · `0x08` right · `0x10` start · `0x20` back |
| `data[4]` | bit flags: `0x04` mode · **`0x08` big buzzer** · `0x10` A (green) · `0x20` B (red) · `0x40` X (blue) · `0x80` Y (yellow) |

Reports **repeat while a button is held** (CIR-style) and there is never a "nothing pressed" report — a
release is silence. `BuzzerTracker` treats a pad as released after **250 ms** with no report for it
(`RELEASE_MS`).

The packet layout was worked out by the Xbox 360 Big Button Pad community, from the
[micolous/xbox360bb](https://github.com/micolous/xbox360bb) Linux driver source — thanks to them.

## Troubleshooting

| Symptom | Likely fix |
|---|---|
| Chrome's chooser says **no device** / doesn't list the receiver | Windows: the WinUSB driver isn't bound yet — redo the Zadig steps. Check Device Manager for a device with a warning, and `chrome://usb-internals` → Devices to see if it's there. |
| *"Could not open it: …"* | Another tab or program has the receiver open, or the driver binding is broken. Close other tabs, replug, try again. On Linux: check the udev rule. |
| Connected, but a row stays **no packets yet** | The IR link — point the buzzer at the receiver dome (small window), from a few metres, no obstacles, out of bright sunlight; check batteries (use the other handsets to compare). |
| Rows light up but the **wrong colour/keys** | Tell us (issue) which pad row and key names show for each physical button; your unit may differ from ours (e.g. the small-button bit order). |
| *"WebUSB is not available in this browser"* | Use Chrome or Edge on desktop. Firefox and Safari don't have WebUSB. |
| `requestDevice` throws *"must be handling a user gesture"* | Call `connect()` from a click/tap handler. |

Diagnostics tips: `chrome://device-log` shows USB connect/errors, `chrome://usb-internals` shows the
receiver and its endpoints, and `demo.html` (or any page using `onRaw`) shows the raw report bytes.

## FAQ

**Which remotes work?** The Xbox 360 Scene It Big Button Pads (the wireless IR ones, with the USB receiver
dongle). They were bundled with *Scene It? Lights, Camera, Action* and *Scene It? Box Office Smash*. The
PS2/PS3/PS4 Buzz! buzzers are a different (wired / HID) thing — not this.

**Does the dongle work with anything else?** No — the receiver only understands these buzzers; it isn't a
general-purpose IR receiver.

**I only have the buzzers (no receiver dongle).** You need the dongle; it's the USB device everything talks
to. Bundles/strays with both show up second-hand (make sure the listing includes "IR receiver").

**Can I use several buzzers at once?** Yes — that's the point. One receiver talks to all four handsets, and
every report carries its pad number.

**Does it work over `file://`?** Yes, Chrome treats local files as a secure context — that's why `demo.html`
works double-clicked. WebUSB just needs a user gesture for the chooser.

**Other platforms without a browser?** There are native projects: Linux kernel driver
[micolous/xbox360bb](https://github.com/micolous/xbox360bb), userspace Rust
[anor3n/xbox360bb](https://github.com/anor3n/xbox360bb), Windows C#
[sverrirs/XboxBigButton](https://github.com/sverrirs/XboxBigButton).

## Credits & licence

- Protocol & Linux driver: [micolous/xbox360bb](https://github.com/micolous/xbox360bb) (GPLv2+)
- Rust userspace library: [anor3n/xbox360bb](https://github.com/anor3n/xbox360bb)
- Windows library: [sverrirs/XboxBigButton](https://github.com/sverrirs/XboxBigButton)
- This JavaScript / WebUSB library: original work, [MIT](LICENSE).

Not affiliated with Microsoft or the Scene It? brand.
