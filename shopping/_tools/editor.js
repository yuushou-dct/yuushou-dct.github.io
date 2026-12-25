'use strict'
const $ = id => document.getElementById(id)
const key = 'yuushou-shopping-draft-v1'
const types = ['products','banners']
const slots = {top:'トップ', middle:'一覧の上', bottom:'一覧の下'}
const common = ['title','url','image','pixel']
const fields = {products:[...common,'category','sub','brand','description','keywords'], banners:[...common,'slot']}
const departments = new Map(categories.map(c => [c.name,c.subs]))
let data = structuredClone(catalog)
let type = 'products'
let editing = null
let dirty = false
let lastExport = JSON.stringify(data)
let draft = ''
let lastPaste = ''

function message(id, text, failed = false) {
  $(id).textContent = text
  $(id).classList.toggle('error',failed)
}
function status(text, failed = false) {
  message('status', text, failed)
  $('status').scrollIntoView({block:'nearest'})
}
function fillSubs() {
  $('sub').replaceChildren(new Option('指定なし',''))
  for (const sub of departments.get($('category').value) || []) $('sub').add(new Option(sub,sub))
}
function updateMedia() {
  $('preview-box').hidden = !$('image').value.trim()
  $('photo').hidden = true
  $('photo').removeAttribute('src')
  $('pixel-status').textContent = $('pixel').value ? '（設定済み）' : ''
}
function extract() {
  try {
    const link = Links.parse($('paste').value)
    $('url').value = link.url
    if (link.title) $('title').value = link.title
    $('image').value = link.image
    $('pixel').value = link.pixel
    lastPaste = $('paste').value
    dirty = true
    updateMedia()
    message('error','')
    message('parse-result', '入力しました。名前とリンク先をご確認ください。')
    return true
  } catch (e) {
    message('parse-result',e.message,true)
    return false
  }
}
function chooseType(nextType) {
  type = nextType
  const product = type === 'products'
  $('category').required = product
  $('product-fields').hidden = !product
  $('banner-fields').hidden = product
  for (const t of types) $(t).ariaPressed = String(type === t)
  $('title-label').textContent = product ? '商品名' : 'バナー名（画像の代替テキスト）'
}
function setForm(nextType, item = null) {
  $('entry').reset()
  chooseType(nextType)
  editing = item
  const product = type === 'products'
  $('form-title').textContent = item ? '登録内容を編集' : '新しく登録'
  $('save').textContent = item ? '変更を反映' : '一覧に追加'
  $('reset').textContent = item ? '編集を終了' : '入力クリア'
  $('extra').open = Boolean(item?.description || item?.brand || item?.keywords)
  $('tracking').open = false
  if (item && product) $('category').value = item.category
  fillSubs()
  if (item) {
    for (const field of fields[type]) $(field).value = item[field] || ''
    $('enabled').checked = item.enabled !== false
  }
  updateMedia()
  lastPaste = ''
  dirty = false
  message('error','')
  message('parse-result','')
  renderList()
}
function canLeave() {
  return !dirty || confirm('フォームの未反映の入力を破棄してよろしいですか？')
}
function validate(item, kind) {
  if (!item.title?.trim()) throw new Error('名前を入力してください。')
  if (!Links.url(item.url)) throw new Error('リンク先は https:// から始まる URL にしてください。')
  if (item.image && !Links.image(item.image)) throw new Error('画像には HTTPS の URL または images/ファイル名.jpg などを指定してください。')
  if (item.pixel && !Links.url(item.pixel)) throw new Error('計測画像は HTTPS の URL にしてください。')
  if (kind === 'products') {
    const subs = departments.get(item.category)
    if (!subs || (item.sub && !subs.includes(item.sub))) throw new Error('カテゴリーと小分類をご確認ください。')
  } else if (!Object.hasOwn(slots,item.slot)) throw new Error('広告の表示位置を選んでください。')
}
function checkDraft() {
  if ($('draft').hidden) return true
  status('先に、前回の編集内容を復元するか破棄してください。',true)
  return false
}
function changed(text) {
  const json = JSON.stringify(data)
  try {
    localStorage.setItem(key, json)
    status(text + '　この端末に下書きを保存しました。')
  } catch {
    status(text + '　下書きを自動保存できません。data.js を保存してください。',true)
  }
  renderList()
}
$('entry').onsubmit = event => {
  event.preventDefault()
  if (!checkDraft()) return
  if ($('paste').value.trim() && $('paste').value !== lastPaste && !extract()) {
    $('paste').focus()
    return
  }
  const item = {
    id: editing?.id || Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),
    created: editing?.created || Date.now(),
    enabled: $('enabled').checked
  }
  for (const field of fields[type]) item[field] = $(field).value.trim()
  try { validate(item,type) } catch (e) { message('error',e.message,true); return }
  if (editing) data[type][data[type].indexOf(editing)] = item
  else data[type].unshift(item)
  $('filter').value = ''
  setForm(type)
  changed('「' + item.title + '」を一覧に反映しました。')
}
function action(name, fn, disabled = false, label = name) {
  const b = document.createElement('button')
  b.textContent = name
  b.ariaLabel = label
  b.onclick = fn
  b.disabled = disabled
  return b
}
function renderList() {
  const list = $('entries')
  list.replaceChildren()
  $('counts').textContent = '商品 ' + data.products.length + '件　バナー ' + data.banners.length + '件'
  const q = $('filter').value.trim().normalize('NFKC').toLowerCase()
  for (const kind of types) {
    const entries = data[kind]
    entries.forEach((item, index) => {
      const product = kind === 'products'
      const detail = product ? [item.category,item.sub].filter(Boolean).join(' / ') : slots[item.slot]
      const label = product ? '商品' : 'バナー'
      if (![label,item.title,detail,item.brand].join(' ').normalize('NFKC').toLowerCase().includes(q)) return
      const row = document.createElement('article')
      if (editing === item) row.className = 'editing'
      const tag = document.createElement('span')
      tag.textContent = label + (item.enabled === false ? '・非表示' : '')
      const title = document.createElement('strong')
      title.textContent = item.title
      const info = document.createElement('small')
      info.textContent = detail + '　' + new URL(item.url).hostname
      const buttons = document.createElement('div')
      buttons.className = 'actions'
      const move = delta => {
        if (!checkDraft()) return
        entries.splice(index,1)
        entries.splice(index + delta,0,item)
        changed('順番を変更しました。')
      }
      buttons.append(
        action('編集', () => {
          if (!canLeave()) return
          setForm(kind,item)
          $('form-title').scrollIntoView({block:'start'})
        }),
        action(item.enabled === false ? '表示する' : '非表示', () => {
          if (!checkDraft()) return
          item.enabled = item.enabled === false
          if (editing === item) $('enabled').checked = item.enabled
          changed('表示設定を変更しました。')
        }),
        action('↑', () => move(-1), index === 0 || !!q, '上へ移動'),
        action('↓', () => move(1), index === entries.length - 1 || !!q, '下へ移動'),
        action('削除', () => {
          if (!checkDraft() || !confirm('「' + item.title + '」を削除しますか？')) return
          entries.splice(index,1)
          if (editing === item) setForm(type)
          changed('削除しました。')
        })
      )
      row.append(tag,title,info,buttons)
      list.append(row)
    })
  }
  if (!list.childElementCount) {
    const empty = document.createElement('p')
    empty.className = 'blank'
    empty.textContent = q ? '該当する項目がありません。' : '登録された商品・バナーはありません。'
    list.append(empty)
  }
}

// Only parse JSON. Imported files never execute as JavaScript.
function parseData(source) {
  const input = JSON.parse(source.trim().replace(/^const\s+catalog\s*=\s*/,'').replace(/;\s*$/,''))
  const result = {products:[], banners:[]}
  const ids = new Set()
  for (const kind of types) {
    if (!Array.isArray(input[kind])) throw new Error('このツールで保存した data.js を選んでください。')
    for (const raw of input[kind]) {
      if (typeof raw.id !== 'string' || !raw.id || ids.has(raw.id)) throw new Error('ID が未指定または重複しています。')
      ids.add(raw.id)
      const item = {id:raw.id, created:Number(raw.created) || 0, enabled:raw.enabled !== false}
      for (const field of fields[kind]) item[field] = String(raw[field] ?? '').trim()
      validate(item,kind)
      result[kind].push(item)
    }
  }
  return result
}
function loadData(source) {
  try {
    const incoming = parseData(source)
    if (!canLeave() || !confirm('一覧全体を商品 ' + incoming.products.length + '件、バナー ' + incoming.banners.length + '件に置き換えますか？')) return
    data = incoming
    $('filter').value = ''
    $('draft').hidden = true
    setForm('products')
    changed('読み込みました。')
  } catch (e) { status('読み込めませんでした。' + e.message,true) }
}
function exportData() {
  if (!checkDraft()) return ''
  if (dirty) {
    status('入力中の内容があります。「一覧に追加」「変更を反映」または「入力クリア」を押してください。',true)
    return ''
  }
  return 'const catalog = ' + JSON.stringify(data,null,2).replaceAll('<','\\u003c') + ';\n'
}
$('download').onclick = () => {
  const content = exportData()
  if (!content) return
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content],{type:'text/javascript;charset=utf-8'}))
  a.download = 'data.js'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href),5000)
  lastExport = JSON.stringify(data)
  status('data.js のダウンロードを開始しました。手元の shopping/data.js と差し替えてください。')
}
$('copy').onclick = async () => {
  const content = exportData()
  if (!content) return
  try {
    await navigator.clipboard.writeText(content)
    status('一覧のデータをコピーしました。shopping/data.js の全文と置き換えてください。')
  } catch { status('コピーできません。代わりに「data.js を保存」をご利用ください。',true) }
}
$('load').onclick = () => $('file').click()
$('file').onchange = async () => {
  const file = $('file').files[0]
  if (!file) return
  $('file').value = ''
  try { loadData(await file.text()) } catch { status('ファイルを読み込めません。',true) }
}
$('entry').oninput = () => { dirty = true; message('error','') }
$('category').onchange = fillSubs
$('paste').oninput = () => {
  if ($('paste').value.trim()) extract()
  else message('parse-result','')
}
$('extract').onclick = extract
$('filter').oninput = renderList
$('image').oninput = updateMedia
$('pixel').oninput = updateMedia
$('preview').onclick = () => {
  const src = Links.image($('image').value)
  if (!src) { message('error','画像 URL またはパスを確認してください。',true); return }
  const photo = $('photo')
  photo.onload = () => { photo.hidden = false; message('error','') }
  photo.onerror = () => message('error','画像を読み込めません。画像の場所や外部サイトの制限をご確認ください。',true)
  photo.src = src.startsWith('images/') ? '../' + src : src
}
for (const kind of types) $(kind).onclick = () => {
  if (kind === type) return
  if (editing) {
    if (canLeave()) setForm(kind)
    return
  }
  // A pasted link can be switched between product and banner without entering it again.
  chooseType(kind)
}
$('reset').onclick = () => { if (canLeave()) setForm(type) }
$('restore').onclick = () => loadData(draft)
$('dismiss').onclick = () => {
  if (!confirm('前回の下書きを破棄しますか？')) return
  try { localStorage.removeItem(key) } catch {}
  $('draft').hidden = true
}
window.onbeforeunload = e => {
  if (dirty || JSON.stringify(data) !== lastExport) {
    e.preventDefault()
    e.returnValue = true
  }
}
for (const c of categories) $('category').add(new Option(c.name,c.name))
setForm('products')
try {
  draft = localStorage.getItem(key)
  if (draft && draft !== lastExport) $('draft').hidden = false
} catch {}
