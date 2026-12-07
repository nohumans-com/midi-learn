// Endless encoders, 14-bit CC and NRPN: the decoding that needs no session. `npm test`.
import { describe, expect, it, vi } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

globalThis.Luna = Luna;
await import('../logic.js');
const logic = globalThis.AddOnLogic;

const cc = (n, v, ch = 1) => logic.parseMidi([0xb0 | (ch - 1), n, v]);
const decode = () => {
  const mapper = { hires: new Map() };
  return (msg) => logic.Mapper.prototype.decode.call(mapper, msg, 'dev');
};

describe('relative encoders', () => {
  it('reads clicks in the three encodings', () => {
    expect([1, 3, 127, 126, 64, 0].map((v) => logic.relativeDelta('twos', v))).toEqual([1, 3, -1, -2, 0, 0]);
    expect([1, 3, 65, 66, 64].map((v) => logic.relativeDelta('signmag', v))).toEqual([1, 3, -1, -2, 0]);
    expect([65, 66, 63, 62, 64].map((v) => logic.relativeDelta('offset', v))).toEqual([1, 2, -1, -2, 0]);
  });
  it('guesses the encoding from a first click, when it can', () => {
    expect([127, 1, 65, 63, 90].map((v) => logic.guessEncoding(v))).toEqual(['twos', 'twos', 'signmag', 'offset', undefined]);
  });
});

describe('14-bit CC and NRPN', () => {
  it('joins an MSB/LSB pair when either half arrives', () => {
    const d = decode();
    expect(d(cc(1, 64))).toEqual([expect.objectContaining({ type: 'cc14', number: 1, raw: 64 << 7 })]);
    expect(d(cc(33, 5))).toEqual([expect.objectContaining({ type: 'cc14', number: 1, raw: (64 << 7) | 5 })]);
    expect(d(cc(34, 5))).toEqual([]); // no MSB for CC 2 yet
  });
  it('keeps channels apart', () => {
    const d = decode();
    d(cc(1, 100, 1));
    expect(d(cc(33, 0, 2))).toEqual([]);
  });
  it('makes an NRPN from the parameter select and the data entry, never from an RPN', () => {
    const d = decode();
    d(cc(99, 1));
    d(cc(98, 2));
    expect(d(cc(6, 3)).filter((m) => m.type === 'nrpn')).toEqual([expect.objectContaining({ number: 130, raw: 3 << 7 })]);
    expect(d(cc(38, 9)).filter((m) => m.type === 'nrpn')).toEqual([expect.objectContaining({ number: 130, raw: (3 << 7) | 9 })]);
    d(cc(101, 0));
    d(cc(100, 0));
    expect(d(cc(6, 3)).filter((m) => m.type === 'nrpn')).toEqual([]);
  });
  it('types sources in, and labels them', () => {
    expect(logic.manualSource({ type: 'nrpn', number: '1/2' })).toEqual({ device: null, type: 'nrpn', channel: null, number: 130 });
    expect(logic.manualSource({ type: 'nrpn', number: '128/0' })).toBeUndefined();
    expect(logic.manualSource({ type: 'nrpn', number: 16384 })).toBeUndefined();
    expect(logic.manualSource({ type: 'cc14', number: 31 }).number).toBe(31);
    expect(logic.manualSource({ type: 'cc14', number: 32 })).toBeUndefined();
    expect(logic.sourceLabel({ type: 'cc14', number: 1 })).toBe('CC 1+33 (14-bit)');
    expect(logic.sourceLabel({ type: 'nrpn', number: 130 })).toBe('NRPN 1/2');
  });
});

describe('poly pressure and pitch-bend encoders', () => {
  it('parses poly pressure as a button that is down while its value is above 0', () => {
    expect(logic.parseMidi([0xa0, 6, 1])).toEqual({ type: 'polyat', channel: 1, number: 6, value: 1 / 127, raw: 1, on: true });
    expect(logic.parseMidi([0xa1, 6, 0])).toMatchObject({ type: 'polyat', channel: 2, on: false });
    expect(logic.buttonLevel(logic.parseMidi([0xa0, 6, 1]))).toBe(1);
    expect(logic.buttonLevel(logic.parseMidi([0x90, 36, 20]))).toBe(1); // a soft pad hit is still a press
    expect(logic.buttonLevel(logic.parseMidi([0x80, 36, 0]))).toBe(0);
    expect(logic.buttonLevel(cc(1, 127))).toBe(1);
  });
  it('reads a pitch-bend encoder one click at a time, whichever byte carries it', () => {
    expect([1, 127 << 7, 16383, 128, 8192, 0, 8191, 8193].map((v) => logic.relativeDelta('pitch', v))).toEqual([1, -1, -1, 1, 0, 0, 1, -1]);
  });
  it('types and labels poly pressure', () => {
    expect(logic.manualSource({ type: 'polyat', number: '18' })).toEqual({ device: null, type: 'polyat', channel: null, number: 18 });
    expect(logic.sourceLabel({ type: 'polyat', number: 18 })).toBe('Pressure 18');
  });
  it('makes the feedback each kind of source needs', () => {
    expect(logic.feedbackBytes({ type: 'polyat', number: 18 }, 0, 127)).toEqual([[0xa0, 18, 127]]);
    expect(logic.feedbackBytes({ type: 'polyat', number: 18 }, 0, 0)).toEqual([[0xa0, 18, 0]]);
    expect(logic.feedbackBytes({ type: 'cc14', number: 0 }, 0, (100 << 7) | 5)).toEqual([[0xb0, 0, 100], [0xb0, 32, 5]]);
    expect(logic.feedbackBytes({ type: 'pitch', number: 0 }, 0, 64)).toEqual([]);
  });
});

describe('FaderPort (classic) profile', () => {
  it('knows the classic FaderPort by name, and not the later ones', () => {
    for (const name of ['FaderPort', 'PreSonus FaderPort', 'FaderPort (2)', 'Faderport Port 1']) expect(logic.profileFor(name)?.id).toBe('faderport');
    for (const name of ['PreSonus FP2', 'PreSonus FP8', 'FaderPort 8', 'FaderPort16', 'Roto-Control', undefined]) expect(logic.profileFor(name)).toBeUndefined();
  });
  it('names its buttons, fader and pan knob, and lights a button on its LED number', () => {
    const fp = logic.profileFor('FaderPort');
    expect(logic.sourceLabel({ device: 'FaderPort', type: 'polyat', number: 6 })).toBe('FP · Play');
    expect(logic.sourceLabel({ device: 'FaderPort', type: 'cc14', number: 0 })).toBe('FP · Fader');
    expect(logic.sourceLabel({ device: 'FaderPort', type: 'pitch', number: 0 })).toBe('FP · Pan');
    expect(logic.feedbackBytes({ type: 'polyat', number: 18 }, 0, 127, fp)).toEqual([[0xa0, fp.buttons[18].led, fp.ledOn]]);
    expect(fp.init).toEqual([[0x91, 0x00, 0x64]]);
  });
});

describe('one page owns MIDI (panel and window both loaded)', () => {
  // A BroadcastChannel stand-in: what one page posts, every other page on the bus hears.
  const bus = () => {
    const pages = [];
    return {
      join() {
        const ch = { onmessage: null, postMessage: (data) => pages.filter((p) => p !== ch).forEach((p) => p.onmessage?.({ data })) };
        pages.push(ch);
        return ch;
      },
    };
  };
  let t;
  const clock = () => t;

  it('the newer page takes MIDI and the older one stands by', () => {
    t = 1000;
    const b = bus();
    const changes = [];
    const panel = new logic.Ownership({ channel: b.join(), id: 'panel', now: clock, onChange: (o) => changes.push(o) });
    expect(panel.owner).toBe(true);
    t = 2000;
    const win = new logic.Ownership({ channel: b.join(), id: 'win', now: clock });
    expect(win.owner).toBe(true);
    expect(panel.owner).toBe(false);
    expect(changes).toEqual([false]);
    // Beats keep it that way.
    t = 4000;
    panel.beat();
    win.beat();
    expect([panel.owner, win.owner]).toEqual([false, true]);
  });

  it('a standby page takes over when the owner leaves or goes quiet', () => {
    t = 0;
    const b = bus();
    const a = new logic.Ownership({ channel: b.join(), id: 'a', now: clock });
    t = 10;
    const c = new logic.Ownership({ channel: b.join(), id: 'c', now: clock });
    expect(a.owner).toBe(false);
    c.leave();
    expect(a.owner).toBe(true);

    t = 100;
    const d = new logic.Ownership({ channel: b.join(), id: 'd', now: clock });
    expect(a.owner).toBe(false);
    // d is unloaded without a word: a takes over once d has been silent for staleMs.
    d.channel.onmessage = null;
    d.say = () => {};
    t = 100 + a.staleMs - 1;
    a.beat();
    expect(a.owner).toBe(false);
    t = 100 + a.staleMs + 1;
    a.beat();
    expect(a.owner).toBe(true);
  });

  it('"Use this one" moves MIDI to the page that asks', () => {
    t = 500;
    const b = bus();
    const a = new logic.Ownership({ channel: b.join(), id: 'a', now: clock });
    const c = new logic.Ownership({ channel: b.join(), id: 'c', now: clock }); // same start: the id breaks the tie
    expect([a.owner, c.owner]).toEqual([false, true]);
    a.claim();
    expect([a.owner, c.owner]).toEqual([true, false]);
  });

  it('owns MIDI on its own when there is no channel', () => {
    const solo = new logic.Ownership({});
    solo.beat();
    expect(solo.owner).toBe(true);
  });
});

describe('settings kept in LUNA preferences (survive an Add On update)', () => {
  // A preference context as LUNA keeps it: JSON in, JSON out, counted writes.
  const lunaPrefs = (initial) => {
    const file = new Map(initial ? [['store', JSON.stringify(initial)]] : []);
    return {
      file,
      writes: 0,
      get: async (k) => (file.has(k) ? JSON.parse(file.get(k)) : undefined),
      async set(k, v) {
        this.writes++;
        file.set(k, JSON.stringify(v));
      },
    };
  };
  const tpl = [{ name: 'Keylab', globals: [{ id: 'g1' }] }];

  it('first run: copies what this page had into LUNA', async () => {
    const local = logic.memoryStore();
    local.set('midilearn.templates', tpl);
    local.set('midilearn.globals', [{ id: 'g1' }]);
    local.set('other.thing', 1);
    const context = lunaPrefs();
    const store = new logic.SharedStore({ local, context });
    expect(await store.load()).toEqual([]);
    expect(JSON.parse(context.file.get('store'))).toEqual({ 'midilearn.templates': tpl, 'midilearn.globals': [{ id: 'g1' }] });
  });

  it('after an update (empty localStorage): LUNA puts everything back', async () => {
    const local = logic.memoryStore();
    const store = new logic.SharedStore({ local, context: lunaPrefs({ 'midilearn.templates': tpl, 'midilearn.prefs': { device: 'FaderPort' } }) });
    expect(store.get('midilearn.templates')).toBeUndefined();
    expect((await store.load()).sort()).toEqual(['midilearn.prefs', 'midilearn.templates']);
    expect(store.get('midilearn.templates')).toEqual(tpl);
    expect(local.get('midilearn.prefs')).toEqual({ device: 'FaderPort' }); // mirrored back
  });

  it('LUNA wins over a stale localStorage, and a mapper sees the restored templates', async () => {
    const local = logic.memoryStore();
    local.set('midilearn.templates', []);
    const store = new logic.SharedStore({ local, context: lunaPrefs({ 'midilearn.templates': tpl }) });
    await store.load();
    const m = new logic.Mapper({}, { storage: store });
    expect(m.templates().map((t) => t.name)).toEqual(['Keylab']);
  });

  it('a burst of writes is one write to LUNA, and reads never alias stored values', async () => {
    vi.useFakeTimers();
    try {
      const context = lunaPrefs({});
      const store = new logic.SharedStore({ local: logic.memoryStore(), context, delayMs: 200 });
      await store.load();
      const list = [{ id: 'a' }];
      store.set('midilearn.globals', list);
      list.push({ id: 'b' });
      store.set('midilearn.focus', []);
      expect(store.get('midilearn.globals')).toEqual([{ id: 'a' }]);
      expect(context.writes).toBe(0);
      await vi.advanceTimersByTimeAsync(250);
      expect(context.writes).toBe(1);
      expect(JSON.parse(context.file.get('store'))).toEqual({ 'midilearn.globals': [{ id: 'a' }], 'midilearn.focus': [] });
    } finally {
      vi.useRealTimers();
    }
  });

  it('round-trips through the SDK to LUNA (MockEngine), as a fresh install would read it', async () => {
    const engine = new Luna.MockEngine();
    const luna = await Luna.connect({ port_: engine.port() });
    const a = new logic.SharedStore({ local: logic.memoryStore(), context: luna.preferences.context('com.uaudio.midi-learn') });
    await a.load();
    a.set('midilearn.templates', tpl);
    await a.flush();
    const b = new logic.SharedStore({ local: logic.memoryStore(), context: luna.preferences.context('com.uaudio.midi-learn') });
    expect(await b.load()).toEqual(['midilearn.templates']);
    expect(b.get('midilearn.templates')).toEqual(tpl);
  });

  it('a LUNA without preferences, or one that never answers, leaves localStorage in charge', async () => {
    const local = logic.memoryStore();
    local.set('midilearn.globals', [{ id: 'g' }]);
    const failing = new logic.SharedStore({ local, context: { get: () => Promise.reject(new Error('unknown path')), set: vi.fn() } });
    expect(await failing.load()).toEqual([]);
    expect(failing.loaded).toBe(false);
    failing.set('midilearn.globals', []);
    expect(local.get('midilearn.globals')).toEqual([]);
    expect(failing.context.set).not.toHaveBeenCalled();

    const silent = new logic.SharedStore({ local, context: { get: () => new Promise(() => {}), set: vi.fn() } });
    expect(await silent.load({ timeoutMs: 20 })).toEqual([]);
    expect(silent.loaded).toBe(false);
  });
});
