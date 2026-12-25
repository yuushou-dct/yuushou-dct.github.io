// 広告素材と掲載先から得た文言のみを使い、編集可能な候補を作ります。
const Suggestions = (() => {
  const text = value => typeof value === 'string' ? value.slice(0, 4096).replace(/\s+/g, ' ').trim() : ''
  const key = value => value.normalize('NFKC').toLowerCase()
  const promo = /送料無料|送料込み|ポイント\s*\d+倍|クーポン|期間限定セール|\d+%\s*off|タイムセール/i
  function clean(value) {
    return text(value)
      .replace(/[【［\[]([^】］\]]{1,42})[】］\]]/g, (tag, inner) =>
        promo.test(key(inner)) || /^(楽天市場|公式|公式ショップ|PR|広告|セール|SALE)$/i.test(inner) ? ' ' : tag)
      .replace(/^(?:Amazon\.co\.jp|楽天市場|Yahoo!ショッピング)\s*[:：]\s*/i, '')
      .replace(/(?:[|｜：]|\s[-–—:]\s)\s*[^|｜]{0,60}(?:楽天市場|Amazon\.co\.jp|Yahoo!ショッピング|公式|通販|ショップ|ストア|オンライン店|直営店).*$/i, '')
      .replace(/(?:販売価格|税込価格|価格|特価)?\s*[:：]?\s*(?:[¥￥]\s*[0-9０-９,，]+\s*円?|[0-9０-９,，]+\s*円)\s*(?:[（(]?税込[）)]?)?/g, ' ')
      .replace(/送料無料|送料込み|ポイント\s*[0-9０-９]+倍|[0-9０-９]+[%％]\s*OFF/gi, ' ')
      .replace(/[|｜]+/g, ' ').replace(/\s+/g, ' ').trim()
  }

  // 長い名称では後半の型番も残し、なるべく単語の区切りで短くする。
  function shorten(value, limit) {
    const chars = Array.from(value)
    if (chars.length <= limit) return value
    const prefix = chars.slice(0, limit - 1).join('')
    const cut = Math.max(prefix.lastIndexOf(' '), prefix.lastIndexOf('、'))
    return cut > limit * .6 ? prefix.slice(0, cut) : prefix + '…'
  }
  function name(source) {
    if (Array.from(source).length <= 46) return source
    const model = source.match(/\b[A-Z]{1,6}[-_]?[A-Z]{0,4}\d[A-Z0-9_-]{2,12}\b/i)?.[0]
    if (!model || source.indexOf(model) + model.length <= 28) return shorten(source, 46)
    const head = source.slice(0, source.indexOf(model)).trim()
    return (shorten(head, 45 - model.length) + ' ' + model).trim()
  }
  function summary(description, source, title) {
    const sentences = clean(description).match(/[^。！？!?]+[。！？!?]?/g) || []
    const parts = sentences.map(s => s.trim()).filter(s => {
      const sentence = s.replace(/[。！？!?]$/, '')
      return sentence && !source.includes(sentence) && !promo.test(key(s))
    })
    if (parts.length) {
      let result = parts[0]
      for (const s of parts.slice(1)) {
        if (result.length + s.length > 108) break
        result += s
      }
      return shorten(result, 108)
    }
    if (!title || title === source) return ''
    const extra = source.split(' ').filter(part =>
      part.length >= 3 && !title.includes(part) && /対応|機能|防水|軽量|搭載|素材|時間|充電|サイズ|カラー|ポケット|[0-9](?:GB|TB|mAh|mm|cm|インチ)/i.test(part))
    return shorten([...new Set(extra)].join('、'), 108)
  }

  // 一意に特定できる分類語を優先。一般的な語や異なる分類の候補が混ざる場合は空欄。
  const ambiguous = new Set('ケース カバー カード パーツ セット ラック リング パック ライト バンド キッズ ソフト ベース マイク ボタン ラップ ウェア カート オイル 日用品 消耗品 暮らし 誕生日 記念日 父の日 母の日 アクセサリー 充電器 サポート用品'.split(' '))
  const terms = new Map()
  for (const c of categories) {
    for (const sub of c.subs) {
      for (const word of [sub, ...sub.split('・')]) {
        if ((word.length < 3 && !['財布','指輪','鏡台','香水','絵本','楽譜'].includes(word)) || ambiguous.has(word)) continue
        const k = key(word)
        if (!terms.has(k)) terms.set(k, {category:c.name, sub})
        else if (terms.get(k)?.sub !== sub) terms.set(k, null)
      }
    }
  }
  function classify(source) {
    const label = key(source).replace(/イヤフォン/g, 'イヤホン').replace(/ヘッドフォン/g, 'ヘッドホン')
    const hits = [...terms].filter(([word, item]) => item && label.includes(word))
    const strongest = hits.filter(([word]) => !hits.some(([longer]) => longer !== word && longer.includes(word)))
    const unique = field => {
      const choices = new Set(strongest.map(([, item]) => item[field]))
      return choices.size === 1 ? [...choices][0] : ''
    }
    if (strongest.length) return {category:unique('category'), sub:unique('sub')}
    const generic = ['バッグ', 'カメラ', '腕時計', 'スマホ', 'スマートフォン', 'タブレット', 'コスメ'].filter(word => label.includes(word))
    const department = generic.length === 1 && categories.find(c => c.name.includes(generic[0]) || c.aliases.split(' ').includes(generic[0]))
    return {category:department?.name || '', sub:''}
  }

  // product_server.py と同じ転送ドメイン。広告自体にはアクセスせず、商品情報の取得先だけを読む。
  const trackers = ['a8.net', 'trafficgate.net', 'tglink.jp', 'valuecommerce.com',
    'linksynergy.com', 'afl.rakuten.co.jp', 'af.moshimo.com', 'accesstrade.net',
    'affiliate-b.com', 'ad.admitad.com', 'amazon-adsystem.com']
  const destinationKeys = ['a8ejpredirect','pc','murl','vc_url','url','u','redirect_url',
    'redirect','redirect_uri','destination','dest','target_url','landing_url','ulp','deeplink','m']
  function destination(url) {
    for (let depth = 0; depth < 4; depth++) {
      if (!Links.url(url) || url.length > 8192 || url !== url.trim() || /^https:\/\/[^/?#]*@/i.test(url)) return ''
      const {hostname, port, searchParams} = new URL(url)
      if (port || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname) ||
          /\.(?:local|internal|localhost|home\.arpa|localdomain)$/.test(hostname)) return ''
      if (!trackers.some(host => hostname === host || hostname.endsWith('.' + host))) return url
      const params = [...searchParams].map(([k,v]) => [k.toLowerCase(),v])
      const field = destinationKeys.find(k => params.some(([name]) => name === k))
      const values = params.filter(([name]) => name === field)
      if (values.length !== 1) return ''
      url = values[0][1]
      if (/^https%3a%2f%2f/i.test(url)) {
        try { url = decodeURIComponent(url) } catch { return '' }
      }
    }
    return ''
  }

  // 値引き額、送料、範囲表示、複数の価格、桁区切りの誤りがある場合は空欄にする。
  function price(metadata) {
    if (metadata.priceNote) return null
    if (metadata.price != null && metadata.price !== '') return Links.price(metadata.price)
    const title = key(text(metadata.title)).replace(/送料無料|送料込み/g, '')
    if (/送料|値引|割引|クーポン|ポイント|月額|税別|税抜|還元|[~〜]|[¥円]\s*[-−]|[-−]\s*¥/.test(title)) return null
    const matches = [...title.matchAll(/¥\s*[\d,]+(?:\s*円)?|[\d,]+\s*円/g)]
    if (matches.length !== 1) return null
    const {index, 0:amount} = matches[0]
    const before = title.slice(0,index)
    const after = title.slice(index + amount.length)
    if (/[¥円]|[.,−-]\s*$/.test(before) || (!amount.startsWith('¥') && /(?:^|\s)\d+\s+$/.test(before))) return null
    if (/[¥円]|^\s*(?:[.\d,−-]|off|引|から|以上|以下|分|相当|均一)/.test(after)) return null
    return Links.price(amount)
  }
  function from(metadata = {}) {
    const source = clean(metadata.title)
    const title = name(source)
    const description = summary(metadata.description, source, title)
    const match = classify(source)
    const category = match.category || !metadata.pageTitle ? match : classify(clean(metadata.pageTitle))
    return {title, description, brand:text(metadata.brand), price:price(metadata), ...category}
  }

  // スマホの共有テキスト専用。計測用の URL には正規化やデコードをかけない。
  function shared(raw) {
    if (typeof raw !== 'string' || raw.length > 12288) return null
    const found = [...raw.matchAll(/<\s*(https:\/\/[^\s<>]+)\s*>|https:\/\/[^\s<>]+/gi)]
    if (found.length !== 1) return null
    const {index, 0:token, 1:wrapped} = found[0]
    const url = Links.url(wrapped || token)
    if (!url || url.length > 8192 || /(?:^|[^=?&])https?:\/\//i.test(url.slice(8))) return null
    const before = raw.slice(0, index)
    if (!wrapped && before && !/[\s:：]$/.test(before)) return null
    const body = before.replace(/(?:^|\s)(?:商品リンク|商品ページ|リンク|URL)[ \t]*[:：]?[ \t]*$/i, '') + '\n' + raw.slice(index + token.length)
    if (body.length > 4096 || /[<>]|\w+:\/\/|(?:javascript|data|mailto):/i.test(body)) return null

    let title = ''
    let amount = null
    const details = []
    for (const row of body.split(/[\r\n]+/).map(text).filter(Boolean)) {
      const line = row.replace(/^(?:商品名|タイトル)\s*[:：]\s*/, '')
      const desc = /^(?:商品説明|説明|紹介文)\s*[:：]\s*/
      const standalone = /^(?:(?:販売価格|税込価格|価格|特価)\s*:?\s*)?(?:¥\s*[\d,]+(?:\s*円)?|[\d,]+\s*円)\s*(?:\(?税込\)?)?$/.test(key(line))
      if (standalone || (!title && !desc.test(line))) {
        const candidate = price({title:line})
        if (candidate !== null) amount = candidate
      }
      if (standalone || /^(?:送料|割引|値引|クーポン|ポイント|価格|販売価格|税込価格)\s*[:：]/.test(line)) continue
      if (!title && !desc.test(line)) title = clean(line)
      else if (!/[¥￥円]/.test(line)) details.push(line.replace(desc, ''))
    }
    // 本文全体に複数金額や割引の記述がある場合は価格を推測しない。
    if (amount !== price({title:body}) || /予算|お得|割引|割り引|値引|値下げ|(?:^|[^a-z])off\b|キャッシュバック|手数料|配送料|差額|相当|割安/i.test(body)) amount = null
    const short = name(title)
    return {url, title:short, price:amount, description:summary(details.join(' '), title, short), image:'', pixel:''}
  }
  return {from, destination, shared}
})()
