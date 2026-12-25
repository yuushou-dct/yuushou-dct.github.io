"""Read candidate product metadata from supplied HTML. No network or script execution."""

from collections import defaultdict
from decimal import Decimal, InvalidOperation
from html import unescape
from html.parser import HTMLParser
import json
import re
import unicodedata
from urllib.parse import parse_qsl, urljoin, urlsplit


def _many(value):
    return value if isinstance(value, list) else [value]


def _types(obj):
    return {v.rsplit('/', 1)[-1].lower() for v in _many(obj.get('@type')) if isinstance(v, str)}


def _clean(value, length=100):
    if not isinstance(value, str):
        return ''
    text = unescape(value[:8192])
    text = re.sub(r'<(script|style)\b[^>]*>.*?</\1\s*>', ' ', text, flags=re.I | re.S)
    text = re.sub(r'</?(?:br|p|div|li)\b[^>]*>', ' ', text, flags=re.I)
    text = re.sub(r'<[^>]*>', '', text)
    text = re.sub(r'[\x00-\x1f\u200b\ufeff\ud800-\udfff]', ' ', text)
    text = ' '.join(text.split())
    return text if len(text) <= length else text[:length-1].rstrip() + '…'


def _description(value):
    text = _clean(value, 1024)
    text = re.sub(r'^[^。]{1,60}なら[^。]{0,48}公式(?:オンライン)?(?:ショップ|ストア)。', '', text).strip()
    text = re.split(r'(?:楽天市場なら|楽天市場は|Amazon\.co\.jpなら|通常配送無料|商品の詳細はこちら)', text, maxsplit=1, flags=re.I)[0].strip()
    if len(text) <= 108:
        return text
    # Extract, don't paraphrase. Prefer complete sentences over clipped claims.
    ends = list(re.finditer(r'[。！？!?]|\.(?=\s)', text[:108]))
    if ends:
        return text[:ends[-1].end()]
    return text[:107].rstrip(' 、，,') + '…'


def _image(value, page_url):
    for item in _many(value):
        if isinstance(item, dict):
            item = item.get('contentUrl') or item.get('url') or item.get('@id')
        if not isinstance(item, str) or not item.strip() or len(item) > 4096:
            continue
        try:
            url = urljoin(page_url, item.strip())
            parts = urlsplit(url)
            if (parts.scheme == 'https' and parts.hostname and not parts.username and
                    not parts.password and not re.search(r'[\s\x00-\x1f<>"\\\ud800-\udfff]', url)):
                return url
        except ValueError:
            continue
    return ''


_VOID = set('area base br col embed hr img input link meta param source track wbr'.split())
_SKIP = re.compile(r'recommend|related[-_ ]?(?:item|product)|similar[-_ ]?(?:item|product)|upsell|recently[-_ ]?viewed|sponsored', re.I)
_CORE = {'coreprice_feature_div', 'corepricedisplay_desktop_feature_div', 'corepricedisplay_mobile_feature_div'}
_PRICE_IDS = {'priceblock_ourprice', 'priceblock_dealprice', 'priceblock_saleprice'}
_DETAILS = {'productdescription', 'featurebullets', 'productfeatures', 'itemdescription',
            'productdetaildescription', 'productoverview', 'productsummary'}
_HIDDEN = re.compile(r'(?:^|[-_ ])(?:hidden|d-none|sr-only|promotion|promo|coupon|advertisement|'
                     r'navigation|breadcrumb|reviews?|cross-sell|ranking)(?:[-_ ]|$)', re.I)
_PROMO = re.compile(r'送料無料|送料込み|クーポン|ポイント|セール|割引|キャンペーン|'
                    r'カート|購入する|詳しくはこちら|さらに表示|もっと見る|ランキング|おすすめ商品|'
                    r'お気に入り|レビュー|[0-9０-９,，]+\s*円|[¥￥]|[%％]\s*off|https?://', re.I)


def _details_text(lines, title):
    """Keep the product's own sentences or bullet text, in document order."""
    parts = []
    for raw in re.split(r'\n|(?<=[。！？!?])', lines[:8192]):
        text = _clean(raw, 1024).lstrip('・●■◆ ')
        if (len(text) < 5 or text.rstrip('。') == title or _PROMO.search(text)
                or text in {'この商品について', '商品の説明', '商品の特徴', '製品について', 'About this item'}):
            continue
        if not text.endswith(('。', '！', '？', '!', '?', '.')):
            text += '。'
        if text not in parts:
            parts.append(text)
        if sum(map(len, parts)) >= 108:
            break
    return _description(''.join(parts))


class _Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta = defaultdict(list)
        self.nodes = []
        self.stack = []
        self.skip = self.core = self.brand = False
        self.capture = None
        # None outside a description, False in a hidden/control subtree, list inside.
        self.details = None
        self.products = 0

    def add(self, key, text):
        if not text or not text.strip():
            return
        if key == 'json':
            try:
                obj = json.loads(text.strip().removeprefix('<!--').removesuffix('-->'),
                                 parse_float=Decimal)
            except (ValueError, RecursionError, InvalidOperation):
                return
            for node in _many(obj):
                if isinstance(node, dict):
                    self.nodes.append(node)
                    self.nodes.extend(n for n in _many(node.get('@graph')) if isinstance(n, dict))
        else:
            self.meta[key].append(text.strip())

    def handle_starttag(self, tag, attrs):
        a = {key: val or '' for key, val in attrs}
        ident = a.get('id', '').lower()
        classes = a.get('class', '').lower()
        prop = a.get('itemprop', '').lower()
        if tag not in _VOID:
            if len(self.stack) >= 256:
                raise ValueError('HTML nesting limit')
            self.stack.append((tag, self.skip, self.core, self.brand, self.capture, self.details))
            self.skip = self.skip or tag in ('aside', 'footer', 'nav', 'template', 'noscript', 'style', 'del', 's') or bool(_SKIP.search(ident + ' ' + classes))
            self.core = self.core or ident in _CORE
            self.brand = self.brand or prop == 'brand'
        if self.skip:
            return
        if self.details is not False:
            if tag not in _VOID and (
                    tag in ('a', 'script', 'button', 'form', 'select', 'textarea',
                            'svg', 'h2', 'h3', 'h4', 'h5', 'h6')
                    or (tag == 'header' and self.details is not None)
                    or 'hidden' in a or a.get('aria-hidden') == 'true'
                    or a.get('role') in ('navigation','button','menu')
                    or _HIDDEN.search(ident + ' ' + classes)
                    or re.search(r'display\s*:\s*none|visibility\s*:\s*hidden', a.get('style', ''), re.I)):
                self.details = False
            elif self.details is None and tag in ('section', 'div', 'p', 'ul', 'ol', 'article', 'span'):
                if any(token.replace('-', '').replace('_', '') in _DETAILS
                       for token in [ident, *classes.split()]):
                    self.details = []
            elif self.details is not None and tag in ('p', 'div', 'li', 'br'):
                self.details.append('\n')
        if tag == 'html':
            self.add('lang', a.get('lang'))
        if tag == 'script':
            if a.get('type', '').lower().split(';')[0].strip() == 'application/ld+json':
                self.capture = ('json', [])
            else:
                self.skip = True
            return
        if tag == 'meta':
            key = (a.get('property') or a.get('name', '')).lower()
            if key:
                self.add(key, a.get('content'))
        if a.get('itemtype', '').lower().rstrip('/').endswith('/product'):
            self.products += 1
        key = ''
        if prop in ('availability', 'sku', 'gtin', 'gtin8', 'gtin12', 'gtin13', 'gtin14'):
            if self.details is not False:
                key = 'micro:' + prop
        elif prop in ('price', 'pricecurrency', 'name', 'description', 'brand', 'image'):
            key = 'micro:' + ('brand' if prop == 'name' and self.brand else prop)
        elif tag == 'title' or (tag == 'h1' and self.details is not False):
            key = tag
        elif ident == 'producttitle' and self.details is not False:
            key = 'producttitle'
        elif ident == 'landingimage':
            key = 'micro:image'
        elif ident in _PRICE_IDS or (self.core and 'a-offscreen' in classes.split()):
            key = 'marked-price'
        if key:
            value = a.get('content') or a.get('src') or a.get('href')
            if value:
                self.add(key, value)
            elif tag not in _VOID:
                self.capture = (key, [])

    def handle_data(self, data):
        if not self.skip and self.capture:
            self.capture[1].append(data)
        if not self.skip and isinstance(self.details, list):
            self.details.append(data.replace('\n', ' '))

    def handle_endtag(self, tag):
        for index in range(len(self.stack)-1, -1, -1):
            if self.stack[index][0] == tag:
                while len(self.stack) > index:
                    closed, self.skip, self.core, self.brand, previous, outer = self.stack.pop()
                    if isinstance(self.details, list):
                        if outer is not self.details:
                            self.add('visible:details', ''.join(self.details))
                        elif closed in ('p', 'div', 'li'):
                            self.details.append('\n')
                    self.details = outer
                    if self.capture and previous is not self.capture:
                        self.add(self.capture[0], ''.join(self.capture[1]))
                    self.capture = previous
                return

    def first(self, *keys):
        return next((self.meta[k][0] for k in keys if self.meta[k]), '')


def _resolve(value, refs):
    if not isinstance(value, dict):
        return {}
    identifier = value.get('@id')
    if isinstance(identifier, str) and identifier in refs:
        return refs[identifier] | value
    return value


def _url_key(value, page_url):
    # Keep query IDs (e.g. ?item=123). Only separate out Shopify's variant key
    # and well-known marketing tags. An unknown parameter may identify an item.
    if not isinstance(value, str) or not value.strip() or value.startswith('#'):
        return None
    try:
        u = urlsplit(urljoin(page_url, value))
        pairs = parse_qsl(u.query, keep_blank_values=True, max_num_fields=128, errors='strict')
    except ValueError:
        return None
    other, variants = [], []
    for key, val in pairs:
        if key.lower().startswith('utm_') or key.lower() in {'gclid', 'fbclid', 'yclid', 'msclkid', 'srsltid'}:
            continue
        if key == 'variant':
            variants.append(val)
        else:
            other.append((key, val))
    return u.scheme, u.netloc.lower(), u.path.rstrip('/'), tuple(other), tuple(variants)


def _offers(product, refs):
    return [_resolve(ref, refs) for ref in _many(product.get('offers')) if isinstance(ref, dict)]


def _product(page, refs, page_url):
    # Don't search arbitrary nested data, such as ItemList recommendations.
    products, primary = [], []
    listing = False
    for node in page.nodes:
        kinds = _types(node)
        if kinds & {'searchresultspage', 'collectionpage'}:
            return None
        if 'itemlist' in kinds:
            listing = True
        if 'product' in kinds:
            products.append(node)
        for ref in _many(node.get('mainEntity')):
            obj = _resolve(ref, refs)
            if 'product' in _types(obj):
                primary.append(obj)
    if re.search(r'検索結果|商品一覧|カテゴリ一覧|ロボットではない|アクセスが拒否|'
                 r'robot check|just a moment|access denied|captcha|verify you are human|'
                 r'^amazon\.co\.jp$', page.first('og:title', 'title'), re.I):
        return None
    target = _url_key(page_url, page_url)
    if target and target[-1]:
        matched = [p for p in products if any(
            _url_key(o.get('url'), page_url) == target for o in _offers(p, refs))]
        if matched:
            return matched[0] if len(matched) == 1 else None
    if primary:
        return primary[0] if len(primary) == 1 else None
    if len(products) > 1 and target:
        matches = [p for p in products if _url_key(p.get('url'), page_url) == target]
        if not matches and target[-1]:
            canonical = (*target[:-1], ())
            matches = [p for p in products if _url_key(p.get('url'), page_url) == canonical]
        return matches[0] if len(matches) == 1 else None
    if len(products) > 1 or page.products > 1 or listing:
        return None
    return products[0] if products else {}


def _selected_offers(product, refs, page_url):
    """Use the same variant selection for price, stock and identity."""
    offers = _offers(product, refs)
    target = _url_key(page_url, page_url)
    if target and target[-1]:
        keys = [_url_key(offer.get('url'), page_url) for offer in offers]
        if any(key and key[-1] for key in keys):
            offers = [offer for offer, key in zip(offers, keys) if key == target]
            if len(offers) != 1 or len(target[-1]) != 1:
                return None
    return offers


def _offer_values(offers, refs):
    if offers is None:
        yield None, None
        return
    for offer in offers:
        currency = offer.get('priceCurrency')
        if 'lowPrice' in offer or 'highPrice' in offer:
            yield offer.get('lowPrice'), currency
            yield offer.get('highPrice'), currency
        elif 'price' in offer:
            yield offer['price'], currency
        else:
            for entry in _many(offer.get('priceSpecification')):
                spec = _resolve(entry, refs)
                if 'price' in spec and not spec.get('priceType'):
                    yield spec['price'], spec.get('priceCurrency', currency)


_PRICE = re.compile(r'(JPY|¥)?\s*([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.0+)?\s*(円|JPY)?(?:\s*\(税込\))?')
_AMBIGUOUS = '価格に幅があるか、金額を特定できません。掲載先でご確認ください。'
_NOT_YEN = '日本円の価格を確認できません。掲載先でご確認ください。'


def _price(page, offers, refs, page_url):
    values = list(_offer_values(offers, refs))
    for amount_key, currency_key in (('product:price:amount', 'product:price:currency'),
                                     ('product:price', 'product:price:currency'),
                                     ('og:price:amount', 'og:price:currency'),
                                     ('og:price', 'og:price:currency'),
                                     ('micro:price', 'micro:pricecurrency')):
        currencies = {c.upper() for c in page.meta[currency_key]} or {''}
        if len(currencies) > 1 and page.meta[amount_key]:
            return {'priceNote': _NOT_YEN}
        currency = currencies.pop()
        values.extend((amount, currency) for amount in page.meta[amount_key])
    if not values:
        values = [(p, '') for p in page.meta['marked-price']]
    japanese = (page.first('lang', 'og:locale').lower().startswith('ja') or
                (urlsplit(page_url).hostname or '').lower().endswith('.jp'))
    prices = set()
    for value, currency in values:
        code = str(currency or '').strip().upper()
        if code and code != 'JPY':
            return {'priceNote': _NOT_YEN}
        if not isinstance(value, (int, Decimal, str)) or len(str(value)) > 80:
            return {'priceNote': _AMBIGUOUS}
        text = unicodedata.normalize('NFKC', str(value)).strip().upper()
        match = _PRICE.fullmatch(text)
        if not match or len(match[2]) > 21:
            return {'priceNote': _AMBIGUOUS}
        if not (code or match[3] or match[1] == 'JPY' or (match[1] == '¥' and japanese)):
            return {'priceNote': _NOT_YEN}
        prices.add(int(match[2].replace(',', '')))
    if not prices:
        return {}
    if len(prices) != 1 or max(prices) > 2**53-1:
        return {'priceNote': _AMBIGUOUS}
    return {'price': prices.pop()}


def _title(value):
    text = re.sub(r'^(?:【楽天市場】|【公式】|Amazon\.co\.jp\s*[:：])\s*', '', _clean(value), flags=re.I)
    text = re.split(r'\s+[|｜]\s+|\s+[-–]\s+(?:楽天市場|Amazon\.co\.jp|Yahoo!ショッピング)', text, maxsplit=1, flags=re.I)[0].strip()
    return '' if text in {'商品詳細', '商品情報', '製品情報'} else text


def _model_title(page, title):
    model = unicodedata.normalize('NFKC', title).upper()
    if not re.fullmatch(r'(?=.*[A-Z])(?=.*[0-9])[A-Z0-9_-]{3,32}', model):
        return title
    token = re.compile(r'(?<![A-Z0-9_-])' + re.escape(model) + r'(?![A-Z0-9_-])')
    for key in ('h1', 'producttitle', 'og:title', 'twitter:title', 'title'):
        for value in page.meta[key]:
            longer = _title(value)
            if (len(title) < len(longer) <= 80 and not _PROMO.search(longer)
                    and token.search(unicodedata.normalize('NFKC', longer).upper())):
                return longer
    return title


def _copy(page, product):
    title = _title(product.get('name')) or _title(page.first('og:title', 'twitter:title', 'h1', 'producttitle', 'micro:name', 'title'))
    # Some shops emit a second, incomplete Product node for the same item.
    candidates = [product.get('description')]
    if title:
        candidates.extend(n.get('description') for n in page.nodes
                          if n is not product and 'product' in _types(n)
                          and not n.get('url') and _title(n.get('name')) == title)
    for key in ('og:description', 'description', 'twitter:description', 'micro:description'):
        candidates.extend(page.meta[key])
    model = title
    title = _model_title(page, title)
    short = ''
    for value in candidates:
        text = _description(value)
        if not text or text.rstrip('。') in (title, model) or text in {'商品説明', '商品詳細'}:
            continue
        if len(text) >= 24 and not text.endswith('…'):
            return title, text
        if not short or (short.endswith('…') and not text.endswith('…')):
            short = text
    if not short and title and page.first('og:type').lower() not in ('article', 'blog'):
        for block in page.meta['visible:details']:
            description = _details_text(block, title)
            if description:
                return title, description
    return title, short


_GONE = re.compile(
    r'(?:お探しの|ご指定の|指定された|この|こちらの)?商品(?:ページ)?'
    r'(?:(?:は|が)(?:見つかりません(?:でした)?|存在しません|削除されました)|'
    r'(?:は|の)(?:掲載|販売)(?:を|は|が)?終了しました)。?'
)
_STOCK = {
    'instock': 'in_stock', '在庫あり': 'in_stock', '在庫有り': 'in_stock',
    'outofstock': 'out_of_stock', 'soldout': 'out_of_stock',
    '在庫切れ': 'out_of_stock', '在庫なし': 'out_of_stock', '売り切れ': 'out_of_stock',
    'discontinued': 'discontinued', '販売終了': 'discontinued',
}


def _stock(value):
    if isinstance(value, dict):
        value = value.get('@id')
    if not isinstance(value, str):
        return 'uncertain'
    key = re.sub(r'^(?:https?://(?:www\.)?schema\.org/|schema:)', '', value.lower().strip())
    return _STOCK.get(re.sub(r'[ _-]', '', key.rstrip('/')), 'uncertain')


def _availability(page, product, offers):
    if offers is None:
        return 'uncertain'
    keys = ('product:availability', 'og:availability', 'og:product:availability',
            'product:stock_status', 'micro:availability', 'availability')
    states = {_stock(v) for key in keys for v in page.meta[key]}
    for obj in [product, *offers]:
        if 'availability' in obj:
            states.update(_stock(v) for v in _many(obj['availability']) or [None])
    if not states:
        return None
    # One seller or option being unavailable doesn't mean all of them are.
    if len(states) != 1 or (len(offers) > 1 and any('availability' not in o for o in offers)):
        return 'uncertain'
    return states.pop()


def _identifier(page, product, offers):
    if offers is None:
        return None
    # A specific variant's own identifier is preferable to its parent SKU.
    gtins = ('gtin', 'gtin8', 'gtin12', 'gtin13', 'gtin14')
    for obj in ([offers[0], product] if len(offers) == 1 else [product]):
        for key in (*gtins, 'sku'):
            value = obj.get(key)
            if value is None and obj is product:
                values = set(page.meta['micro:' + key] + page.meta['product:' + key])
                if len(values) == 1:
                    value = values.pop()
            if type(value) not in (str, int):
                continue
            text = str(value).strip()
            if key != 'sku' and len(text) in (8, 12, 13, 14) and re.fullmatch(r'[0-9]+', text):
                return 'gtin:' + text
            if (key == 'sku' and re.fullmatch(r'[\w][\w./:-]{0,127}', text) and
                    text.lower() not in ('n/a', 'unknown', 'none', 'null')):
                return 'sku:' + text
    return None


def _stock_info(page, product, offers, info):
    if page.products > 1 or page.first('og:type').lower() in ('article', 'blog') or any(
            _types(node) & {'article', 'faqpage', 'blogposting'} for node in page.nodes):
        return {}
    # Only page-level headings qualify for a soft removal, never body copy.
    gone = any(_GONE.fullmatch(_title(value)) for key in ('title', 'h1') for value in page.meta[key])
    evidence = (product or page.products == 1 or page.first('og:type').lower() in
                ('product', 'product.item', 'og:product') or
                (info.get('title') and ('price' in info or page.first('product:availability'))))
    state = _availability(page, product, offers)
    if gone:
        if not evidence and not state:
            return {'availability': 'discontinued'}
        if state != 'discontinued':
            state = 'uncertain'
    if not evidence:
        return {}
    result = {'isProduct': True}
    if state:
        result['availability'] = state
    identifier = _identifier(page, product, offers)
    if identifier:
        result['productId'] = identifier
    return result


def extract(html: str, page_url: str) -> dict:
    """Return optional, human-reviewable fields from a single product page."""
    page = _Page()
    try:
        page.feed(html)
        page.close()
    except (ValueError, AssertionError):
        return {}
    refs = {n['@id']: n for n in page.nodes if isinstance(n.get('@id'), str)}
    product = _product(page, refs, page_url)
    if product is None:
        return {}
    title, description = _copy(page, product)
    brand = product.get('brand')
    if isinstance(brand, dict):
        brand = _resolve(brand, refs).get('name')
    image = _image(product.get('image'), page_url) or _image(page.first('og:image:secure_url', 'og:image', 'twitter:image', 'micro:image'), page_url)
    info = {'title': title, 'description': description, 'image': image,
            'brand': _clean(brand or page.first('product:brand', 'og:brand', 'micro:brand'), 60)}
    info = {k: v for k, v in info.items() if v}
    page_title = _clean(page.first('og:title','twitter:title','title'), 180)
    if title and title in page_title and len(page_title) > len(title) + 10:
        info['pageTitle'] = page_title
    offers = _selected_offers(product, refs, page_url)
    info.update(_price(page, offers, refs, page_url))
    stock = _stock_info(page, product, offers, info)
    if stock and not stock.get('isProduct'):
        return stock  # A missing-page heading isn't a replacement product name.
    info.update(stock)
    return info
