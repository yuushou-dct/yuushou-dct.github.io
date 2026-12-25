// Offline: node test_updates.js. Only the supplied lookup stub may run.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const scripts = ['../shopping/categories.js', '../shopping/links.js', 'suggestions.js', 'updates.js']
const code = scripts.map(file => fs.readFileSync(path.join(__dirname, file), 'utf8')).join('\n;')
const Updates = vm.runInNewContext(code + '\n; Updates', {URL})
const {apply, settings, record, mergeLocal, source} = Updates

const url = 'https://shop.example.jp/product/12'
const ad = 'https://px.a8.net/svt/ejp?a8mat=ABC'
const original = Object.freeze({
  id:'item-a', title:'ABC イヤホン', enabled:true, price:1200, description:'手書きの説明',
  category:'テレビ・オーディオ・カメラ', sub:'イヤホン・ヘッドホン',
  url, image:'images/earbuds.jpg', pixel:'https://tracker.example.jp/1',
  refresh:Object.freeze({productId:'sku-12',reference:'ABC イヤホン',managed:[]})
})
const product = metadata => ({metadata:{isProduct:true, ...metadata}})
const update = (meta, item = original) => apply(item,product(meta))
const changed = update({price:'￥１，０８０'})
assert.equal(changed.state,'changed')
assert.equal(changed.item.price,1080)
assert.equal(original.price,1200)
assert.equal(update({price:0}).item.price,0)
assert.equal(update({price:0},{...original,price:null}).item.price,0)
for (const meta of [{},{price:null},{price:-1},{price:'1,00'},{price:850,priceNote:'候補が複数あります'}]) {
  const report = update(meta)
  assert.equal(report.item.price,1200)
  assert.equal(report.uncertain,true)
}
const locked = {...original,refresh:{...original.refresh,fixed:true}}
assert.equal(update({price:750},locked).item.price,1200)
assert.equal(update({price:1200}).state,'unchanged')

// Only opted-in fields can be replaced. Category and subcategory move together.
const details = {productId:'sku-12', title:'ABC スニーカー', price:2200, brand:'ABC',
  description:'厚手のソールが特徴です。', image:'https://shop.example.jp/red.jpg'}
const managed = {...original,refresh:{...original.refresh,managed:['title','brand','category']}}
const copy = update(details,managed).item
assert.equal(copy.title,details.title)
assert.equal(copy.brand,'ABC')
assert.equal(copy.category,'靴・シューズ')
assert.equal(copy.sub,'スニーカー')
for (const field of ['description','image','url','pixel','id']) assert.equal(copy[field],original[field])
const legacy = update(details,{...original,refresh:undefined}).item
assert.equal(legacy.brand,'ABC')
assert.equal(legacy.title,original.title)
assert.equal(legacy.image,original.image)
const recorded = record({...original,title:'自分で付けた名前'},managed,{lookupUrl:'', fixed:true, manual:new Set(['title']),
  metadata:{...details,image:original.image}, adImage:true})
assert.equal(recorded.fixed,true)
assert.ok(!recorded.managed.includes('title'))
assert.ok(!recorded.managed.includes('image'))
assert.ok(recorded.managed.includes('category'))
assert.equal(settings({hidden:['out_of_stock']}).hidden,undefined)
const edited = {...original,sub:'スピーカー・サウンドバー',refresh:undefined}
mergeLocal(edited,managed)
assert.deepEqual([...edited.refresh.managed],['title','brand'])
const unrelated = {url:url + '/other'}
mergeLocal(unrelated,managed)
assert.equal(unrelated.refresh,undefined)

// Failure, uncertainty and unrelated replacements never remove a live product.
for (const result of [
  null, {error:'通信失敗'}, {metadata:{}}, {metadata:{price:50}},
  product({productId:'sku-99',title:original.title,availability:'out_of_stock'}),
  product({title:'別の商品',price:800}),
  {redirected:true,...product({title:'別の商品',availability:'discontinued'})},
  {redirected:true,status:404,metadata:{availability:'missing'}},
  {status:403,metadata:{availability:'missing'}}
]) {
  const report = apply(original,result)
  assert.equal(report.state,'check')
  assert.deepEqual(report.item,original)
}
for (const proof of [{productId:'sku-12'}, {title:'ＡＢＣ　イヤホン'}]) {
  const report = apply(original,{redirected:true,...product({...proof,price:2600})})
  assert.equal(report.item.price,2600)
}
for (const status of [404,410]) {
  const report = apply(original,{status,metadata:{availability:'missing'}})
  assert.equal(report.state,'hidden')
  assert.equal(report.item.refresh.hidden,'missing')
  assert.equal(report.item.enabled,false)
  assert.equal(report.item.price,1200)
}
assert.equal(update({availability:'discontinued'}).item.refresh.hidden,'discontinued')
const soldOut = {productId:'sku-12',availability:'out_of_stock'}
const inStock = {productId:'sku-12',availability:'in_stock',price:1300}
const hidden = update(soldOut).item
assert.equal(hidden.enabled,false)
assert.equal(hidden.refresh.hidden,'out_of_stock')
assert.equal(update({availability:'in_stock'},hidden).item.enabled,false)
assert.equal(update({...inStock,availability:'uncertain'},hidden).item.enabled,false)
const restored = update(inStock,hidden)
assert.equal(restored.state,'restored')
assert.equal(restored.item.enabled,true)
assert.equal(restored.item.refresh.hidden,undefined)
const manual = update(soldOut,{...original,enabled:false}).item
assert.equal(manual.refresh.hidden,undefined)
assert.equal(update(inStock,manual).item.enabled,false)

// A backup cannot opt in arbitrary update keys or use an opaque tracking URL as a source.
assert.deepEqual({...settings({fixed:1,hidden:'constructor',lookupUrl:'http://shop.example.jp/',extra:true})},{})
const restoredConfig = settings({lookupUrl:url,fixed:true,productId:'  p  ',
  reference:'a'.repeat(300),managed:['image','price','url','pixel','image']})
assert.deepEqual([...restoredConfig.managed],['image'])
assert.equal(restoredConfig.productId,'p')
assert.equal(restoredConfig.reference.length,256)
assert.equal(source({url:ad,refresh:restoredConfig}),'')
assert.equal(source({url:ad}),'')
assert.equal(source({url:ad + '&a8ejpredirect=' + encodeURIComponent(url)}),'')

async function testBatch() {
  const calls = [], progress = [], active = new Set()
  let overlapping = false
  const second = url + '?variant=2'
  const third = 'https://other.example.org/item'
  const input = [original, {...locked,url:ad,refresh:{...locked.refresh,lookupUrl:url}},
    {...original,url:second}, {...original,url:third}, {...original,url:ad}]
  const controller = new AbortController()
  const reports = await Updates.run(input,async (page,signal) => {
    calls.push(page)
    assert.equal(signal,controller.signal)
    const host = new URL(page).hostname
    if (active.has(host)) overlapping = true
    active.add(host)
    await Promise.resolve()
    active.delete(host)
    if (page === second) throw new Error('offline')
    return product({price:page === url ? 1100 : 1600})
  },controller.signal,n => progress.push(n))
  assert.deepEqual(calls.sort(),[url,second,third].sort())
  assert.equal(overlapping,false)
  assert.deepEqual(progress,[1,2,3,4,5])
  assert.deepEqual(Array.from(reports,r => r.item.price),[1100,1200,1200,1600,1200])
  assert.equal(reports[2].state,'check')
  assert.equal(reports[4].state,'check')
  assert.equal(reports[1].item.url,ad)
  assert.match(reports[1].notes[0],/A8/)
  assert.equal(reports[1].state,'check')

  let attempts = 0
  const aborted = await Updates.run([original,{...original,url:second}],async () => {
    attempts++
    controller.abort()
    return product({price:99})
  },controller.signal,() => assert.fail('Discard cancelled results'))
  assert.equal(aborted,null)
  assert.equal(attempts,1)
  assert.equal(original.price,1200)
}
testBatch().catch(error => { console.error(error); process.exitCode = 1 })
