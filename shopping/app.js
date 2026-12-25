'use strict'
const $ = selector => document.querySelector(selector)
// The editor can supply its in-memory draft to a same-origin frame.
const draftPreview = window.frameElement?.catalogPreview
const source = draftPreview || catalog
// Mount the original ad only on the reviewed catalog page. Never build a second
// link or pixel from its fields. Reuse the same placement in the detail dialog.
const placements = new WeakMap()
const adObserver = new IntersectionObserver(entries => {
  for (const {target,isIntersecting} of entries) {
    if (!isIntersecting || !target.isConnected || !placements.has(target)) continue
    adObserver.unobserve(target)
    target.replaceChildren(placements.get(target))
    placements.delete(target)
  }
})
function a8Placement(item) {
  const area = node('div','a8-placement')
  const url = location.protocol === 'https:' ? new URL('.',location.href) : location
  if (draftPreview || url.protocol !== 'https:' || url.href !== item.a8Site ||
      !['','index.html'].includes(location.pathname.slice(url.pathname.length))) {
    area.textContent = 'A8.net 広告（確認用・通信なし）'
    return area
  }
  const fragment = Links.verifiedCreative(item)
  placements.set(area,fragment)
  adObserver.observe(area)
  return area
}
function eligible(item) {
  if (item.enabled === false || !item.title || !Links.url(item.url)) return false
  if (!Links.isA8(item.url) && !item.a8Html) return true
  try { return !!Links.verifiedCreative(item) } catch { return false }
}

const products = source.products.filter(eligible)
  .map(item => ({...item, price:Links.price(item.price)}))
const banners = source.banners.filter(eligible)
const departments = new Map(categories.map(c => [c.name, c]))
let favorites = new Set()
try { if (!draftPreview) favorites = new Set(JSON.parse(localStorage.yuushouShopping || '[]')) } catch {}
let state
let results = []
const pageSize = 30
const normal = text => text.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96))
function matches(text, query) {
  const source = normal(text)
  return normal(query).trim().split(/\s+/).every(term => source.includes(term))
}
function node(tag, className = '', text = '') {
  const el = document.createElement(tag)
  el.className = className
  el.textContent = text
  return el
}
function btn(label, action, css = '') {
  const el = node('button', css, label)
  el.type = 'button'
  el.onclick = action
  return el
}
function icon(name) {
  const i = node('i')
  i.dataset.lucide = name
  return i
}
function drawIcons() {
  lucide.createIcons({attrs: {'aria-hidden': 'true'}})
}
function categoryIcon(c) {
  const bg = node('span', 'bubble tone-' + (categories.indexOf(c) % 8))
  bg.append(icon(c.icon))
  return bg
}
function closeOverlays() {
  for (const d of document.querySelectorAll('dialog[open]')) d.close()
  $('#suggestions').hidden = true
}
function navigate(next = {}) {
  const params = new URLSearchParams()
  for (const key of ['cat', 'sub', 'q', 'fav', 'scene']) {
    if (next[key]) params.set(key, next[key])
  }
  const url = new URL(location.href)
  if (location.protocol === 'file:') url.hash = params.toString()
  else url.search = params.toString()
  if (!draftPreview) history.pushState(null, '', url)
  render(draftPreview ? params : null)
  window.scrollTo(0, 0)
}
function readState(params) {
  const p = params || new URLSearchParams(location.protocol === 'file:' ? location.hash.slice(1) : location.search)
  const department = departments.get(p.get('cat'))
  const cat = department?.name || ''
  const sub = department?.subs.includes(p.get('sub')) ? p.get('sub') : ''
  const q = (p.get('q') || '').trim().slice(0,120)
  const fav = p.get('fav') === 'true'
  const scene = !cat && !fav && !q && Object.hasOwn(stories,p.get('scene')) ? p.get('scene') : ''
  return { cat, sub, q, fav, scene, home: !cat && !q && !fav && !scene }
}

// Category names, common alternative spellings and subcategories share the same search rules.
function categoryMatches(c, q) {
  return matches([c.name, c.aliases, ...c.subs].join(' '), q)
}
function productMatches(p, q) {
  return matches([p.title, p.brand, p.description, p.keywords, p.category, p.sub, departments.get(p.category)?.aliases].join(' '), q)
}
// Sort the whole filtered list before limiting suggestions or splitting it into pages.
// Stable sorting keeps the editor's order for ties, including products without prices.
function sortItems(items) {
  const order = $('#sort').value
  if (order === 'price-asc' || order === 'price-desc') {
    const direction = order === 'price-asc' ? 1 : -1
    items.sort((a,b) => {
      if (a.price === null || b.price === null) {
        return Number(a.price === null) - Number(b.price === null)
      }
      return direction * (a.price - b.price)
    })
  } else if (order === 'title') {
    items.sort((a,b) => a.title.localeCompare(b.title,'ja'))
  } else if (order === 'recent') {
    items.sort((a,b) => b.created - a.created)
  }
}
function priceLabel(p) {
  return node('span', p.price === null ? 'price unknown' : 'price', Links.priceText(p.price))
}
function pickCategory(c, sub = '') {
  navigate({cat: c.name, sub})
}
const av = 'テレビ・オーディオ・カメラ'
const furniture = 'インテリア・家具'
const outdoors = 'スポーツ・アウトドア'
const pc = 'パソコン・周辺機器'
const shoes = '靴・シューズ'
const stories = {
  coffee: {
    title:'朝のコーヒー', label:'MORNING COFFEE',
    copy:'お気に入りの豆とマグカップで、朝の一杯を楽しもう。',
    keywords:['コーヒー','珈琲','エスプレッソ','マグカップ','ケトル','ドリップ','ミルクフォーマー','パン・シリアル','クロワッサン'],
    categories:['水・飲料','キッチン・食器','家電・デジタル','食品']
  },
  desk: {
    title:'デスクまわり', label:'WORK SPACE',
    copy:'手になじむキーボードから、読書にちょうどいい照明まで。',
    keywords:['デスク','パソコン','キーボード','モニター','ノートPC','マウス','ヘッドホン','照明','オフィスチェア'],
    categories:[pc,'文房具・オフィス用品',furniture,av]
  },
  weekend: {
    title:'週末のキャンプ', label:'WEEKEND CAMP',
    copy:'テントを張って、ランタンを灯して。今度の週末は外で過ごそう。',
    keywords:['キャンプ','テント','ランタン','焚き火','バーベキュー','登山','トレッキング','寝袋','タープ','アウトドアチェア','リュック'],
    categories:[outdoors,'バッグ・ファッション小物','キッチン・食器','車・バイク用品']
  }
}
const spotlight = [
  ['CITY STYLE','好きな色で、','街へ出よう。','ファッション','ファッション'],
  ['SNEAKER COLLECTION','もっと軽く、','もっと自由に。','シューズ', shoes],
  ['SOUND SELECTION','好きな音と、','暮らす。','オーディオ', av],
  ['INTERIOR PICKS','わが家の、','特等席を。','インテリア', furniture]
]
// Labels follow the order of the photo tiles in images/feature/cats.webp.
const tiles = [
  ['オーディオ', av], ['ファッション','ファッション'], ['カメラ',av,'デジタルカメラ・一眼カメラ'],
  ['インテリア',furniture], ['美容・コスメ','美容・コスメ'], ['食品','食品'], ['アウトドア',outdoors],
  ['バッグ','バッグ・ファッション小物']
]
function setupSpotlight() {
  const guide = $('#guide')
  const pictures = guide.querySelectorAll('.art')
  let current = 0
  const number = i => String(i).padStart(2,'0')
  const selectors = spotlight.map((slide,i) => {
    const button = btn(slide[3], () => show(i))
    button.setAttribute('aria-controls','guide')
    const index = node('span','',number(i + 1))
    index.setAttribute('aria-hidden','true')
    button.prepend(index)
    return button
  })
  $('#features').append(...selectors)
  $('#slide-count').textContent = number(spotlight.length)
  guide.style.setProperty('--total',spotlight.length)
  function show(index) {
    current = (index + spotlight.length) % spotlight.length
    const [topic,line1,line2,label,category] = spotlight[current]
    pictures.forEach((art,i) => art.classList.toggle('active',i === current))
    selectors.forEach((button,i) => button.setAttribute('aria-pressed',String(i === current)))
    $('#guide-topic').textContent = topic
    $('#guide h1').replaceChildren(line1, node('br'), line2)
    $('#guide-link span').textContent = label + 'を見る'
    $('#guide-link').onclick = () => pickCategory(departments.get(category))
    $('#slide-number').textContent = number(current + 1)
    guide.style.setProperty('--position', current)
  }
  $('#guide-prev').onclick = () => show(current - 1)
  $('#guide-next').onclick = () => show(current + 1)
  guide.onkeydown = e => {
    if (e.key === 'ArrowLeft') show(current - 1)
    if (e.key === 'ArrowRight') show(current + 1)
  }
  let start
  guide.addEventListener('touchstart', e => {
    start = e.touches.length === 1 ? e.touches[0] : null
  }, {passive:true})
  guide.addEventListener('touchmove', e => {
    if (!start || !e.cancelable) return
    const dx = e.touches[0].clientX - start.clientX
    const dy = e.touches[0].clientY - start.clientY
    if (Math.abs(dx) > Math.max(8, Math.abs(dy) * 1.5)) e.preventDefault()
  }, {passive:false})
  guide.addEventListener('touchcancel', () => { start = null })
  guide.addEventListener('touchend', e => {
    if (!start) return
    const dx = e.changedTouches[0].clientX - start.clientX
    const dy = e.changedTouches[0].clientY - start.clientY
    if (Math.abs(dx) > Math.max(45,Math.abs(dy)*1.5)) show(current + (dx < 0 ? 1 : -1))
    start = null
  }, {passive:true})
  show(0)
}
function setupDiscovery() {
  setupSpotlight()
  tiles.forEach(([label,category,sub],i) => {
    const photo = node('span','tile-art')
    photo.style.backgroundPosition = ((i % 4) * 100/3) + '% ' + (i < 4 ? '0%' : '100%')
    const tile = btn(label, () => pickCategory(departments.get(category),sub),'tile')
    tile.prepend(photo)
    $('#tiles').append(tile)
  })
  for (const [key,scene] of Object.entries(stories)) {
    const card = btn('', () => navigate({scene:key}), 'story ' + key)
    const title = node('span','story-title',scene.title)
    title.prepend(node('small','',scene.label))
    card.append(title,icon('arrow-up-right'))
    $('#scenes').append(card)
  }
  if (!products.length) $('#departments').after($('#stories'))
}
function updateFavorites() {
  const total = products.filter(p => favorites.has(p.id)).length
  $('#saved-count').textContent = total
  $('#saved-count').hidden = !total
}

function setupNavigation() {
  $('.logo').onclick = e => { e.preventDefault(); navigate() }
  $('#up').onclick = () => window.scrollTo(0, 0)
  $('#favorites').onclick = () => navigate({fav: !state.fav})
  $('#jump').hidden = !products.length
  $('#jump').onclick = () => {
    if (!state.home) navigate()
    $('#heading').focus({preventScroll:true})
    $('#list').scrollIntoView({block:'start'})
  }
  setupDiscovery()
  updateFavorites()
  const labels = ['家電・デジタル','パソコン','ファッション','食品','美容・コスメ','インテリア','日用品','スポーツ']
  categories.forEach((c, i) => {
    $('#scope').add(new Option(c.name, c.name))
    if (i < labels.length) {
      const link = btn(labels[i], () => pickCategory(c))
      link.dataset.cat = c.name
      $('nav').append(link)
    }
  })
  for (const b of document.querySelectorAll('.directory')) b.onclick = openDirectory
  for (const b of document.querySelectorAll('.close')) b.onclick = () => b.closest('dialog').close()
  $('#category-search').oninput = () => {
    const selected = $('#groups [aria-pressed=true]')
    listCategories(selected === $('#groups').firstChild ? '' : selected.textContent)
  }
  const input = $('#query')
  const placeholder = input.placeholder
  new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width
    input.placeholder = width < 182 ? '商品を検索' : width < 300 ? '商品名・ブランドで検索' : placeholder
  }).observe(input)
  $('#search').onsubmit = e => {
    e.preventDefault()
    input.blur()
    const cat = $('#scope').value
    navigate({q: $('#query').value.trim(), cat, sub: state.cat === cat ? state.sub : '', fav: state.fav})
  }
  $('#scope').onchange = suggest
  $('#query').oninput = suggest
  $('#query').onfocus = suggest
  $('#search').onkeydown = e => {
    if (e.key === 'Escape' && !$('#suggestions').hidden) {
      e.preventDefault()
      $('#suggestions').hidden = true
    }
  }
  document.addEventListener('click', e => {
    if (!$('#search').contains(e.target)) $('#suggestions').hidden = true
  })
  $('#search').onfocusout = e => {
    if (e.relatedTarget && !$('#search').contains(e.relatedTarget)) $('#suggestions').hidden = true
  }
  $('#sort').onchange = listProducts
  $('#more').onclick = appendProducts
  window.onpopstate = () => render()
}
function suggest() {
  const q = $('#query').value.trim()
  const box = $('#suggestions')
  box.replaceChildren()
  box.hidden = true
  if (!q) return
  const cat = $('#scope').value
  const choices = categories.filter(c => (!cat || cat === c.name) && categoryMatches(c, q))
  for (const c of choices.slice(0,3)) {
    const sub = c.subs.find(s => matches(s, q)) || ''
    const b = btn(sub ? c.name + ' / ' + sub : c.name, () => pickCategory(c, sub))
    b.prepend(icon('layers'))
    box.append(b)
  }
  const items = products.filter(p => (!cat || cat === p.category) && (!state.fav || favorites.has(p.id)) &&
    (!state.sub || cat !== state.cat || p.sub === state.sub) && productMatches(p, q))
  sortItems(items)
  for (const p of items.slice(0,4)) {
    const b = btn(p.title, () => showProduct(p))
    b.prepend(icon('search'))
    if (p.price !== null) b.append(priceLabel(p))
    box.append(b)
  }
  box.hidden = !box.childElementCount
  drawIcons()
}

function openDirectory() {
  $('#category-search').value = ''
  listCategories()
  $('#directory').showModal()
  $('#groups').scrollLeft = 0
  if (matchMedia('(pointer:fine)').matches) $('#category-search').focus()
}
function listCategories(group = '') {
  const query = $('#category-search').value.trim()
  const groups = $('#groups')
  const list = $('#category-list')
  groups.replaceChildren()
  list.replaceChildren()
  for (const name of ['', ...new Set(categories.map(c => c.group))]) {
    const b = btn(name || 'すべて', () => listCategories(name), 'chip')
    b.ariaPressed = String(group === name)
    groups.append(b)
  }
  const selectedGroup = groups.querySelector('[aria-pressed="true"]')
  groups.scrollLeft = selectedGroup.offsetLeft - groups.offsetLeft - 10
  for (const c of categories) {
    if ((group && c.group !== group) || !categoryMatches(c, query)) continue
    const box = node('article')
    const title = btn(c.name, () => pickCategory(c))
    title.prepend(categoryIcon(c))
    title.append(icon('chevron-right'))
    const links = node('div', 'sublinks')
    for (const s of c.subs) {
      const b = btn(s, () => pickCategory(c, s))
      if (query && matches(s, query)) b.className = 'matched'
      links.append(b)
    }
    box.append(title, links)
    list.append(box)
  }
  if (!list.childElementCount) list.append(node('p', '', '一致するカテゴリーがありません。'))
  list.scrollTop = 0
  drawIcons()
}

function affiliateLink(item) {
  const a = node('a')
  if (draftPreview) {
    a.setAttribute('aria-disabled', 'true')
    a.title = 'プレビューでは広告先に移動しません'
    return a
  }
  a.href = Links.url(item.url)
  a.target = '_blank'
  a.rel = 'sponsored nofollow noopener'
  return a
}
// Count an impression only after a placement has entered the viewport.
// Never load pixels in a local file or the editor.
const impressions = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (!isIntersecting) continue
    impressions.unobserve(target)
    const pixel = new Image(1, 1)
    pixel.alt = ''
    pixel.className = 'pixel'
    pixel.src = target.dataset.pixel
    target.append(pixel)
  }
})
function observe(el, item) {
  if (draftPreview || location.protocol !== 'https:' || !Links.url(item.pixel)) return
  el.dataset.pixel = item.pixel
  impressions.observe(el)
}
function imageFor(item, css, fallback) {
  const frame = node('span', css)
  frame.append(fallback)
  if (Links.image(item.image)) {
    const img = new Image()
    img.alt = item.title
    img.onerror = () => { img.remove(); fallback.hidden = false }
    img.loading = 'lazy'
    fallback.hidden = true
    img.src = item.image
    frame.append(img)
  }
  return frame
}
function renderAd(slot, items, index = 0) {
  const block = $('#' + slot + '-ads')
  const old = block.querySelector('a')
  if (old) impressions.unobserve(old)
  block.querySelectorAll('.a8-placement').forEach(el => adObserver.unobserve(el))
  block.replaceChildren()
  block.hidden = items.length === 0
  if (block.hidden) return
  const ad = items[index]
  const controls = node('div','ad-controls')
  controls.append(node('small', 'ad-tag', '広告'))
  if (items.length > 1) {
    const step = offset => renderAd(slot, items, (index + offset + items.length) % items.length)
    const prev = btn('', () => step(-1))
    const next = btn('', () => step(1))
    prev.ariaLabel = '前の広告'
    next.ariaLabel = '次の広告'
    prev.append(icon('chevron-left'))
    next.append(icon('chevron-right'))
    controls.append(prev, node('span', '', (index + 1) + ' / ' + items.length), next)
  }
  if (ad.a8Html) {
    block.append(controls,a8Placement(ad))
    drawIcons()
    return
  }
  const link = affiliateLink(ad)
  link.ariaLabel = '広告 ' + ad.title + '（別タブで開く）'
  const text = node('strong', '', ad.title)
  text.append(icon('external-link'))
  link.append(imageFor(ad, 'banner', text))
  block.append(controls, link)
  observe(link, ad)
  drawIcons()
}
function productImage(p) {
  const bg = node('span', 'placeholder')
  bg.append(icon(departments.get(p.category)?.icon || 'package'))
  return imageFor(p, 'photo', bg)
}
function showProduct(p, placement) {
  $('#suggestions').hidden = true
  const box = node('article')
  const title = node('h2', '', p.title)
  title.id = 'product-title'
  let link = node('span')
  let photo
  if (p.a8Html) {
    const original = placement?.parentNode
    photo = placement || a8Placement(p)
    $('#detail').onclose = () => {
      if (original?.isConnected) original.prepend(photo)
      else {
        adObserver.unobserve(photo)
        photo.remove()
      }
    }
  } else {
    photo = productImage(p)
    link = affiliateLink(p)
    link.className = 'primary'
    link.append('掲載先を見る', icon('external-link'))
    $('#detail').onclose = null
  }
  box.append(node('small', 'ad-tag', '広告'), node('p', 'meta', [p.category, p.sub, p.brand].filter(Boolean).join(' / ')),
    title, priceLabel(p), node('p', 'description', p.description), link,
    node('small', 'note', draftPreview ? 'プレビューでは外部サイトに移動しません。' : '最新の価格や送料は掲載先でご確認ください。'))
  $('#info').replaceChildren(photo, box)
  $('#detail').showModal()
  drawIcons()
}
function productCard(p) {
  const card = node('article','card')
  const placement = p.a8Html ? a8Placement(p) : null
  const button = btn('', () => showProduct(p,placement), 'product')
  if (!placement) button.append(productImage(p))
  button.append(node('small','meta',p.brand || p.sub || p.category), node('strong','',p.title), priceLabel(p))
  const heart = btn('', () => {
    if (favorites.has(p.id)) favorites.delete(p.id)
    else favorites.add(p.id)
    try { if (!draftPreview) localStorage.yuushouShopping = JSON.stringify([...favorites]) } catch {}
    heart.ariaPressed = String(favorites.has(p.id))
    updateFavorites()
    if (state.fav) listProducts()
  }, 'heart')
  heart.append(icon('heart'))
  heart.ariaLabel = p.title + 'のお気に入り'
  heart.ariaPressed = String(favorites.has(p.id))
  if (placement) {
    card.classList.add('a8-card')
    button.append(node('span','a8-more','商品詳細を見る'))
    card.append(placement,button,heart,node('small','ad-tag','広告'))
    return card
  }
  const link = affiliateLink(p)
  link.append('掲載先へ',icon('external-link'))
  link.ariaLabel = p.title + 'の掲載先へ（広告・別タブ）'
  card.append(button, heart, node('small','ad-tag','広告'), link)
  observe(card, p)
  return card
}
function appendProducts() {
  const grid = $('#grid')
  const offset = grid.childElementCount
  for (const p of results.slice(offset, offset + pageSize)) grid.append(productCard(p))
  $('#more').hidden = grid.childElementCount >= results.length
  drawIcons()
}
function listProducts() {
  const {cat, sub, q, fav, home} = state
  const grid = $('#grid')
  grid.querySelectorAll('.a8-placement').forEach(el => adObserver.unobserve(el))
  grid.querySelectorAll('[data-pixel]').forEach(el => impressions.unobserve(el))
  grid.replaceChildren()
  results = products.filter(p => (!fav || favorites.has(p.id)) && (!cat || cat === p.category) && (!sub || sub === p.sub) && productMatches(p, q))
  if (state.scene) {
    const story = stories[state.scene]
    results = results.filter(p => {
      const text = normal([p.title,p.description,p.keywords,p.sub].join(' '))
      return story.keywords.some(word => text.includes(normal(word)))
    })
  }
  sortItems(results)
  $('#count').textContent = results.length ? results.length + '件の商品' : ''
  if (!results.length) {
    const message = home ? '商品はただいま準備中です。' : fav && !favorites.size ? 'お気に入りはまだありません。' :
      q ? '条件に一致する商品がありません。' : 'この条件の商品はただいま準備中です。'
    const empty = node('div', 'empty', message)
    empty.prepend(icon(fav ? 'heart' : q ? 'search' : 'package-open'))
    if (!home) empty.append(btn('カテゴリーから探す', openDirectory, 'secondary'))
    grid.append(empty)
  }
  appendProducts()
}
function render(params) {
  closeOverlays()
  state = readState(params)
  const {cat, sub, q, fav, home} = state
  const c = departments.get(cat)
  $('#scope').value = cat
  $('#query').value = q
  $('#favorites').ariaPressed = String(fav)
  for (const link of document.querySelectorAll('nav [data-cat]')) link.classList.toggle('active', link.dataset.cat === cat)
  const top = home ? banners.filter(b => b.slot === 'top') : []
  $('#guide').hidden = !home || !!top.length
  $('#departments').hidden = !home
  $('#stories').hidden = !home
  const scene = stories[state.scene]
  $('#scene-intro').hidden = !scene
  if (scene) {
    $('#scene-intro').className = state.scene
    $('#scene-intro small').textContent = scene.label
    $('#scene-intro p').textContent = scene.copy
  }
  renderAd('top',top)
  for (const slot of ['middle','bottom']) renderAd(slot, banners.filter(b => b.slot === slot))
  $('#a8-disclosure').hidden = ![...products,...banners].some(item => item.a8Html)
  $('#disclosure').hidden = !products.length && !banners.length
  $('#heading').textContent = fav ? 'お気に入り' : q ? '「' + q + '」の検索結果' : sub || cat || stories[state.scene]?.title || '商品一覧'
  $('#crumbs').replaceChildren()
  if (!home) {
    $('#crumbs').append(btn('ホーム', () => navigate()), icon('chevron-right'), btn('カテゴリー一覧', openDirectory))
    if (cat) $('#crumbs').append(icon('chevron-right'), btn(cat, () => pickCategory(c)))
  }
  const chips = $('#chips')
  chips.replaceChildren()
  if (cat) {
    for (const s of ['',...c.subs]) {
      const b = btn(s || 'すべて', () => navigate({...state, sub:s}), 'chip')
      b.ariaPressed = String(s === sub)
      chips.append(b)
    }
  }
  if (q) chips.prepend(btn('検索を解除 ×', () => navigate({...state, q:''}), 'chip'))
  const selected = chips.querySelector('[aria-pressed=true]')
  chips.scrollLeft = sub && selected ? selected.offsetLeft - chips.offsetLeft - 10 : 0
  const related = $('#matches')
  related.replaceChildren()
  if (scene) {
    related.append(node('small','','関連カテゴリー'))
    for (const name of scene.categories) {
      related.append(btn(name, () => navigate({cat:name}), 'chip'))
    }
  }
  if (q && !cat && !fav) {
    for (const d of categories.filter(d => categoryMatches(d, q)).slice(0,6)) {
      related.append(btn(d.name, () => navigate({cat:d.name,q}), 'chip'))
    }
  }
  listProducts()
}
setupNavigation()
render()
