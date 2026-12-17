import test from "node:test";
import assert from "node:assert/strict";
import { Batcher, BoundedSet, RateLimiter, contactOf, isIgnoredChat, readContent, typingDelay } from "../src/lib.mjs";

/** Jam & timer palsu supaya tes tidak benar-benar menunggu. */
function fakeClock() {
  let t = 0;
  let timers = [];
  return {
    now: () => t,
    setTimer: (fn, ms) => {
      const h = { at: t + ms, fn };
      timers.push(h);
      return h;
    },
    clearTimer: (h) => (timers = timers.filter((x) => x !== h)),
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((x) => x !== due);
        t = due.at;
        await due.fn();
      }
      t = end;
    },
  };
}

test("pesan beruntun digabung jadi satu gelombang", async () => {
  const clock = fakeClock();
  const flushed = [];
  const b = new Batcher({ waitMs: 7000, maxWaitMs: 25000, onFlush: async (k, items) => flushed.push([k, items.map((i) => i.text)]), ...clock });
  b.add("a", { text: "halo" }, {});
  await clock.advance(3000);
  b.add("a", { text: "kak" }, {});
  await clock.advance(3000);
  b.add("a", { text: "harga berapa?" }, {});
  await clock.advance(6999);
  assert.equal(flushed.length, 0);
  await clock.advance(1);
  assert.deepEqual(flushed, [["a", ["halo", "kak", "harga berapa?"]]]);
});

test("gelombang tidak ditahan lebih dari batas maksimal", async () => {
  const clock = fakeClock();
  const flushed = [];
  const b = new Batcher({ waitMs: 7000, maxWaitMs: 15000, onFlush: async (_k, items) => flushed.push(items.length), ...clock });
  for (let i = 0; i < 10; i++) {
    b.add("a", { text: String(i) }, {});
    await clock.advance(2000);
  }
  assert.ok(flushed.length >= 1);
  assert.equal(flushed[0], 8); // pesan 0..7 masuk sebelum 15 dtk
});

test("pesan yang masuk saat menunggu jawaban dikirim setelahnya, berurutan", async () => {
  const clock = fakeClock();
  const order = [];
  let release;
  const b = new Batcher({
    waitMs: 1000,
    maxWaitMs: 5000,
    onFlush: async (_k, items) => {
      order.push(items.map((i) => i.text).join("+"));
      if (order.length === 1) await new Promise((r) => (release = r));
    },
    ...clock,
  });
  b.add("a", { text: "1" }, {});
  const first = clock.advance(1000); // gelombang 1 mulai & menunggu
  await new Promise((r) => setImmediate(r));
  b.add("a", { text: "2" }, {});
  release();
  await first;
  await clock.advance(1000);
  assert.deepEqual(order, ["1", "2"]);
});

test("drop membuang antrean (admin sudah membalas)", async () => {
  const clock = fakeClock();
  let called = false;
  const b = new Batcher({ waitMs: 1000, maxWaitMs: 5000, onFlush: async () => (called = true), ...clock });
  b.add("a", { text: "x" }, {});
  b.drop("a");
  await clock.advance(5000);
  assert.equal(called, false);
});

test("pembatas laju global & per kontak", () => {
  let t = 0;
  const rl = new RateLimiter({ perMinute: 3, perContactPerMinute: 2, now: () => t });
  rl.record("a");
  rl.record("a");
  assert.ok(rl.wait("a") > 0);
  assert.equal(rl.wait("b"), 0);
  rl.record("b");
  assert.ok(rl.wait("c") > 0); // total 3 per menit
  t = 60_001;
  assert.equal(rl.wait("a"), 0);
  assert.equal(rl.wait("c"), 0);
});

test("membaca isi pesan", () => {
  assert.deepEqual(readContent({ conversation: "halo" }, "conversation"), { kind: "text", text: "halo" });
  assert.deepEqual(readContent({ extendedTextMessage: { text: "link" } }, "extendedTextMessage"), { kind: "text", text: "link" });
  assert.deepEqual(readContent({ imageMessage: { caption: "ini kak" } }, "imageMessage"), { kind: "image", text: "ini kak" });
  assert.deepEqual(readContent({ audioMessage: {} }, "audioMessage"), { kind: "audio", text: "" });
  assert.equal(readContent({ reactionMessage: {} }, "reactionMessage"), null);
  assert.equal(readContent({ protocolMessage: {} }, "protocolMessage"), null);
  assert.equal(readContent(undefined, undefined), null);
});

test("kontak memakai nomor HP walau alamatnya LID", () => {
  assert.deepEqual(contactOf({ remoteJid: "123@lid", remoteJidAlt: "628111@s.whatsapp.net" }), { id: "628111@s.whatsapp.net", phone: "628111" });
  assert.deepEqual(contactOf({ remoteJid: "628222@s.whatsapp.net" }), { id: "628222@s.whatsapp.net", phone: "628222" });
  assert.deepEqual(contactOf({ remoteJid: "999@lid" }), { id: "999@lid", phone: null });
});

test("grup, status, dan saluran diabaikan", () => {
  for (const j of ["123-456@g.us", "status@broadcast", "123@newsletter", "123@broadcast", undefined]) assert.ok(isIgnoredChat(j), String(j));
  assert.ok(!isIgnoredChat("628@s.whatsapp.net"));
  assert.ok(!isIgnoredChat("1@lid"));
});

test("jeda mengetik di antara batas", () => {
  for (const s of ["ok", "x".repeat(2000)]) {
    const d = typingDelay(s, 2000, 6000);
    assert.ok(d >= 2000 && d <= 6000, String(d));
  }
});

test("himpunan berbatas membuang yang paling lama", () => {
  const s = new BoundedSet(2);
  s.add(1);
  s.add(2);
  s.add(3);
  assert.ok(!s.has(1) && s.has(2) && s.has(3));
});
