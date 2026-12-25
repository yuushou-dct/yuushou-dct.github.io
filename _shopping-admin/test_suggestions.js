// Run offline with node test_suggestions.js.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const scripts = ['../shopping/categories.js', '../shopping/links.js', 'suggestions.js']
const code = scripts.map(file => fs.readFileSync(path.join(__dirname, file), 'utf8')).join('\n;')
const {from, destination, shared} = vm.runInNewContext(code + '\n; Suggestions', {URL})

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

const tracked = base + 'a8mat=abc+DEF&a8ejpredirect=' + encodeURIComponent(target)
assert.deepEqual({...shared('商品名：イヤホン\r\n価格：1280円\r\n説明：青いケース付き。\r\nURL：< ' + tracked + ' >')},
  {url:tracked, title:'イヤホン', description:'青いケース付き。', price:1280, image:'', pixel:''})
assert.equal(shared('【送料無料】COFFEE ドリンク ¥1,980 ' + target).price, 1980)
assert.equal(shared('COFFEE ドリンク ' + target).title, 'COFFEE ドリンク')
assert.equal(shared(target + '\n商品名：ケーブル\n￥１，２８０（税込）').price, 1280)
assert.equal(shared('  <' + target + '>  ').url, target)
assert.equal(shared('０円\n' + target).price, 0)
for (const info of ['カメラ\n紹介文：予算は3000円。', '電源 100V', '靴\n通常価格 4,980円\n特価 3,980円',
  'ノート 1,23円', '配送料：550円', 'ノート 500円引き', '200円クーポン', '手数料 500円',
  'ノート 価格：1,200円〜', 'バッグ 400円OFF', '割引額 100円', '靴\n雨の日に300円お得']) {
  assert.equal(shared(info + '\n' + target).price, null, info)
}
for (const input of [null, '', '商品名', 'http://example.jp', target + ' ' + tracked,
  target + '\nhttp://example.jp', '<a href="' + target + '">商品</a>', '<img src=x> ' + target,
  'javascript:alert(1)\n' + target, 'https://ab:cd@example.jp/', '<' + target, target + '>']) {
  assert.equal(shared(input), null, input)
}
