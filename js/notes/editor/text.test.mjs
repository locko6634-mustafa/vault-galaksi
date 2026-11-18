import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeContent, encodeContent, parseFrontmatter, parseSimpleYaml, setTaskAtLine, cycleTaskLine,
  parseWikilinkInner, findWikilinks, linkAt, extractOutline, sectionByHeading, blockById,
  countWords, countChars, foldTr, fuzzyScore, fuzzyFilter, extractFootnotes, detectIndentUnit,
} from './text.js';

const roundtrip = (raw) => {
  const { text, format } = decodeContent(raw);
  return encodeContent(text, format);
};

test('LF dosya bayt eşit gidip gelir', () => {
  for (const raw of ['', 'a', 'a\n', 'a\nb', 'a\nb\n\n', '\n']) assert.equal(roundtrip(raw), raw);
  assert.deepEqual(decodeContent('a\nb').format, { bom: false, eol: 'lf' });
});

test('CRLF algılanır, içte LF olur, dışta CRLF geri gelir', () => {
  const raw = 'x\r\ny\r\n';
  const d = decodeContent(raw);
  assert.equal(d.text, 'x\ny\n');
  assert.equal(d.format.eol, 'crlf');
  assert.equal(encodeContent(d.text, d.format), raw);
  assert.equal(encodeContent(d.text + 'z\n', d.format), 'x\r\ny\r\nz\r\n');
  assert.equal(roundtrip('son satırsız\r\nbitiş'), 'son satırsız\r\nbitiş');
});

test('BOM korunur, iç metinde görünmez', () => {
  const raw = '﻿# Başlık\r\nmetin';
  const d = decodeContent(raw);
  assert.equal(d.format.bom, true);
  assert.equal(d.text, '# Başlık\nmetin');
  assert.equal(encodeContent(d.text, d.format), raw);
});

test('karışık satır sonu olduğu gibi kalır', () => {
  const raw = 'a\r\nb\nc\rd';
  const d = decodeContent(raw);
  assert.equal(d.format.eol, 'mixed');
  assert.equal(d.text, raw);
  assert.equal(encodeContent(d.text, d.format), raw);
});

test('frontmatter: JSON, YAML, kapanmamış, CRLF', () => {
  const j = parseFrontmatter('---\n{"title":"A","tags":["x"]}\n---\ngövde');
  assert.equal(j.kind, 'json');
  assert.deepEqual(j.data, { title: 'A', tags: ['x'] });
  assert.equal(j.endLine, 2);
  assert.equal('---\n{"title":"A","tags":["x"]}\n---\ngövde'.slice(j.bodyStart), 'gövde');
  const y = parseFrontmatter('---\ntitle: Merhaba\ntags: [a, b]\naliases:\n  - X\n  - "Y"\ndone: true\nn: 3\n---\n');
  assert.equal(y.kind, 'yaml');
  assert.deepEqual(y.data, { title: 'Merhaba', tags: ['a', 'b'], aliases: ['X', 'Y'], done: true, n: 3 });
  assert.equal(parseFrontmatter('---\nkapanmadı\n'), null);
  assert.equal(parseFrontmatter('metin\n---\n'), null);
  assert.equal(parseFrontmatter('---\n---\n').kind, 'empty');
  assert.equal(parseSimpleYaml('{bozuk json'), null);
});

test('görev kutusu satırda değişir, başka hiçbir şey değişmez', () => {
  const t = 'a\n- [ ] bir\n  * [x] iki\n3. [ ] üç\n- değil';
  assert.equal(setTaskAtLine(t, 1, true), 'a\n- [x] bir\n  * [x] iki\n3. [ ] üç\n- değil');
  assert.equal(setTaskAtLine(t, 2, false), 'a\n- [ ] bir\n  * [ ] iki\n3. [ ] üç\n- değil');
  assert.equal(setTaskAtLine(t, 3, true), 'a\n- [ ] bir\n  * [x] iki\n3. [x] üç\n- değil');
  assert.equal(setTaskAtLine(t, 4, true), t);
  assert.equal(setTaskAtLine(t, 99, true), t);
  assert.equal(cycleTaskLine('- [ ] x'), '- [x] x');
  assert.equal(cycleTaskLine('  - [x] x'), '  - [ ] x');
  assert.equal(cycleTaskLine('- x'), '- [ ] x');
  assert.equal(cycleTaskLine('  düz'), '  - [ ] düz');
});

test('wikilink ayrıştırma', () => {
  assert.deepEqual(parseWikilinkInner('klasör/Not#Başlık|Takma'), { target: 'klasör/Not', heading: 'Başlık', alias: 'Takma', blockId: null });
  assert.deepEqual(parseWikilinkInner('#Yerel'), { target: '', heading: 'Yerel', alias: null, blockId: null });
  assert.deepEqual(parseWikilinkInner('Not#^abc'), { target: 'Not', heading: null, alias: null, blockId: 'abc' });
  const l = findWikilinks('x [[A]] ve ![[B#c]] [[ bozuk');
  assert.equal(l.length, 2);
  assert.equal(l[1].embed, true);
  assert.equal(l[1].heading, 'c');
  assert.equal(linkAt('önce [[Hedef|ad]] sonra', 8).target, 'Hedef');
  assert.equal(linkAt('bak [x](https://a.b/c) son', 10).url, 'https://a.b/c');
  assert.equal(linkAt('düz https://ö.com/x yazı', 6).url, 'https://ö.com/x');
  assert.equal(linkAt('hiç yok', 2), null);
});

test('ana hat: ATX, setext, kod ve frontmatter atlanır', () => {
  const t = '---\n{"a":1}\n---\n# Bir\nmetin\n```\n# kod\n```\n## İki **kalın** ##\nAlt\n---\nSetext\n===\n####### fazla';
  assert.deepEqual(extractOutline(t), [
    { level: 1, text: 'Bir', line: 3 },
    { level: 2, text: 'İki kalın', line: 8 },
    { level: 2, text: 'Alt', line: 9 },
    { level: 1, text: 'Setext', line: 11 },
  ]);
  assert.deepEqual(extractOutline('- liste\n---'), []);
});

test('bölüm ve blok kimliği', () => {
  const t = '# A\nx\n## B\ny\n### C\nz\n## D\nw';
  assert.equal(sectionByHeading(t, 'b').text, '## B\ny\n### C\nz');
  assert.equal(sectionByHeading(t, 'yok'), null);
  assert.equal(blockById('a\n\nbir\niki ^k1\n\nc', 'k1').text, 'bir\niki');
});

test('sözcük ve karakter sayımı', () => {
  assert.equal(countWords('---\n{"title":"çok sözcük var"}\n---\nMerhaba dünya, bu bir-deneme 42.'), 5);
  assert.equal(countWords(''), 0);
  assert.equal(countWords('- [ ] **kalın** `kod` ---'), 2);
  assert.equal(countChars('ab\ncd'), 4);
});

test('Türkçe bulanık eşleme', () => {
  assert.equal(foldTr('Şişli İÇİ Ağaç'), 'sisli ici agac');
  assert.ok(fuzzyScore('sisli', 'Şişli notları') > 0);
  assert.ok(fuzzyScore('ıı', 'II') >= 0);
  assert.equal(fuzzyScore('xyz', 'abc'), -1);
  const r = fuzzyFilter('rp', ['Grup', 'Randevu Paneli', 'roman'], (x) => x).map((x) => x.item);
  assert.equal(r[0], 'Randevu Paneli');
  assert.ok(!r.includes('roman'));
  const n = fuzzyFilter('vize', [{ t: 'Sınav', a: ['Vize sonuçları'] }, { t: 'Diğer', a: [] }], (x) => [x.t, ...x.a]);
  assert.equal(n.length, 1);
});

test('dipnot tanımları çıkarılır, satır sayısı korunur', () => {
  const src = 'Metin[^1] ve[^not].\n\n[^1]: Birinci\n[^not]: İkinci\n    devam\n```\n[^k]: kod\n```';
  const r = extractFootnotes(src);
  assert.equal(r.text.split('\n').length, src.split('\n').length);
  assert.equal(r.defs.get('1').text, 'Birinci');
  assert.equal(r.defs.get('not').text, 'İkinci\ndevam');
  assert.ok(!r.defs.has('k'));
  assert.ok(r.text.includes('[^k]: kod'));
});

test('girinti birimi algılanır', () => {
  assert.equal(detectIndentUnit('- a\n\t- b'), '\t');
  assert.equal(detectIndentUnit('- a\n  - b\n    - c'), '  ');
  assert.equal(detectIndentUnit('düz'), '\t');
});

test('en küçük fark', async () => {
  const { diffRange } = await import('./text.js');
  assert.equal(diffRange('aynı', 'aynı'), null);
  const apply = (a, d) => a.slice(0, d.from) + d.insert + a.slice(d.to);
  for (const [a, b] of [['abc', 'abXc'], ['abc', 'c'], ['', 'yeni'], ['eski', ''], ['aaaa', 'aa'], ['x\ny\nz', 'x\nY\nz']]) {
    assert.equal(apply(a, diffRange(a, b)), b);
  }
  assert.deepEqual(diffRange('x\ny\nz', 'x\nY\nz'), { from: 2, to: 3, insert: 'Y' });
});
