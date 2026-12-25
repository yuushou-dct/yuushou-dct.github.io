const Links = (() => {
  function url(value) {
    if (typeof value !== 'string') return ''
    const s = value.trim()
    if (!/^https:\/\/[^/?#]/i.test(s) || /[\s\x00-\x1f\x7f<>"\\]/.test(s)) return ''
    try {
      const parsed = new URL(s)
      // 計測用パラメータが変わらないように URL を再構築しない。
      return parsed.hostname && !parsed.username && !parsed.password ? s : ''
    } catch {
      return ''
    }
  }

  function image(value) {
    if (typeof value !== 'string') return ''
    const s = value.trim()
    const local = /^images\/[\p{L}\p{N}][\p{L}\p{N}\p{M} _・().-]*\.(?:jpe?g|png|gif|webp|avif)$/iu
    return local.test(s) ? s : url(s)
  }

  function isA8(value) {
    return !!url(value) && /(^|\.)a8\.net\.?$/i.test(new URL(value).hostname)
  }

  // A8広告はテンプレート内で検証し、公開時に同じノードを一度だけ挿入する。
  function creative(html) {
    const reject = () => { throw new Error('未対応のA8.net素材です。公式のHTTPS画像・テキスト広告コードを1件そのまま貼り付けてください。') }
    if (typeof html !== 'string' || html.length > 32768 || !html.trim().startsWith('<')) reject()
    const template = document.createElement('template')
    template.innerHTML = html
    const fragment = template.content
    const [a,pixel] = fragment.children
    if (!a?.matches('a') || fragment.children.length > 2 || a.childElementCount > 1 ||
        (pixel && !pixel.matches('img')) || (a.firstElementChild && !a.firstElementChild.matches('img'))) reject()
    for (const n of fragment.childNodes) {
      if (n !== a && n !== pixel && (n.nodeType !== 3 || n.textContent.trim())) reject()
    }
    for (const el of fragment.querySelectorAll('*')) {
      const allowed = el === a ? ['href','rel','target','title'] : ['src','width','height','alt','border','title']
      if (el.getAttributeNames().some(k => !allowed.includes(k))) reject()
      if (el !== a) {
        if (!url(el.getAttribute('src'))) reject()
        for (const key of ['width','height']) {
          if (el.hasAttribute(key) && !/^[1-9]\d{0,3}$/.test(el.getAttribute(key))) reject()
        }
      }
    }
    const href = url(a.getAttribute('href'))
    if (!href || (a.target && !['_blank','_self'].includes(a.target))) reject()
    const dest = new URL(href)
    const mat = dest.searchParams.get('a8mat')
    if (dest.host !== 'px.a8.net' || dest.pathname !== '/svt/ejp' || !mat ||
        dest.searchParams.getAll('a8mat').length !== 1) reject()
    const redirects = dest.searchParams.getAll('a8ejpredirect')
    if (redirects.length > 1 || (redirects.length && !url(redirects[0]))) reject()
    if (pixel) {
      const beacon = new URL(pixel.getAttribute('src'))
      if (!isA8(beacon.href) || beacon.pathname !== '/0.gif' || beacon.searchParams.get('a8mat') !== mat ||
          pixel.getAttribute('width') !== '1' || pixel.getAttribute('height') !== '1') reject()
    }
    const img = a.firstElementChild
    if (img ? (img.getAttribute('width') === '1' || img.getAttribute('height') === '1') : !a.textContent.trim()) reject()
    return {fragment, url:href, image:img?.getAttribute('src') || '', pixel:pixel?.getAttribute('src') || '',
      title:a.textContent.trim() || img?.alt.trim() || a.title.trim(), a8Html:html}
  }

  function verifiedCreative(item) {
    const ad = creative(item.a8Html)
    if (ad.url !== item.url || ad.image !== (item.image || '') || ad.pixel !== (item.pixel || '')) {
      throw new Error('A8.netの広告リンク・画像・計測タグは変更できません。公式コードを再入力してください。')
    }
    if (!url(item.a8Site) || !item.a8Site.endsWith('/') || /[?#]/.test(item.a8Site)) {
      throw new Error('掲載を許可されたカタログのURLを末尾の / まで入力してください。')
    }
    return ad.fragment
  }

  function parse(input) {
    const text = typeof input === 'string' ? input.trim() : ''
    const result = { url: url(text), image: '', title: '', pixel: '' }
    if (result.url) return result
    if (!text.startsWith('<')) throw new Error('https:// から始まるリンクか、広告の HTML を貼り付けてください。')

    // template の中身は不活性。ページには挿入せず、画像や計測タグの通信も発生させない。
    const template = document.createElement('template')
    template.innerHTML = text
    const fragment = template.content
    for (const el of fragment.querySelectorAll('*')) {
      if (!el.matches('a, img, br, span, div, p, b, strong') ||
          el.getAttributeNames().some(name => /^on|^srcset$/.test(name))) {
        throw new Error('スクリプトや埋め込み形式は使えません。通常のテキスト広告か画像広告を選んでください。')
      }
    }

    const anchors = fragment.querySelectorAll('a')
    if (anchors.length !== 1) throw new Error('リンクを含む広告を1件ずつ貼り付けてください。')
    const anchor = anchors[0]
    result.url = url(anchor.getAttribute('href'))
    if (!result.url) throw new Error('広告のリンク先には https:// の URL が必要です。')

    if (isA8(result.url)) return creative(input)
    let alt = ''
    for (const img of fragment.querySelectorAll('img')) {
      const src = url(img.getAttribute('src'))
      if (!src) throw new Error('広告の画像には https:// の URL が必要です。')
      const pixel = ['width', 'height'].every(key => /^1(?:px)?$/i.test((img.getAttribute(key) || '').trim()))
      if (pixel) {
        if (result.pixel) throw new Error('複数の計測画像を含む広告には対応していません。')
        result.pixel = src
      } else {
        if (!anchor.contains(img) || result.image) throw new Error('画像広告はリンク内の画像が1枚のものを選んでください。')
        result.image = src
        alt = img.getAttribute('alt') || ''
      }
    }
    result.title = anchor.textContent.trim() || alt.trim() || (anchor.getAttribute('title') || '').trim()
    if (!result.title && !result.image) throw new Error('リンク内に広告のテキストまたは画像が必要です。')
    anchor.remove()
    if (fragment.textContent.trim()) throw new Error('広告以外の文章を除いて貼り付けてください。')
    return result
  }

  // Missing prices are different from an explicitly registered 0 yen.
  function price(value) {
    if (typeof value === 'string') {
      const text = value.normalize('NFKC').trim()
      const match = /^(?:¥\s*)?([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\s*円)?$/.exec(text)
      if (!match) return null
      value = Number(match[1].replaceAll(',', ''))
    }
    return Number.isSafeInteger(value) && value >= 0 ? value : null
  }

  const yen = new Intl.NumberFormat('ja-JP')
  function priceText(value) {
    const amount = price(value)
    return amount === null ? '価格は掲載先で確認' : yen.format(amount) + '円'
  }

  return { url, image, parse, price, priceText, isA8, verifiedCreative }
})()
