// Private update settings belong to the editor's draft, never to the published catalog.
const Updates = (() => {
  const fields = ['title','description','brand','image','category']
  const reasons = {missing:'リンク切れ', discontinued:'販売終了', out_of_stock:'在庫切れ'}
  const labels = {title:'商品名',description:'紹介文',brand:'ブランド',image:'画像',category:'カテゴリー'}
  const text = value => typeof value === 'string' ? value.trim().slice(0,256) : ''
  const norm = value => text(value).normalize('NFKC').toLowerCase().replace(/\s+/g,'')
  const same = (field,a,b) => a[field] === b[field] && (field !== 'category' || (a.sub || '') === (b.sub || ''))
  const number = value => Links.price(value) == null ? '価格未設定' : Links.priceText(value)

  // Only accept a small, explicit set of fields when restoring a backup.
  function settings(raw) {
    const out = {}
    if (!raw || typeof raw !== 'object') return out
    if (raw.lookupUrl && Suggestions.destination(raw.lookupUrl)) out.lookupUrl = raw.lookupUrl
    if (raw.fixed === true) out.fixed = true
    if (typeof raw.hidden === 'string' && Object.hasOwn(reasons,raw.hidden)) out.hidden = raw.hidden
    if (text(raw.productId)) out.productId = text(raw.productId)
    if (text(raw.reference)) out.reference = text(raw.reference)
    if (Array.isArray(raw.managed)) out.managed = fields.filter(f => raw.managed.includes(f))
    return out
  }
  function record(item,previous,{lookupUrl,fixed,metadata,manual,adImage}) {
    const prior = previous?.url === item.url && (previous.refresh?.lookupUrl || '') === lookupUrl
      ? settings(previous.refresh) : {}
    const next = {lookupUrl, fixed, productId:metadata?.productId || prior.productId,
      reference:metadata?.title || prior.reference}
    if (!item.enabled && previous?.enabled === false && prior.hidden) next.hidden = prior.hidden
    const candidate = metadata ? {...Suggestions.from(metadata),image:Links.image(metadata.image)} : {}
    next.managed = fields.filter(field => {
      if (field === 'image' && adImage) return false
      if (prior.managed && same(field,item,previous)) return prior.managed.includes(field)
      if (candidate[field] && same(field,candidate,item)) return true
      if (manual.has(field)) return false
      return !item[field]
    })
    return settings(next)
  }
  function mergeLocal(item,previous) {
    if (!previous?.refresh || item.url !== previous.url) return
    const config = settings(previous.refresh)
    if (item.enabled !== false) delete config.hidden
    if (config.managed) config.managed = config.managed.filter(f => same(f,item,previous))
    item.refresh = config
  }
  function source(item) {
    if (item.a8Html || Links.isA8(item.url)) return ''
    return Suggestions.destination(item.refresh?.lookupUrl || item.url)
  }
  function skip(item,reason) {
    return {item,state:'check',notes:[reason]}
  }
  function apply(item,result) {
    const meta = result?.metadata
    if (!meta || result.error) return skip(item,result?.error || '情報を取得できませんでした')
    const cfg = settings(item.refresh)
    const newId = text(meta.productId)
    const sameId = !!newId && cfg.productId === newId
    const sameName = !!norm(meta.title) && norm(meta.title) === norm(cfg.reference || item.title)
    if (newId && cfg.productId && !sameId) return skip(item,'商品番号が変わったため、リンク先をご確認ください')
    if (result.redirected && !sameId && !sameName) return skip(item,'転送先が同じ商品か確認できません')
    const availability = meta.availability
    const removed = availability === 'missing' || availability === 'discontinued'
    if (availability === 'missing' && ![404,410].includes(result.status)) return skip(item,'リンク先を確認できません')
    if (!removed && !meta.isProduct && !sameId && !(sameName && Links.price(meta.price) != null)) {
      return skip(item,'商品ページを特定できません')
    }
    if (!sameId && cfg.reference && meta.title && !sameName) {
      const old = norm(cfg.reference), current = norm(meta.title)
      if (!old.includes(current) && !current.includes(old)) return skip(item,'別の商品に変わった可能性があります')
    }

    const next = {...item}
    const notes = []
    let state = 'unchanged'
    if (removed || availability === 'out_of_stock') {
      if (item.enabled !== false || cfg.hidden) {
        if (cfg.hidden !== availability || item.enabled !== false) {
          state = 'hidden'
          notes.push(reasons[availability] + 'のため非表示')
        }
        cfg.hidden = availability
        next.enabled = false
      } else notes.push(reasons[availability] + '（手動で非表示中）')
    } else if (cfg.hidden && availability === 'in_stock' && (sameId || sameName)) {
      state = 'restored'
      notes.push('販売を確認し、表示を再開')
      delete cfg.hidden
      next.enabled = true
    }

    let uncertain = false
    if (!removed) {
      const price = Links.price(meta.price)
      if (cfg.fixed) {
        if (price !== null && item.price !== price) notes.push('価格固定中（掲載先 ' + number(price) + '）')
      } else if (price !== null && !meta.priceNote) {
        if (price !== item.price) {
          next.price = price
          notes.push(number(item.price) + ' → ' + number(price))
          if (state === 'unchanged') state = 'changed'
        }
      } else if (availability !== 'out_of_stock') {
        uncertain = true
        notes.push('価格を特定できず据え置き')
      }
      const values = {...Suggestions.from(meta),image:Links.image(meta.image)}
      // On legacy records only fill gaps. Never replace hand-written text or ad creatives.
      const managed = cfg.managed || fields.filter(f => !item[f])
      const updated = []
      for (const field of managed) {
        if (!values[field] || same(field,item,values)) continue
        next[field] = values[field]
        if (field === 'category') next.sub = values.sub || ''
        updated.push(labels[field])
      }
      if (updated.length) {
        notes.push(updated.join('・') + 'を更新')
        if (state === 'unchanged') state = 'changed'
      }
      if (availability === 'uncertain') {
        uncertain = true
        notes.push('販売状況を特定できません')
      }
      if (newId) cfg.productId = newId
      if (meta.title) cfg.reference = text(meta.title)
      cfg.managed = managed
    }
    if (state === 'unchanged' && uncertain) state = 'check'
    if (!notes.length && cfg.hidden) notes.push(reasons[cfg.hidden] + 'で非表示中')
    next.refresh = cfg
    return {item:next,state,notes,uncertain}
  }

  // At most two different hosts in flight. Share identical requests within a run.
  async function run(products,lookup,signal,progress) {
    const responses = new Map()
    const pending = new Map()
    const reports = new Array(products.length)
    let completed = 0
    async function worker() {
      while (pending.size && !signal.aborted) {
        const [host,urls] = pending.entries().next().value
        pending.delete(host)
        for (const url of urls) {
          if (signal.aborted) return
          let result
          try { result = await lookup(url,signal) }
          catch { result = {error:'通信できませんでした。時間をおいてお試しください'} }
          if (signal.aborted) return
          for (const index of responses.get(url)) {
            reports[index] = apply(products[index],result)
            progress(++completed)
          }
        }
      }
    }
    products.forEach((item,index) => {
      const url = source(item)
      if (!url) {
        reports[index] = skip(item,item.a8Html || Links.isA8(item.url) ? 'A8.net素材は自動取得対象外です。提携状況と商品情報を確認してください' : '編集から情報取得用の商品ページURLを設定してください')
        progress(++completed)
        return
      }
      if (!responses.has(url)) {
        responses.set(url,[])
        const host = new URL(url).hostname
        if (!pending.has(host)) pending.set(host,[])
        pending.get(host).push(url)
      }
      responses.get(url).push(index)
    })
    await Promise.all([worker(),worker()])
    return signal.aborted ? null : reports
  }
  return {settings,record,mergeLocal,source,apply,run,reasons}
})()
