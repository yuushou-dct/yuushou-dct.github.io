// Run offline with node test_suggestions.js.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const scripts = ['../shopping/categories.js', '../shopping/links.js', 'suggestions.js']
const code = scripts.map(file => fs.readFileSync(path.join(__dirname, file), 'utf8')).join('\n;')
const {from, destination} = vm.runInNewContext(code + '\n; Suggestions', {URL})

assert.equal(from({title:'AB-101', pageTitle:'ワイヤレスイヤホン AB-101'}).sub, 'イヤホン・ヘッドホン')
assert.equal(from({title:'スニーカー', pageTitle:'ワイヤレスイヤホン'}).sub, 'スニーカー')
assert.equal(from({title:'【送料無料】ABC イヤホン ¥3,980'}).price, 3980)
assert.equal(from({title:'ＡＢＣ ０円'}).price, 0)
assert.equal(from({title:'イヤホン 200円', price:0}).price, 0)
assert.equal(from({title:'イヤホン 200円', priceNote:'候補が複数あります'}).price, null)
for (const title of ['ABC', '100円引', '1,000〜3,000円', '1,23円', '100.50円', '¥19.5',
  '1,000円 2,000円', '-100円', '商品 送料500円', '¥100から', '¥12 300', '1 234円']) {
  assert.equal(from({title}).price, null, title)
}
const target = 'https://shop.example.jp/item?id=1&code=A%2BB'
const base = 'https://px.a8.net/svt/ejp?'
assert.equal(destination(target), target)
for (const k of ['a8ejpredirect','pc','murl','url','u','redirect_url','vc_url']) {
  assert.equal(destination(base + k + '=' + encodeURIComponent(target)),target)
}
for (const value of ['http://shop.example.jp', 'https://user:pass@shop.example.jp', 'https://abc.local/',
  'https://127.0.0.1/', 'https://localhost', 'https://shop.example.jp:8123', 'https://af.moshimo.com/?id=3']) {
  assert.equal(destination(base + 'url=' + encodeURIComponent(value)), '', value)
}
assert.equal(destination(base + 'a8mat=abcdef'), '')
assert.equal(destination('https://item.example.jp/?url=' + target), 'https://item.example.jp/?url=' + target)
