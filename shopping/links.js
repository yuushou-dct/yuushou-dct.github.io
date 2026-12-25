// 掲載データには広告 HTML 自体を保存せず、下記の文字列だけを使う。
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

  return { url, image, parse }
})()
