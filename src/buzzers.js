// Xbox 360 "Scene It" Big Button Pad IR receivers, read straight from the browser via WebUSB.
//
// The receiver dongle is Microsoft 045e:02a0 — a vendor-specific USB device (NOT HID, not an
// Xbox 360 controller), so Windows has no driver for it until the WinUSB driver is bound to it
// (one-time, with Zadig: https://zadig.akeo.ie). With WinUSB in place, Chrome/Edge's WebUSB can
// claim the interface and read the interrupt IN endpoint directly — no helper app needed.
//
// Wire protocol (from micolous/xbox360bb, drivers/input/joystick/xbox360bb.c):
//   reports are 32-byte interrupt IN reads. Reports REPEAT while a button is held (CIR-style),
//   and there is never a report saying "nothing is pressed" — a release is silence.
//     data[2] = pad number 0..3 — 0 green, 1 red, 2 blue, 3 yellow
//     data[3] bits: 0x01 up, 0x02 down, 0x04 left, 0x08 right, 0x10 start, 0x20 back
//     data[4] bits: 0x04 mode (Xbox), 0x08 big buzzer button, 0x10 A, 0x20 B, 0x40 X, 0x80 Y

export const VENDOR_ID = 0x045e;
export const PRODUCT_ID = 0x02a0;
export const PAD_COLOURS = ['green', 'red', 'blue', 'yellow'];
export const PACKET_SIZE = 32;
export const RELEASE_MS = 250;   // a pad that has been silent this long has let go of its buttons

// [key, byte index, bit]
const BITS = [
  ['up', 3, 0x01],
  ['down', 3, 0x02],
  ['left', 3, 0x04],
  ['right', 3, 0x08],
  ['start', 3, 0x10],
  ['back', 3, 0x20],
  ['mode', 4, 0x04],
  ['buzz', 4, 0x08],
  ['a', 4, 0x10],
  ['b', 4, 0x20],
  ['x', 4, 0x40],
  ['y', 4, 0x80],
];
const KEY_NAMES = BITS.map((b) => b[0]);

// Decode one report into { pad, keys } — or null if it isn't a buzzer report.
export function decodeReport(bytes) {
  if (!bytes || bytes.length < 5) return null;
  const pad = bytes[2];
  if (pad > 3) return null;
  const keys = {};
  for (const [name, idx, bit] of BITS) keys[name] = (bytes[idx] & bit) !== 0;
  return { pad, keys };
}

// Turns the repeated-state report stream into press / release edges.
export class BuzzerTracker {
  constructor() {
    this.pads = [0, 1, 2, 3].map(() => ({ down: new Set(), last: -1 }));
  }

  // Feed one report; returns [{ pad, key, down }] for keys that changed since the last report.
  report(bytes, now) {
    const r = decodeReport(bytes);
    if (!r) return [];
    const p = this.pads[r.pad];
    p.last = now;
    const out = [];
    for (const name of KEY_NAMES) {
      const isDown = r.keys[name];
      const wasDown = p.down.has(name);
      if (isDown && !wasDown) { p.down.add(name); out.push({ pad: r.pad, key: name, down: true }); }
      else if (!isDown && wasDown) { p.down.delete(name); out.push({ pad: r.pad, key: name, down: false }); }
    }
    return out;
  }

  // Call regularly: pads that have gone quiet for RELEASE_MS have let go of their buttons.
  tick(now) {
    const out = [];
    for (let i = 0; i < this.pads.length; i++) {
      const p = this.pads[i];
      if (p.down.size && p.last >= 0 && now - p.last >= RELEASE_MS) {
        for (const key of p.down) out.push({ pad: i, key, down: false });
        p.down.clear();
      }
    }
    return out;
  }

  // Release everything currently held (used when the receiver is unplugged / disconnected).
  releaseAll() {
    const out = [];
    for (let i = 0; i < this.pads.length; i++) {
      const p = this.pads[i];
      for (const key of p.down) out.push({ pad: i, key, down: false });
      p.down.clear();
      p.last = -1;
    }
    return out;
  }

  reset() { this.releaseAll(); }
}

export function webusbSupported() {
  return typeof navigator !== 'undefined' && !!(navigator.usb && navigator.usb.requestDevice);
}

// Find the receiver's interrupt IN endpoint (it lives on a vendor-specific interface).
export function findInterruptIn(device) {
  const configs = (device && device.configurations) || [];
  for (const cfg of configs) {
    for (const iface of cfg.interfaces || []) {
      for (const alt of iface.alternates || []) {
        for (const ep of alt.endpoints || []) {
          if (ep.type === 'interrupt' && ep.direction === 'in') {
            return {
              configurationValue: cfg.configurationValue,
              interfaceNumber: iface.interfaceNumber,
              alternateSetting: alt.alternateSetting || 0,
              endpointNumber: ep.endpointNumber,
              packetSize: ep.packetSize || PACKET_SIZE,
            };
          }
        }
      }
    }
  }
  return null;
}

// Owns the USB connection and pumps reports through a BuzzerTracker.
export class BuzzerLink {
  constructor() {
    this.device = null;
    this.ep = null;
    this.running = false;
    this.tracker = new BuzzerTracker();
    this.onEvent = null;   // ({ pad, key, down }) => void
    this.onState = null;   // (connected: boolean) => void
    this.onRaw = null;     // (bytes: Uint8Array) => void — every report, before decoding (diagnostics)
    this._timer = null;
  }

  // Must be called from a user gesture (a click) — Chrome shows the device chooser.
  async connect() {
    if (!webusbSupported()) throw new Error('WebUSB is not available in this browser (use Chrome or Edge)');
    const device = await navigator.usb.requestDevice({
      filters: [{ vendorId: VENDOR_ID, productId: PRODUCT_ID }],
    });
    await this.attach(device);
    return device;
  }

  async attach(device) {
    if (!device.opened) await device.open();
    try {
      const ep = findInterruptIn(device);
      if (!ep) throw new Error('No interrupt IN endpoint on this USB device');
      if (!device.configuration || device.configuration.configurationValue !== ep.configurationValue) {
        await device.selectConfiguration(ep.configurationValue);
      }
      await device.claimInterface(ep.interfaceNumber);
      if (ep.alternateSetting) {
        try { await device.selectAlternateInterface(ep.interfaceNumber, ep.alternateSetting); } catch (e) { /* alt 0 is fine */ }
      }
      this.device = device;
      this.ep = ep;
      this.running = true;
      this.tracker.reset();
      this._timer = setInterval(() => this._flush(), 60);
      if (this.onState) this.onState(true);
      this._loop();
    } catch (err) {
      try { await device.close(); } catch (e) { /* ignore */ }
      throw err;
    }
  }

  _emit(events) {
    for (const ev of events) if (this.onEvent) this.onEvent(ev);
  }

  _flush() {
    this._emit(this.tracker.tick(performance.now()));
  }

  async _loop() {
    while (this.running && this.device && this.ep) {
      let result;
      try {
        result = await this.device.transferIn(this.ep.endpointNumber, PACKET_SIZE);
      } catch (err) {
        break;                       // unplugged / device gone
      }
      if (!this.running) break;
      const data = result && result.data;
      if (result && result.status === 'ok' && data) {
        const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        if (this.onRaw) this.onRaw(bytes);
        this._emit(this.tracker.report(bytes, performance.now()));
      }
    }
    if (this.running) this._lost();
  }

  _lost() {
    this.running = false;
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
    this._emit(this.tracker.releaseAll());
    const d = this.device;
    this.device = null;
    if (d) { try { d.close(); } catch (e) { /* ignore */ } }
    if (this.onState) this.onState(false);
  }

  async disconnect() {
    const was = this.running;
    this.running = false;
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
    this._emit(this.tracker.releaseAll());
    const d = this.device;
    this.device = null;
    if (d) { try { await d.close(); } catch (e) { /* ignore */ } }
    if (was && this.onState) this.onState(false);
  }
}

// --- Score keeping helpers (added for party mode) ---

// Tracks per-pad scores for quizzes/parties.
export class ScoreKeeper {
  constructor(numPads = 4) {
    this.scores = new Array(numPads).fill(0);
  }

  // Award a point to a pad, returns the new score.
  point(pad) {
    this.scores[pad] += 1;
    return this.scores[pad];
  }

  // Index of the leading pad (first pad wins ties).
  leader() {
    let best = 0;
    for (let i = 1; i <= this.scores.length; i++) {
      if (this.scores[i] > this.scores[best]) best = i;
    }
    return best;
  }

  total() {
    return this.scores.reduce((a, b) => a + b, 0);
  }
}

// Human-readable label for a key event, e.g. for on-screen announcements.
export function keyLabel(key) {
  const idx = KEY_NAMES.indexOf(key);
  return `Player button ${idx + 1}`;
}
