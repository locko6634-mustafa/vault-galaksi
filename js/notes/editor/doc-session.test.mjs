import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createDocSession, BACKUP_PREFIX } from './doc-session.js';

const sha = (s) => createHash('sha256').update(s).digest('hex');

function fakeVault(files) {
  const store = new Map(Object.entries(files));
  const calls = [];
  const v = {
    store,
    calls,
    failNext: null,
    async read(p) {
      if (!store.has(p)) return { ok: false, code: 'not-found' };
      const c = store.get(p);
      return { ok: true, content: c, sha256: sha(c), readOnly: false };
    },
    async write(p, content, expected, opts) {
      calls.push({ p, content, expected, opts });
      if (v.failNext) {
        const code = v.failNext;
        v.failNext = null;
        return { ok: false, code, message: 'sahte ' + code };
      }
      const cur = store.get(p);
      if (expected === null) {
        if (cur != null) return { ok: false, code: 'exists' };
      } else {
        if (cur == null) return { ok: false, code: 'not-found' };
        if (sha(cur) !== expected) return { ok: false, code: 'conflict', current: { content: cur, sha256: sha(cur) } };
      }
      store.set(p, content);
      return { ok: true, sha256: sha(content) };
    },
  };
  return v;
}

function memStorage() {
  const m = new Map();
  return { m, setItem: (k, v) => m.set(k, v), getItem: (k) => m.get(k) ?? null };
}

async function openWithEdit(vault, storage) {
  const ses = createDocSession({ vault, storage });
  const r = await ses.switchTo('a.md', '');
  assert.equal(r.ok, true);
  return { ses, text: r.text + 'KULLANICI METNİ' };
}

for (const [name, setup] of [
  ['çakışma (dosya dışarıdan değişti)', (v) => v.store.set('a.md', 'dış değişiklik\n')],
  ['io hatası (klasör yazmaya kapalı)', (v) => { v.failNext = 'io'; }],
  ['dosya dışarıdan silindi', (v) => v.store.delete('a.md')],
]) {
  test(`başka nota geçiş: ${name} → metin korunur, geçiş reddedilir`, async () => {
    const vault = fakeVault({ 'a.md': 'A içerik\n', 'b.md': 'B içerik\n' });
    const storage = memStorage();
    const { ses, text } = await openWithEdit(vault, storage);
    setup(vault);
    const r = await ses.switchTo('b.md', text);
    assert.equal(r.ok, false, 'kaydedilemeyen metin varken geçiş yapılmamalı');
    assert.equal(ses.state.path, 'a.md', 'oturum hâlâ eski dosyada olmalı');
    assert.ok(ses.isDirty(text), 'metin hâlâ kirli (atılmamış) olmalı');
    assert.ok(['conflict', 'io', 'deleted'].includes(r.code));
    // açık kullanıcı kararı: discard → önce yedek
    const d = await ses.discard(text);
    assert.equal(d.ok, true);
    const saved = JSON.parse(storage.getItem(BACKUP_PREFIX + 'a.md'));
    assert.ok(saved.content.endsWith('KULLANICI METNİ'));
    // şimdi geçiş serbest
    const r2 = await ses.switchTo('b.md', d.text);
    assert.equal(r2.ok, true);
    assert.equal(r2.text, 'B içerik\n');
  });
}

test('temiz metinle geçiş yazma yapmaz; kirli ve kaydedilebilir metin önce kaydedilir', async () => {
  const vault = fakeVault({ 'a.md': 'A\n', 'b.md': 'B\n' });
  const ses = createDocSession({ vault, storage: memStorage() });
  await ses.switchTo('a.md', '');
  assert.equal((await ses.switchTo('b.md', 'A\n')).ok, true);
  assert.equal(vault.calls.length, 0);
  const r = await ses.switchTo('a.md', 'B değişti\n');
  assert.equal(r.ok, true);
  assert.equal(vault.store.get('b.md'), 'B değişti\n');
});

test('"Benimkini kaydet" snapshot:force gönderir; normal kayıt göndermez; yeniden oluşturma göndermez', async () => {
  const vault = fakeVault({ 'a.md': 'A\n' });
  const ses = createDocSession({ vault, storage: memStorage() });
  await ses.switchTo('a.md', '');
  assert.equal((await ses.save('A1\n')).ok, true);
  assert.equal(vault.calls.at(-1).opts, undefined);
  vault.store.set('a.md', 'dış\n');
  assert.equal((await ses.save('A2\n')).code, 'conflict');
  assert.equal((await ses.save('A2\n')).code, 'conflict', 'çakışma varken otomatik kayıt yazmaz');
  const r = await ses.save('A2\n', { force: true });
  assert.equal(r.ok, true);
  assert.deepEqual(vault.calls.at(-1).opts, { snapshot: 'force' });
  assert.equal(vault.store.get('a.md'), 'A2\n');
  vault.store.delete('a.md');
  assert.equal((await ses.save('A3\n')).code, 'deleted');
  assert.equal((await ses.save('A3\n')).code, 'deleted', 'silinmiş dosya kendiliğinden yeniden yaratılmaz');
  assert.equal(vault.store.has('a.md'), false);
  assert.equal((await ses.save('A3\n', { recreate: true })).ok, true);
  assert.equal(vault.calls.at(-1).opts, undefined);
  assert.equal(vault.calls.at(-1).expected, null);
});

test('salt okunur yazma reddi: metin kirli kalır, geçiş reddedilir', async () => {
  const vault = fakeVault({ 'a.md': 'A\n', 'b.md': 'B\n' });
  const ses = createDocSession({ vault, storage: memStorage() });
  await ses.switchTo('a.md', '');
  vault.failNext = 'read-only';
  const r = await ses.switchTo('b.md', 'A değişti\n');
  assert.equal(r.ok, false);
  assert.equal(r.code, 'write-denied');
  assert.equal(ses.state.readOnly, false, 'yazma reddi belgeyi kalıcı salt okunur yapmaz');
  assert.equal(ses.state.path, 'a.md');
});

test('dış değişiklik: temizken yeniden yükle, kirliyken çakışma', async () => {
  const vault = fakeVault({ 'a.md': 'A\n' });
  const ses = createDocSession({ vault, storage: memStorage() });
  await ses.switchTo('a.md', '');
  vault.store.set('a.md', 'A2\n');
  const e1 = ses.external(await vault.read('a.md'), 'A\n');
  assert.deepEqual(e1, { kind: 'reload', text: 'A2\n' });
  vault.store.set('a.md', 'A3\n');
  assert.equal(ses.external(await vault.read('a.md'), 'benim\n').kind, 'conflict');
  assert.equal(ses.takeDisk(), 'A3\n');
});

test('yazma reddi (read-only/io) kalıcı salt okunur yapmaz; izin açılınca yeniden kayıt yazar', async () => {
  const vault = fakeVault({ 'a.md': 'A\n' });
  const ses = createDocSession({ vault, storage: memStorage() });
  await ses.switchTo('a.md', '');
  vault.failNext = 'read-only';
  const r1 = await ses.save('A yeni\n');
  assert.equal(r1.ok, false);
  assert.equal(r1.code, 'write-denied');
  assert.equal(ses.state.readOnly, false, 'belge düzenlenebilir kalmalı');
  assert.ok(ses.isDirty('A yeni\n'));
  const r2 = await ses.save('A yeni\n'); // izin geri açıldı → yeniden dener
  assert.equal(r2.ok, true);
  assert.equal(vault.store.get('a.md'), 'A yeni\n');
  vault.failNext = 'io';
  assert.equal((await ses.save('A io\n')).code, 'io');
  assert.equal((await ses.save('A io\n')).ok, true);
});

test('read() salt okunur dosya: izin sonradan açılınca dış olayla kip güncellenir (içerik aynı olsa bile)', async () => {
  const vault = fakeVault({ 'r.md': 'R\n' });
  let ro = true;
  const read0 = vault.read;
  vault.read = async (p) => ({ ...(await read0(p)), readOnly: ro });
  const ses = createDocSession({ vault, storage: memStorage() });
  await ses.switchTo('r.md', '');
  assert.equal(ses.state.readOnly, true);
  ro = false;
  const e = ses.external(await vault.read('r.md'), 'R\n');
  assert.equal(e.kind, 'mode');
  assert.equal(ses.state.readOnly, false);
});
