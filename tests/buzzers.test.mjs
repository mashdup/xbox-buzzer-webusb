// Node tests for the Xbox 360 Scene It buzzer link, run with:  node tests/buzzers.test.mjs
import { decodeReport, BuzzerTracker, findInterruptIn, webusbSupported, BuzzerLink, VENDOR_ID, PRODUCT_ID, RELEASE_MS } from '../src/buzzers.js';

const assert = (c, m) => { if (!c) { console.log('FAIL:', m); process.exitCode = 1; } else console.log('ok  :', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// a 32-byte report: pad in byte 2, d-pad/start/back in byte 3, mode/buzz/A/B/X/Y in byte 4
const mk = (pad, d3 = 0, d4 = 0) => {
  const b = new Uint8Array(32);
  b[2] = pad; b[3] = d3; b[4] = d4;
  return b;
};
const key = (o) => Object.keys(o.keys).filter((k) => o.keys[k]).sort().join('+');

// ---- decoder ----
{
  assert(VENDOR_ID === 0x045e && PRODUCT_ID === 0x02a0, 'receiver ids are Microsoft 045e:02a0');
  const r = decodeReport(mk(0, 0, 0x08));
  assert(r && r.pad === 0 && key(r) === 'buzz', 'green pad big button → pad 0 buzz');
  const r2 = decodeReport(mk(1, 0x10, 0));
  assert(r2 && r2.pad === 1 && key(r2) === 'start', 'red pad start bit (byte 3 0x10)');
  assert(key(decodeReport(mk(2, 0x01, 0))) === 'up', 'byte 3 0x01 = up');
  assert(key(decodeReport(mk(2, 0x02, 0))) === 'down', 'byte 3 0x02 = down');
  assert(key(decodeReport(mk(2, 0x04, 0))) === 'left', 'byte 3 0x04 = left');
  assert(key(decodeReport(mk(2, 0x08, 0))) === 'right', 'byte 3 0x08 = right');
  assert(key(decodeReport(mk(2, 0, 0x04))) === 'mode', 'byte 4 0x04 = mode button');
  assert(key(decodeReport(mk(3, 0, 0x10))) === 'a', 'byte 4 0x10 = A');
  assert(key(decodeReport(mk(3, 0, 0x20))) === 'b', 'byte 4 0x20 = B');
  assert(key(decodeReport(mk(3, 0, 0x40))) === 'x', 'byte 4 0x40 = X');
  assert(key(decodeReport(mk(3, 0, 0x80))) === 'y', 'byte 4 0x80 = Y');
  assert(key(decodeReport(mk(1, 0x0C, 0x08))) === 'buzz+left+right', 'combined bits decode together (pad 1)');
  assert(decodeReport(mk(4, 0, 0)) === null, 'pad number 4 is not a valid pad → ignored');
  assert(decodeReport(new Uint8Array(4)) === null, 'short report → ignored');
  assert(decodeReport(null) === null, 'no report → ignored');
}

// ---- tracker: press / repeat / release ----
{
  const t = new BuzzerTracker();
  const press = t.report(mk(1, 0, 0x08), 1000);
  assert(press.length === 1 && press[0].pad === 1 && press[0].key === 'buzz' && press[0].down === true, 'first report → one press edge for red buzz');
  assert(t.report(mk(1, 0, 0x08), 1100).length === 0, 'repeated report while held → no new edges');
  assert(t.tick(1200).length === 0, 'tick before the release timeout → nothing');
  assert(t.tick(1100 + RELEASE_MS - 1).length === 0, 'still held just under ' + RELEASE_MS + ' ms');
  const rel = t.tick(1100 + RELEASE_MS);
  assert(rel.length === 1 && rel[0].pad === 1 && rel[0].key === 'buzz' && rel[0].down === false, 'quiet for ' + RELEASE_MS + ' ms → release');
  assert(t.tick(5000).length === 0, 'release only happens once');

  // two buttons, one let go
  const t2 = new BuzzerTracker();
  const two = t2.report(mk(0, 0, 0x10 | 0x20), 100);
  assert(two.length === 2 && two.map((e) => e.key).sort().join('+') === 'a+b', 'two buttons down → two presses');
  const one = t2.report(mk(0, 0, 0x10), 150);
  assert(one.length === 1 && one[0].key === 'b' && one[0].down === false, 'report without B → B released only');

  // pads are independent
  const t3 = new BuzzerTracker();
  t3.report(mk(0, 0, 0x08), 100);
  t3.report(mk(2, 0, 0x08), 200);
  const r1 = t3.tick(400);   // pad 0 quiet since 100 → released; pad 2 quiet only 200 ms → still held
  assert(r1.length === 1 && r1[0].pad === 0, 'release timers are per pad (green let go, blue still held)');
  const r2 = t3.tick(450);
  assert(r2.length === 1 && r2[0].pad === 2, 'blue releases when its own timer is up');

  // releaseAll on disconnect
  const t4 = new BuzzerTracker();
  t4.report(mk(3, 0, 0x40 | 0x08), 10);
  const all = t4.releaseAll();
  assert(all.length === 2 && all.every((e) => e.down === false && e.pad === 3), 'releaseAll → release events for held buttons');
  assert(t4.tick(99999).length === 0, 'no double release after releaseAll');
}

// ---- endpoint discovery ----
{
  const dev = {
    configurations: [{
      configurationValue: 1,
      interfaces: [{
        interfaceNumber: 3,
        alternates: [{
          alternateSetting: 0,
          endpoints: [
            { endpointNumber: 1, direction: 'out', type: 'interrupt', packetSize: 32 },
            { endpointNumber: 2, direction: 'bulk', type: 'bulk', packetSize: 64 },
            { endpointNumber: 5, direction: 'in', type: 'interrupt', packetSize: 32 },
          ],
        }],
      }],
    }],
  };
  const ep = findInterruptIn(dev);
  assert(ep && ep.interfaceNumber === 3 && ep.endpointNumber === 5 && ep.packetSize === 32, 'findInterruptIn picks the interrupt IN endpoint (interface 3, ep 5)');
  assert(findInterruptIn({ configurations: [] }) === null, 'no endpoints → null');
  assert(webusbSupported() === false, 'no navigator.usb in Node → WebUSB reported unsupported');
}

// ---- BuzzerLink over a fake WebUSB device ----
{
  const device = {
    opened: false, configuration: null, claimed: null,
    configurations: [{
      configurationValue: 1,
      interfaces: [{
        interfaceNumber: 2,
        alternates: [{ alternateSetting: 0, endpoints: [{ endpointNumber: 4, direction: 'in', type: 'interrupt', packetSize: 32 }] }],
      }],
    }],
    async open() { this.opened = true; },
    async selectConfiguration(v) { this.configuration = { configurationValue: v }; },
    async claimInterface(n) { this.claimed = n; },
    async close() { this.opened = false; },
    reports: [mk(1, 0, 0x08), mk(1, 0, 0x08)],
    async transferIn(ep, len) {
      if (ep !== 4 || len !== 32) throw new Error('wrong call ' + ep + '/' + len);
      await sleep(5);
      if (this.reports.length) return { status: 'ok', data: new DataView(this.reports.shift().buffer) };
      throw new Error('device gone');
    },
  };
  const link = new BuzzerLink();
  const evs = []; const states = [];
  link.onEvent = (e) => evs.push(e);
  link.onState = (c) => states.push(c);
  await link.attach(device);
  assert(device.opened && device.claimed === 2 && device.configuration.configurationValue === 1, 'attach opens, selects configuration, claims the interface');
  assert(states[0] === true && link.running, 'link reports connected');
  await sleep(60);
  const downs = evs.filter((e) => e.down);
  const ups = evs.filter((e) => !e.down);
  assert(downs.length === 1 && downs[0].pad === 1 && downs[0].key === 'buzz', 'streamed reports → one press edge');
  assert(ups.some((e) => e.pad === 1 && e.key === 'buzz'), 'silence → synthetic release');
  assert(states[states.length - 1] === false && !link.running, 'stream ending → link reports disconnected');
}
