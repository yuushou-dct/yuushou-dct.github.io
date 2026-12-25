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
let base = JSON.stringify(data)
let targetBranch = 'shopping-catalog'
function visibleItems(list) {
  return Object.fromEntries(types.map(kind => [kind,list[kind]
    .filter(item => item.enabled !== false && !item.a8Pending)
    .map(({refresh,...publicItem}) => publicItem)]))
}
function setTarget(branch) {
  targetBranch = branch
  const live = branch === 'main'
  $('mode').textContent = live ? '公開中のカタログを編集' : '商品・広告の登録（公開前）'
  $('audience').textContent = live
    ? '一覧への追加は端末内の下書きです。GitHubで main に保存すると一般向けの表示が更新されます。'
    : '下書きは端末内に保存されます。作業用ブランチに保存しても一般向けサイトには反映されません。'
}
const mobile = matchMedia('(max-width:850px)')
function switchPanel(name) {
  $('panels').dataset.view = name
  $('to-form').ariaPressed = String(name === 'form')
  $('to-list').ariaPressed = String(name === 'list')
  if (mobile.matches) window.scrollTo(0,0)
}
$('to-list').onclick = () => switchPanel('list')
$('to-form').onclick = () => switchPanel('form')
for (const close of document.querySelectorAll('.close')) close.onclick = () => close.closest('dialog').close()


function message(id, text, failed = false) {
  $(id).textContent = text
  $(id).classList.toggle('error',failed)
}
function status(text, failed = false) {
  message('status', text, failed)
  if (!mobile.matches || failed) $('status').scrollIntoView({block:'nearest'})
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
// Only fields suggested for this form may be replaced automatically.
const labels = {title:'商品名', price:'価格', description:'紹介文', category:'カテゴリー', sub:'小分類', brand:'ブランド', image:'画像'}
const protectedFields = new Set()
let reading
let timer
let currentLink
let pageMetadata
const autoFilled = new Set()
const revertButtons = [...document.querySelectorAll('[data-revert]')]
let candidates = {}
function updateRevert() {
  for (const button of revertButtons) {
    const field = button.dataset.revert
    const value = candidates[field]
    const current = field === 'price' ? Links.price($(field).value) : $(field).value
    button.hidden = type !== 'products' || value == null || value === '' || current === value
  }
}
function useCandidate(field) {
  put(field,candidates[field])
  if (field === 'category') put('sub',candidates.sub)
  protect(field)
  dirty = true
  $('proposals').querySelector('[data-choice="' + field + '"]')?.remove()
  $('alternatives').hidden = !$('proposals').childElementCount
  updateRevert()
}
for (const button of revertButtons) {
  const field = button.dataset.revert
  button.ariaLabel = labels[field] + 'を自動入力の候補に戻す'
  button.onclick = () => useCandidate(field)
}
function cancelLookup() {
  clearTimeout(timer)
  reading?.abort()
  reading = null
  $('parse-result').removeAttribute('aria-busy')
  $('alternatives').hidden = true
  message('parse-result','')
}
function protect(field) {
  if (!Object.hasOwn(labels,field)) return
  protectedFields.add(field)
  if (field === 'category' || field === 'sub') {
    protectedFields.add('category')
    protectedFields.add('sub')
  }
}
function put(field,value) {
  $(field).value = value
  if (field === 'category') fillSubs()
  if (field === 'price') clearPriceError()
  if (field === 'image') updateMedia()
}
function propose(info) {
  const values = {...Suggestions.from(info),image:Links.image(info.image)}
  candidates = values
  const choices = $('proposals')
  choices.replaceChildren()
  for (const field of Object.keys(labels)) {
    const value = values[field]
    const empty = value == null || value === ''
    if (!protectedFields.has(field)) {
      if (!empty || autoFilled.has(field)) put(field,empty ? '' : value)
      if (!empty) autoFilled.add(field)
      else autoFilled.delete(field)
      continue
    }
    if (empty || String(value) === $(field).value) continue
    if (field === 'sub' && values.category !== $('category').value) continue
    if (field === 'price' && Links.price($('price').value) === value) continue
    const button = action(field === 'price' ? Links.priceText(value) : value, () => useCandidate(field))
    button.dataset.choice = field
    button.type = 'button'
    const label = document.createElement('span')
    label.textContent = labels[field]
    button.prepend(label)
    choices.append(button)
  }
  $('alternatives').hidden = !choices.childElementCount
  updateRevert()
  return values
}
async function readProduct(url,link) {
  const request = new AbortController()
  reading = request
  const timeout = setTimeout(() => request.abort(),16000)
  try {
    const response = await fetch('./product-info',{
      method:'POST', signal:request.signal, credentials:'same-origin',
      headers:{'Content-Type':'application/json','X-Catalog-Editor':'lookup'},
      body:JSON.stringify({url})
    })
    const result = await response.json()
    if (request !== reading) return
    if (!response.ok || !result.metadata) {
      message('parse-result',result.error || '読み取れませんでした。手入力できます。',true)
      return
    }
    const info = result.metadata
    pageMetadata = info
    // Keep the ad asset and original URL, even if a separate source was used.
    const pasted = Suggestions.from(link)
    const page = Suggestions.from(info)
    const values = propose({...info, title:info.title || link.title, image:link.image || info.image,
      description:info.description || link.description, price:page.price ?? pasted.price})
    dirty = true
    let notice = '下の各項目を編集できます。'
    if (values.price == null) notice = info.priceNote || '価格は取得できませんでした。必要に応じて入力してください。'
    else if (page.price == null) notice = '価格は貼り付けた文章から読み取りました。掲載先でご確認ください。'
    else if (pasted.price != null && page.price !== pasted.price) notice = '貼り付けた価格と異なります。商品ページの価格を候補にしました。'
    message('parse-result',result.source + ' から候補を取得しました。' + notice)
  } catch {
    if (reading === request) message('parse-result','読み取れませんでした。再試行するか、手入力してください。',true)
  } finally {
    clearTimeout(timeout)
    if (reading === request) {
      reading = null
      $('parse-result').removeAttribute('aria-busy')
      if ($('review-dialog').open) renderReview()
    }
  }
}
function requirePlacement() {
  const publishing = !$('a8-check').hidden && (type !== 'products' || $('enabled').checked)
  $('a8-approved').required = publishing
  $('a8-site').required = publishing || $('a8-approved').checked
}
$('enabled').onchange = $('a8-approved').onchange = requirePlacement
function a8Mode(active) {
  $('a8-check').hidden = !active
  $('a8-approved').checked = false
  requirePlacement()
  $('a8-site').disabled = !active
  $('alternate').hidden = active || type !== 'products'
  for (const key of ['url','image','pixel']) $(key).readOnly = active
  $('preview').disabled = active
  if (active) $('lookup-url').value = ''
}

// 比較用にのみ転送先を正規化。広告のURL自体は変更しない。
function productKey(item) {
  const u = new URL(Suggestions.destination(item.url) || item.url)
  u.hash = ''
  for (const key of [...u.searchParams.keys()]) {
    if (/^(utm_.*|gclid|fbclid)$/i.test(key)) u.searchParams.delete(key)
  }
  u.searchParams.sort()
  return u.href
}
function checkDuplicate(item, entries, exclude) {
  const key = productKey(item)
  const duplicate = entries.find(other => other !== exclude &&
    (other.url === item.url || productKey(other) === key))
  if (duplicate) throw new Error('登録済みの商品と重複しています（' + duplicate.title + '）。')
}

function scheduleLookup(link,retry = false) {
  if (Links.isA8(link.url)) {
    message('parse-result','A8.netのコードを読み取りました。商品名・価格・分類と個別商品のリンク先を確認してください。')
    return
  }
  const override = $('lookup-url').value.trim()
  const source = Suggestions.destination(override || link.url)
  if (!source) {
    $('alternate').open = true
    message('parse-result',override ? '取得用に直接の商品URLを指定してください。' :
      'リンクを設定しました。転送先を確認できないため、下に商品ページのURLを補足するか、手入力してください。')
    return
  }
  if (location.protocol === 'file:' || $('embedded-shop')) {
    message('parse-result','リンクを設定しました。商品ページを自動で読み取るには本人用プレビューをお使いください。')
    return
  }
  $('parse-result').setAttribute('aria-busy','true')
  message('parse-result',new URL(source).hostname + ' の商品情報を読み取り中…')
  timer = setTimeout(() => readProduct(source,link),retry ? 0 : 450)
}
function extract(retry = false) {
  cancelLookup()
  try {
    const raw = $('paste').value
    let link
    try {
      link = Links.parse(raw.trim() ? raw : $('url').value)
    } catch (err) {
      link = type === 'products' && Suggestions.shared(raw)
      if (!link) throw err
    }
    if (Links.isA8(link.url) && !link.a8Html) throw new Error('A8.netはリンク単体でなく公式広告コード全体が必要です。')
    const changedLink = currentLink?.url !== link.url || lastPaste !== raw
    if (changedLink) {
      a8Mode(!!link.a8Html)
      if (currentLink?.a8Html && !link.a8Html) $('image').value = ''
      if (link.a8Html) $('image').value = link.image
      pageMetadata = null
      $('lookup-url').value = ''
      $('alternate').open = false
      $('url').value = link.url
      if (raw.trim()) $('pixel').value = link.pixel
    }
    currentLink = link
    lastPaste = raw
    dirty = true
    message('error','')
    if (type === 'products') {
      if (changedLink) propose(link)
      scheduleLookup(link,retry)
    } else {
      if (link.title) $('title').value = link.title
      if (raw.trim()) $('image').value = link.image
      message('parse-result','バナーの名前とリンク先をご確認ください。')
    }
    updateMedia()
    return true
  } catch (e) {
    candidates = {}
    updateRevert()
    message('parse-result',e.message,true)
    return false
  }
}
function chooseType(nextType) {
  cancelLookup()
  type = nextType
  const product = type === 'products'
  $('review').hidden = !product
  $('paste-label').textContent = product ? '商品リンクを貼り付けて自動入力' : '広告リンク・タグの貼り付け'
  updateRevert()
  $('alternate').hidden = $('auto-hint').hidden = !product
  $('extract').textContent = product ? '再読み取り' : '自動入力'
  $('category').required = product
  $('product-fields').hidden = !product
  $('banner-fields').hidden = product
  for (const t of types) $(t).ariaPressed = String(type === t)
  $('title-label').textContent = product ? '商品名' : 'バナー名（画像の代替テキスト）'
}
function setForm(nextType, item = null) {
  protectedFields.clear()
  currentLink = null
  pageMetadata = null
  candidates = {}
  autoFilled.clear()
  $('alternate').open = false
  $('entry').reset()
  chooseType(nextType)
  editing = item
  const product = type === 'products'
  $('form-title').textContent = item ? '登録内容を編集' : '新しく登録'
  $('save').textContent = item ? '変更を反映' : '一覧に追加'
  $('reset').textContent = item ? '編集を終了' : '入力クリア'
  $('extra').open = Boolean(item?.brand || item?.keywords)
  $('tracking').open = false
  if (item && product) $('category').value = item.category
  fillSubs()
  if (item) {
    for (const field of fields[type]) $(field).value = item[field] || ''
    if (product) {
      $('price').value = item.price ?? ''
      $('fixed-price').checked = !!item.refresh?.fixed
      $('lookup-url').value = item.refresh?.lookupUrl || ''
    }
    $('enabled').checked = item.enabled !== false
    currentLink = {url:item.url,pixel:item.pixel}
    for (const field of Object.keys(labels)) {
      if ($(field).value) protect(field)
    }
  }
  clearPriceError()
  updateMedia()
  a8Mode(!!item?.a8Html)
  if (item?.a8Html) {
    $('paste').value = item.a8Html
    $('a8-site').value = item.a8Site || ''
    currentLink = Links.parse(item.a8Html)
  }
  lastPaste = $('paste').value
  dirty = false
  message('error','')
  message('parse-result','')
  if (item?.a8Pending) message('parse-result','掲載先の確認待ちです。非公開のまま商品情報を編集できます。')
  renderList()
}
function canLeave() {
  return !dirty || confirm('フォームの未反映の入力を破棄してよろしいですか？')
}
function clearPriceError() {
  $('price').removeAttribute('aria-invalid')
  message('price-error','')
}
function setPrice(item, value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return
  const amount = Links.price(value)
  if (amount === null) throw new Error('商品価格は0以上の整数で入力してください。例：1280、1,280円')
  item.price = amount
}
function validate(item, kind) {
  if (item.a8Pending) {
    if (kind !== 'products' || item.enabled !== false || item.a8Site) throw new Error('確認待ちの商品は非公開で保存してください。')
    const ad = productLink(item.a8Html)
    if (ad.url !== item.url || ad.pixel !== item.pixel || ad.image !== item.image) {
      throw new Error('商品リンクと元のコードが一致しません。')
    }
  } else if (item.a8Html || Links.isA8(item.url)) Links.verifiedCreative(item)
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
function renderReview() {
  const amount = $('price').value.trim()
  const invalid = amount && Links.price(amount) === null
  const url = Links.url($('url').value)
  $('review-name').textContent = $('title').value.trim() || '商品名を入力してください'
  $('review-price').textContent = invalid ? '金額を確認してください' : Links.priceText(amount)
  $('review-price').classList.toggle('unknown',!amount || !!invalid)
  $('review-text').textContent = $('description').value.trim() || '紹介文なし'
  $('review-category').textContent = [$('category').value,$('sub').value].filter(Boolean).join(' / ') || 'カテゴリーを選んでください'
  $('review-link').textContent = url ? new URL(url).hostname : 'リンクを入力してください'
  const busy = $('parse-result').hasAttribute('aria-busy')
  $('review-save').disabled = busy
  $('review-save').textContent = busy ? '読み取り中…' : $('save').textContent
  $('review-note').textContent = busy ? '商品ページを確認しています。' :
    $('enabled').checked ? '商品名・価格・紹介文を掲載先と照らし合わせてください。' : 'この商品は非表示で保存します。'
}
$('review').onclick = () => {
  renderReview()
  $('review-dialog').showModal()
}
for (const button of document.querySelectorAll('[data-edit]')) {
  button.onclick = () => {
    $('review-dialog').close()
    const input = $(button.dataset.edit)
    input.focus({preventScroll:true})
    input.scrollIntoView({block:'center'})
  }
}
$('review-save').onclick = () => {
  $('review-dialog').close()
  $('entry').requestSubmit($('save'))
}
function changed(text) {
  const json = JSON.stringify(data)
  try {
    localStorage.setItem(key, json)
    localStorage.setItem(key + '-base',base)
    localStorage.setItem(key + '-branch',targetBranch)
    status(text + '　この端末に下書きを保存しました。')
  } catch {
    status(text + '　下書きを自動保存できません。「全件を保存」でバックアップしてください。',true)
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
  if (type === 'products') {
    const lookupUrl = $('lookup-url').value.trim()
    if (lookupUrl && !Suggestions.destination(lookupUrl)) {
      $('alternate').open = true
      $('lookup-url').focus()
      message('parse-result','情報取得用の商品ページURLを修正するか、空欄にしてください。',true)
      return
    }
    try { setPrice(item, $('price').value) } catch (e) {
      message('price-error', e.message, true)
      $('price').setAttribute('aria-invalid','true')
      $('price').focus()
      return
    }
    item.refresh = Updates.record(item,editing,{
      lookupUrl, fixed:$('fixed-price').checked, metadata:pageMetadata,
      manual:protectedFields, adImage:!!currentLink?.image
    })
  }
  try {
    if (Links.isA8(item.url)) {
      if (type === 'products' && (!editing || editing.a8Html !== $('paste').value)) productLink($('paste').value)
      if (!$('a8-approved').checked) {
        if (type !== 'products' || item.enabled) throw new Error('A8.netの提携と掲載条件を確認してください。')
        item.a8Pending = true
      }
      item.a8Html = $('paste').value
      item.a8Site = item.a8Pending ? '' : $('a8-site').value.trim()
    }
    validate(item,type)
    if (type === 'products') checkDuplicate(item,data.products,editing)
  } catch (e) { message('error',e.message,true); return }
  if (editing) data[type][data[type].indexOf(editing)] = item
  else data[type].unshift(item)
  $('filter').value = ''
  setForm(type)
  switchPanel('list')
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
  $('total').textContent = data.products.length + data.banners.length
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
      const reason = Updates.reasons[item.refresh?.hidden]
      tag.textContent = item.a8Pending ? '商品リンク・掲載確認待ち（非公開）' :
        label + (item.enabled === false ? reason ? '・' + reason + 'で非表示' : '・非表示' : '')
      const title = document.createElement('strong')
      title.textContent = item.title
      const info = document.createElement('small')
      const dest = item.a8Html && Suggestions.destination(item.url)
      info.textContent = detail + '　' + (dest || new URL(item.url).hostname)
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
          switchPanel('form')
          setForm(kind,item)
          $('form-title').scrollIntoView({block:'start'})
        }),
        action(item.a8Pending ? '確認待ち' : item.enabled === false ? '表示する' : '非表示', () => {
          if (!checkDraft()) return
          item.enabled = item.enabled === false
          if (item.refresh) delete item.refresh.hidden
          if (editing === item) {
            $('enabled').checked = item.enabled
            requirePlacement()
          }
          changed('表示設定を変更しました。')
        }, !!item.a8Pending),
        action('↑', () => move(-1), index === 0 || !!q, '上へ移動'),
        action('↓', () => move(1), index === entries.length - 1 || !!q, '下へ移動'),
        action('削除', () => {
          if (!checkDraft() || !confirm('「' + item.title + '」を削除しますか？')) return
          entries.splice(index,1)
          if (editing === item) setForm(type)
          changed('削除しました。')
        })
      )
      row.append(tag,title)
      if (product) {
        const price = document.createElement('div')
        price.className = 'item-price'
        price.textContent = Links.priceText(item.price) + (item.refresh?.fixed ? '（価格固定）' : '')
        row.append(price)
      }
      row.append(info,buttons)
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
      if (raw.a8Pending) item.a8Pending = true
      for (const field of fields[kind]) item[field] = String(raw[field] ?? '').trim()
      if (raw.a8Html) {
        item.a8Html = raw.a8Html
        item.a8Site = raw.a8Site
      }
      if (kind === 'products') {
        if (item.a8Html) checkDuplicate(item,result.products)
        setPrice(item,raw.price)
        if (raw.refresh) {
          item.refresh = Updates.settings(raw.refresh)
          if (item.enabled) delete item.refresh.hidden
        }
      }
      validate(item,kind)
      result[kind].push(item)
    }
  }
  return result
}
function loadData(source, previousBase = null, branch = targetBranch) {
  try {
    const incoming = parseData(source)
    if (!canLeave() || !confirm('この端末の一覧と下書きを商品 ' + incoming.products.length + '件、バナー ' + incoming.banners.length + '件に置き換えますか？')) return
    data = incoming
    base = previousBase || base
    setTarget(branch)
    switchPanel('list')
    $('filter').value = ''
    $('draft').hidden = true
    setForm('products')
    changed('読み込みました。')
    return true
  } catch (e) { status('読み込めませんでした。' + e.message,true) }
}
function exportData(items = data) {
  if (!checkDraft()) return ''
  if (dirty) {
    switchPanel('form')
    status('入力中の内容があります。「一覧に追加」「変更を反映」または「入力クリア」を押してください。',true)
    return ''
  }
  return 'const catalog = ' + JSON.stringify(items,null,2).replaceAll('<','\\u003c') + ';\n'
}
$('download').onclick = () => {
  if (!exportData()) return
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json;charset=utf-8'}))
  a.download = 'shopping-backup.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href),5000)
  lastExport = JSON.stringify(data)
  status('非表示分を含むバックアップを保存しました。手元で保管してください。')
}
$('copy').onclick = async () => {
  const content = exportData(visibleItems(data))
  if (!content) return
  try {
    await navigator.clipboard.writeText(content)
    status('表示する項目をコピーしました。')
  } catch { status('コピーできません。「GitHubへ」で手動コピーできます。',true) }
}
$('load').onclick = () => $('file').click()
$('file').onchange = async () => {
  const file = $('file').files[0]
  if (!file) return
  $('file').value = ''
  try { loadData(await file.text()) } catch { status('ファイルを読み込めません。',true) }
}
$('entry').oninput = event => {
  dirty = true
  protect(event.target.id)
  updateRevert()
  message('error','')
}
$('price').oninput = clearPriceError
$('category').onchange = fillSubs
$('paste').oninput = () => {
  if ($('paste').value.trim()) extract()
  else {
    cancelLookup()
    if (currentLink?.a8Html) {
      a8Mode(false)
      $('url').value = $('image').value = $('pixel').value = lastPaste = ''
      currentLink = null
      updateMedia()
    }
  }
}
$('a8-site').oninput = () => { $('a8-approved').checked = false; requirePlacement() }
$('extract').onclick = () => extract(true)
$('url').oninput = () => {
  $('paste').value = lastPaste = ''
  if (type !== 'products') return
  cancelLookup()
  if (currentLink?.pixel && $('pixel').value === currentLink.pixel) $('pixel').value = ''
  $('lookup-url').value = ''
  currentLink = null
  pageMetadata = null
  propose({})
  if (Links.url($('url').value)) extract()
}
$('lookup-url').oninput = () => {
  pageMetadata = null
  if (!currentLink || type !== 'products') {
    message('parse-result','先に掲載するリンクを貼り付けてください。',true)
    return
  }
  cancelLookup()
  propose(currentLink)
  scheduleLookup(currentLink)
}
$('filter').oninput = renderList
$('image').oninput = updateMedia
$('pixel').oninput = updateMedia
$('preview').onclick = () => {
  const src = Links.image($('image').value)
  if (!src) { message('error','画像 URL またはパスを確認してください。',true); return }
  const photo = $('photo')
  photo.onload = () => { photo.hidden = false; message('error','') }
  photo.onerror = () => message('error','画像を読み込めません。画像の場所や外部サイトの制限をご確認ください。',true)
  photo.src = src.startsWith('images/') ? '../shopping/' + src : src
}
for (const kind of types) $(kind).onclick = () => {
  if (kind === type) return
  if (editing) {
    if (canLeave()) setForm(kind)
    return
  }
  // A pasted link can be switched between product and banner without entering it again.
  chooseType(kind)
  if ($('paste').value.trim()) {
    currentLink = null
    extract()
  }
}
// Read only the redirect embedded in the original code. Never fetch the link.
function productLink(html) {
  const ad = Links.parse(html)
  const dest = ad.a8Html && Suggestions.destination(ad.url)
  if (!dest || !new URL(ad.url).searchParams.has('a8ejpredirect') ||
      (new URL(dest).pathname === '/' && !new URL(dest).search)) {
    throw new Error('個別ページを指定したA8.net「商品リンク作成」のコード全体が必要です')
  }
  return ad
}

// Keep the submitted markup separate from the editable metadata. Parsing in
// Links.parse uses an inert template; none of the external assets are mounted.
function clearBatch() {
  $('batch-rows').replaceChildren()
  $('batch-review').hidden = true
  $('batch-approved').checked = false
  $('batch-approved').disabled = $('batch-save').disabled = true
  $('a8-report').textContent = ''
}
$('a8-batch').oninput = event => {
  if (event.target === $('batch-tags')) clearBatch()
  if (event.target !== $('batch-approved')) $('batch-approved').checked = false
}
$('batch-read').onclick = () => {
  clearBatch()
  const text = $('batch-tags').value
  if (!text.trim()) {
    $('batch-tags').reportValidity()
    return
  }
  // A complete original may span multiple lines, including the tracking pixel.
  const codes = text.split(/\n(?=[ \t]*<a\s)/i).filter(code => code.trim())
  const known = new Set(data.products.map(productKey))
  const list = $('batch-rows')
  let available = 0
  for (const [index,html] of codes.entries()) {
    const line = $('batch-line').content.firstElementChild.cloneNode(true)
    list.append(line)
    const check = line.querySelector('[name=include]')
    const fields = line.querySelector('.batch-fields')
    const note = line.querySelector('small')
    const label = line.querySelector('legend span')
    label.textContent = (index + 1) + '件目'
    try {
      const ad = productLink(html)
      const info = Suggestions.from(ad)
      const key = productKey(ad)
      label.textContent += '　' + new URL(Suggestions.destination(ad.url) || ad.url).hostname
      if (known.has(key)) throw new Error('商品URLまたは広告リンクの重複')
      known.add(key)
      const title = line.querySelector('[name=title]')
      const category = line.querySelector('[name=category]')
      title.value = info.title
      category.add(new Option('選択してください',''))
      for (const name of departments.keys()) category.add(new Option(name,name))
      category.value = info.category
      line.querySelector('[name=price]').value = info.price ?? ''
      note.textContent = (ad.title || 'コードに商品名がありません。商品名と分類を補ってください。') + '　' + Suggestions.destination(ad.url)
      line.read = () => ({
        html, title:title.value.trim(), category:category.value,
        price:line.querySelector('[name=price]').value, approved:check.checked,
        description:title.value.trim() === info.title ? info.description : ''
      })
      check.onchange = () => {
        for (const input of fields.querySelectorAll('input,select')) input.disabled = !check.checked
      }
      available++
    } catch (e) {
      check.checked = false
      check.disabled = fields.hidden = true
      note.textContent = e.message
      note.className = 'error'
      line.read = () => ({excluded:e.message})
    }
  }
  $('batch-review').hidden = false
  $('batch-approved').disabled = $('batch-save').disabled = !available
  $('a8-report').textContent = codes.length + '件中 ' + available + '件が候補です。まだ登録されていません。'
}
$('a8-batch').onsubmit = event => {
  event.preventDefault()
  if (!checkDraft() || !$('batch-approved').checked || $('batch-review').hidden) return
  const rows = [...$('batch-rows').children].map(line => {
    const entry = line.read()
    if (!entry) return null
    if (!entry.approved) entry.excluded ||= '選択なし'
    if (entry.approved && !entry.title) entry.excluded = '商品名なし'
    if (entry.approved && !entry.category) entry.excluded = '分類未選択'
    return {...entry, company:$('batch-company').value, site:$('batch-site').value.trim()}
  })
  try {
    const saved = importA8(rows, true)
    for (const index of saved) {
      const line = $('batch-rows').children[index]
      line.disabled = true
      line.querySelector('[name=include]').checked = false
      line.querySelector('[name=include]').disabled = true
      line.querySelector('legend span').textContent += '　追加済み'
      line.read = () => null
    }
    $('batch-approved').checked = false
    $('batch-save').disabled = !$('batch-rows').querySelector('[name=include]:enabled')
  } catch (e) { $('a8-report').textContent = e.message }
}

function importA8(rows, fromPaste = false) {
  if (dirty || editing || !checkDraft()) throw new Error('編集中の内容を保存してから取り込んでください。')
  if (!Array.isArray(rows) || !rows.length) throw new Error('商品データをJSONの配列で指定してください。')
  const accepted = [], saved = [], errors = [], companies = new Set()
  const known = new Set(data.products.map(productKey))
  const urls = new Set(data.products.map(item => item.url))
  for (const [index,row] of rows.entries()) {
    if (fromPaste && !row) continue
    try {
      if (typeof row?.excluded === 'string' && row.excluded) throw new Error(row.excluded)
      if (!row || row.approved !== true) throw new Error('提携・掲載条件の確認待ち')
      if (typeof row.company !== 'string' || !row.company.trim()) throw new Error('会社名なし')
      const ad = productLink(row.html)
      if (['title','brand','category','sub','description'].some(field => row[field] != null && typeof row[field] !== 'string')) {
        throw new Error('商品名・ブランド・分類・説明は文字列を指定してください')
      }
      const info = Suggestions.from({title:row.title || ad.title})
      const item = {id:crypto.randomUUID(), created:Date.now(), enabled:true,
        a8Site:row.site, a8Html:ad.a8Html, url:ad.url, pixel:ad.pixel, image:ad.image,
        title:String(row.title || info.title || '').trim(), category:row.category || info.category,
        sub:row.sub || (row.category && row.category !== info.category ? '' : info.sub),
        description:String(row.description || ''), brand:String(row.brand || ''), keywords:''}
      setPrice(item,row.price)
      validate(item,'products')
      const key = productKey(item)
      if (known.has(key) || urls.has(item.url)) throw new Error('商品URLまたは広告リンクの重複')
      known.add(key)
      urls.add(item.url)
      companies.add(row.company.normalize('NFKC').trim())
      accepted.push(item)
      saved.push(index)
    } catch (err) {
      errors.push((index + 1) + '件目　' + (typeof row?.title === 'string' && row.title ? row.title.slice(0,80) + '　' : '') + err.message)
    }
  }
  if (accepted.length) {
    data.products = accepted.concat(data.products)
    $('filter').value = ''
    changed('A8.netの商品を下書きに追加しました。')
  }
  $('a8-report').textContent = [companies.size + '社・' + accepted.length + '商品を追加、未登録 ' + errors.length + '件',...errors].join('\n')
  return saved
}
$('a8-file').onchange = async event => {
  const file = event.target.files[0]
  event.target.value = ''
  if (!file || !checkDraft()) return
  try {
    const rows = JSON.parse(await file.text())
    importA8(rows)
  } catch (e) { $('a8-report').textContent = '読み込み失敗　' + e.message }
}

$('reset').onclick = () => { if (canLeave()) setForm(type) }
$('restore').onclick = () => {
  let previousBase
  let branch
  try {
    previousBase = localStorage.getItem(key + '-base')
    branch = localStorage.getItem(key + '-branch')
  } catch {}
  loadData(draft, previousBase || base, branch === 'main' ? 'main' : 'shopping-catalog')
}
$('dismiss').onclick = () => {
  if (!confirm('前回の下書きを破棄しますか？')) return
  try { for (const suffix of ['', '-base', '-branch']) localStorage.removeItem(key + suffix) } catch {}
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

// Search both levels without scrolling through long native select menus.
function searchCategories() {
  const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96))
  const terms = normalize($('needle').value.trim()).split(/\s+/)
  const list = $('choices')
  list.replaceChildren()
  for (const category of categories) {
    const prefix = category.name + ' ' + category.aliases
    const match = value => terms.every(word => normalize(value).includes(word))
    const add = sub => {
      list.append(action(category.name + (sub ? ' / ' + sub : ''), () => {
        protect('category')
        $('category').value = category.name
        fillSubs()
        $('sub').value = sub
        dirty = true
        $('picker').close()
      }))
    }
    if (match(prefix)) add('')
    if (terms[0]) {
      for (const sub of category.subs) {
        if (match(sub) || (!match(prefix) && match(prefix + ' ' + sub))) add(sub)
      }
    }
  }
  if (!list.childElementCount) list.textContent = '該当するカテゴリーがありません。'
  list.scrollTop = 0
}
$('find-category').onclick = () => {
  $('needle').value = ''
  searchCategories()
  $('picker').showModal()
  $('needle').focus()
}
$('needle').oninput = searchCategories

// GitHub authenticates writers on its own domain. This tool only reads public data.
const repo = 'yuushou-dct/yuushou-dct.github.io'
const filePath = 'shopping/data.js'
async function readBranch() {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(),10000)
  try {
    // Only an existing catalog on main can be updated. Never create a public site here.
    for (const branch of ['main','shopping-catalog']) {
      const path = 'https://api.github.com/repos/' + repo + '/contents/' + filePath + '?ref=' + branch
      const response = await fetch(path,{
        headers: {Accept:'application/vnd.github.raw+json'},
        signal:controller.signal, credentials:'omit', cache:'no-store', referrerPolicy:'no-referrer'
      })
      if (response.status === 404 && branch === 'main') continue
      if (!response.ok) throw new Error('GitHub ' + response.status)
      const items = visibleItems(parseData(await response.text()))
      return {branch,items,json:JSON.stringify(items)}
    }
  } finally {
    clearTimeout(timer)
  }
}
function rememberBase(remote) {
  base = remote.json
  setTarget(remote.branch)
  lastExport = JSON.stringify(data)
  try {
    localStorage.setItem(key + '-base',base)
    localStorage.setItem(key + '-branch',targetBranch)
  } catch {}
}
$('sync').onclick = async () => {
  $('sync').disabled = true
  status('GitHubの掲載データを確認しています。')
  try {
    const remote = await readBranch()
    if (remote.json === JSON.stringify(visibleItems(data)) && $('draft').hidden) {
      rememberBase(remote)
      status('表示分は最新データと一致しています。')
      return
    }
    // Keep entries hidden locally across refreshes unless the ID exists on GitHub.
    const incoming = structuredClone(remote.items)
    const local = $('draft').hidden ? data : parseData(draft)
    const previous = new Map(local.products.map(item => [item.id,item]))
    for (const item of incoming.products) Updates.mergeLocal(item,previous.get(item.id))
    const ids = new Set(types.flatMap(kind => incoming[kind].map(item => item.id)))
    for (const kind of types) {
      incoming[kind].push(...local[kind].filter(item => item.enabled === false && !ids.has(item.id)))
    }
    status('GitHubから取得しました。')
    if (loadData(JSON.stringify(incoming),remote.json,remote.branch)) rememberBase(remote)
  } catch {
    status('GitHubを読み込めませんでした。通信状況を確認して再試行してください。',true)
  } finally {
    $('sync').disabled = false
  }
}
async function handoff() {
  const items = visibleItems(data)
  const content = exportData(items)
  if (!content) return
  $('output').value = ''
  $('manual').hidden = true
  $('steps').hidden = true
  $('edit-link').removeAttribute('href')
  $('destination').textContent = ''
  $('summary').textContent = '商品 ' + items.products.length + '件・バナー ' + items.banners.length + '件（非表示は除外）'
  message('copied','')
  message('check','最新の掲載データを確認中…')
  $('handoff').showModal()
  const attempt = Symbol()
  $('handoff').attempt = attempt
  try {
    const remote = await readBranch()
    if (attempt !== $('handoff').attempt || !$('handoff').open) return
    const live = remote.branch === 'main'
    const root = 'https://github.com/' + repo
    const path = '/' + remote.branch + '/' + filePath
    $('current').href = root + '/blob' + path
    $('destination').textContent = live
      ? '公開用です。main への保存で一般向けサイトが更新されます。'
      : '作業用です。サイトは公開されません。'
    if (remote.json === JSON.stringify(items)) {
      rememberBase(remote)
      message('check','GitHubの表示分と一致しています。保存操作は不要です。')
      return
    }
    if (remote.branch !== targetBranch || remote.json !== base) {
      message('check','保存先またはデータが変わりました。上書きを避けるため、「全件を保存」で下書きを保管してから「GitHubから読込」で最新の内容を取り込んでください。',true)
      return
    }
    $('branch').textContent = remote.branch
    $('edit-link').href = root + '/edit' + path
    $('output').value = content
    message('check','以下の手順で表示分を更新します。非表示の項目はこの端末に残ります。')
    $('steps').hidden = false
  } catch {
    if (attempt !== $('handoff').attempt) return
    message('check','最新の状態を確認できません。通信状況を確認してもう一度お試しください。',true)
  }
}
$('github').onclick = $('to-github').onclick = handoff
$('copy-to-github').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('output').value)
    message('copied','コピーしました。次はGitHubの編集画面へ進んでください。')
  } catch {
    $('manual').hidden = false
    $('output').focus()
    $('output').select()
    $('output').setSelectionRange(0,$('output').value.length)
    message('copied','自動コピーできません。選択した範囲を手動でコピーしてください。',true)
  }
}

// Preview only after a user gesture. Drafts stay in the editor's frame.
const frame = $('viewer').querySelector('iframe')
$('view').hidden = location.protocol === 'file:' && !document.getElementById('embedded-shop')
$('view').onclick = () => {
  if (!exportData()) return
  const remoteImages = types.some(t => data[t].some(item => item.enabled && !item.a8Html && Links.url(item.image)))
  if (remoteImages && !confirm('外部の広告画像を配信元から読み込んでプレビューしますか？')) return
  frame.catalogPreview = visibleItems(data)
  if ($('embedded-shop')) frame.srcdoc = $('embedded-shop').value
  else frame.src = '../shopping/index.html'
  $('viewer').showModal()
}
$('viewer').onclose = () => {
  frame.removeAttribute('srcdoc')
  frame.removeAttribute('src')
  delete frame.catalogPreview
}

// One click checks the saved list. Only the final batch is applied, so cancellation
// or a changed list never leaves partially updated products in the editor.
async function lookupForUpdate(url,signal) {
  const request = new AbortController()
  const abort = () => request.abort()
  signal.addEventListener('abort',abort,{once:true})
  const timeout = setTimeout(abort,16000)
  try {
    const response = await fetch('./product-info',{
      method:'POST', signal:request.signal, credentials:'same-origin',
      headers:{'Content-Type':'application/json','X-Catalog-Editor':'lookup'},
      body:JSON.stringify({url,refresh:true})
    })
    const result = await response.json()
    return response.ok ? result : {error:result.error || '取得できませんでした'}
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort',abort)
  }
}
const refreshDialog = $('update-dialog')
const changeLabels = {changed:'更新',hidden:'非表示',restored:'再表示',check:'要確認',unchanged:'変更なし'}
let batch = null
let undoBatch = null
function renderReport(reports,previous) {
  const modified = reports.filter(r => ['changed','hidden','restored'].includes(r.state))
  const checks = reports.filter(r => r.state === 'check' || r.uncertain)
  const summary = ['確認 ' + reports.length + '件']
  for (const state of ['changed','hidden','restored']) {
    const count = modified.filter(r => r.state === state).length
    if (count) summary.push(changeLabels[state] + ' ' + count + '件')
  }
  if (!modified.length) summary.push('変更なし')
  if (checks.length) summary.push('要確認 ' + checks.length + '件')
  $('update-title').textContent = 'アップデート結果'
  $('update-summary').textContent = summary.join('　')
  $('update-note').textContent = modified.length
    ? '下書きに反映しました。非表示の商品も管理用の一覧には残ります。'
    : '価格や販売状況を確認できない項目は、前の情報を保持します。'
  const list = $('update-list')
  const changes = document.createDocumentFragment()
  // Unchanged records without notices stay in the main list.
  for (const {item,state,notes} of reports) {
    if (!notes.length) continue
    const row = document.createElement('div')
    row.className = 'change-row'
    const tag = document.createElement('b')
    tag.dataset.state = state
    tag.textContent = changeLabels[state]
    const title = document.createElement('strong')
    title.textContent = item.title
    const info = document.createElement('span')
    info.textContent = notes.join(' ／ ')
    row.append(tag,title,info)
    changes.append(row)
  }
  list.replaceChildren(changes)
  list.scrollTop = 0
  $('update-stop').textContent = '閉じる'
  $('update-actions').hidden = false
  $('undo-update').hidden = !modified.length
  undoBatch = modified.length ? {before:previous,after:JSON.stringify(data.products)} : null
  const time = new Date().toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'})
  message('update-status',time + '　' + summary.join('　'))
  $('show-report').hidden = false
}
function stopBatch() {
  if (batch) {
    batch.abort()
    message('update-status','更新を中止しました。商品情報は変更していません。')
  }
  refreshDialog.close()
}
$('update-stop').onclick = stopBatch
refreshDialog.oncancel = e => { e.preventDefault(); stopBatch() }
$('updated-list').onclick = () => {
  refreshDialog.close()
  $('filter').value = ''
  renderList()
  switchPanel('list')
  $('list-panel').scrollIntoView({block:'start'})
}
$('show-report').onclick = () => {
  $('undo-update').hidden = !undoBatch || undoBatch.after !== JSON.stringify(data.products) || dirty
  refreshDialog.showModal()
}
$('undo-update').onclick = () => {
  if (!undoBatch || undoBatch.after !== JSON.stringify(data.products) || dirty) return
  data.products = undoBatch.before
  undoBatch = null
  refreshDialog.close()
  $('show-report').hidden = true
  setForm(type)
  changed('アップデート前の一覧に戻しました。')
  message('update-status','アップデートを取り消しました。')
}
$('update-products').onclick = async () => {
  if (batch || !checkDraft()) return
  if (dirty || $('sync').disabled) {
    message('update-status',dirty ? '入力中の商品・バナーを一覧に反映するか、入力をクリアしてください。' : '読み込みが終わるまでお待ちください。',true)
    return
  }
  if (!data.products.length) {
    message('update-status','商品がまだありません。先に商品を一覧に追加してください。')
    return
  }
  if (location.protocol === 'file:' || $('embedded-shop')) {
    message('update-status','更新にはオンラインの本人用管理画面をお使いください。',true)
    return
  }
  const before = data.products
  const controller = new AbortController()
  batch = controller
  $('update-products').disabled = true
  $('show-report').hidden = true
  $('update-title').textContent = '商品情報を更新中'
  $('update-stop').textContent = '中止'
  $('update-actions').hidden = true
  $('update-list').replaceChildren()
  $('update-note').textContent = 'この画面を開いたままお待ちください。中止すると変更は残りません。'
  $('update-progress').max = before.length
  const progress = n => {
    $('update-progress').value = n
    $('update-summary').textContent = n + ' / ' + before.length + ' 件を確認'
  }
  progress(0)
  refreshDialog.showModal()
  try {
    const reports = await Updates.run(before,lookupForUpdate,controller.signal,progress)
    if (!reports || controller.signal.aborted) return
    if (data.products !== before || dirty) throw new Error('List changed')
    const after = reports.map(r => r.item)
    if (JSON.stringify(after) !== JSON.stringify(before)) {
      data.products = after
      setForm(type)
      changed('商品情報を確認しました。')
    }
    renderReport(reports,before)
  } catch {
    refreshDialog.close()
    message('update-status','更新できませんでした。現在の一覧を確認してから再試行してください。',true)
  } finally {
    batch = null
    $('update-products').disabled = false
  }
}
