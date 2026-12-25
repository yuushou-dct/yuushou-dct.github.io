"""Offline examples for metadata.extract. Run python -B -m unittest test_metadata."""

import json
import unittest

from metadata import extract

URL = 'https://shop.example.jp/products/item-1'


def ld(data):
    return '<script type="application/ld+json">' + json.dumps(data) + '</script>'


def product(offers):
    return ld({'@type': 'Product', 'name': '時計', 'offers': offers})


class MetadataTests(unittest.TestCase):
    def test_interstitial_is_not_a_product(self):
        for title in ('Robot Check', 'Just a moment...', 'アクセスが拒否されました'):
            self.assertEqual(extract(f'<title>{title}</title>', URL), {})

    def test_graph(self):
        markup = ld({'@graph': [
            {'@type': 'WebPage', 'mainEntity': {'@id': '#p'}},
            {'@type': 'Product', '@id': '#p', 'name': '鍋 &amp; 蓋',
             'brand': {'@id': '#brand'}, 'description': '<b>軽量</b>な鍋です。',
             'image': [{'contentUrl': '/images/1.jpg'}], 'offers': {'@id': '#offer'}},
            {'@type': 'Brand', '@id': '#brand', 'name': 'キッチン'},
            {'@type': 'Offer', '@id': '#offer', 'priceCurrency': 'JPY', 'price': 1280},
            {'@type': 'Product', 'name': '関連商品', 'offers': {'price': 20}},
        ]})
        self.assertEqual(extract(markup, URL), {
            'isProduct':True, 'title': '鍋 & 蓋', 'brand': 'キッチン', 'description': '軽量な鍋です。',
            'image': 'https://shop.example.jp/images/1.jpg', 'price': 1280})

    def test_og(self):
        markup = """
        <script type="application/ld+json">oops</script>
        <meta property="og:title" content="テスト | 通販">
        <meta property="og:description" content="はじめての方へ。楽天市場ならお得。">
        <meta property="og:image" content="//images.example.jp/new.jpg?a=1&amp;b=2">
        <meta property="product:price:amount" content="1,280.00">
        <meta property="product:price:currency" content="JPY">
        <meta property="product:brand" content="月">
        """
        self.assertEqual(extract(markup, URL), {
            'isProduct':True, 'title': 'テスト', 'description': 'はじめての方へ。', 'brand': '月',
            'price': 1280, 'image': 'https://images.example.jp/new.jpg?a=1&b=2'})

    def test_offer_price_specification(self):
        markup = product({'priceSpecification': {
            '@type': 'UnitPriceSpecification', 'price': '0', 'priceCurrency': 'jpy'}})
        self.assertEqual(extract(markup, URL)['price'], 0)

    def test_microdata(self):
        markup = """
        <div itemscope itemtype="https://schema.org/Product">
          <h1 itemprop="name">商品名</h1>
          <span itemprop="brand"><span itemprop="name">青空</span></span>
          <meta itemprop="priceCurrency" content="JPY">
          <span itemprop="price">￥１，２８０<span>円</span></span>
          <img itemprop="image" src="../test.jpg">
        </div><aside><span itemprop="price">500円</span></aside>"""
        self.assertEqual(extract(markup, URL), {
            'isProduct':True, 'title': '商品名', 'brand': '青空', 'price': 1280, 'image': 'https://shop.example.jp/test.jpg'})

    def test_main_price(self):
        markup = """
        <span id="productTitle">商品名</span>
        <div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">￥2,400</span>
        <span aria-hidden="true">￥2,400</span></span></div>
        <div id="recommendations"><meta itemprop="price" content="25円"></div>
        <div class="a-price"><span class="a-offscreen">￥50</span></div>"""
        self.assertEqual(extract(markup, 'https://www.amazon.co.jp/dp/TEST'), {'isProduct':True, 'title': '商品名', 'price': 2400})

    def test_no_guessing(self):
        self.assertEqual(extract('<p>1980円、送料は100円</p><img src="/1.png">', URL), {})
        for value in ('1,28', '500〜700円', '500.1', '-100', True, 10**20):
            self.assertNotIn('price', extract(product({'price': value, 'priceCurrency': 'JPY'}), URL))
        self.assertNotIn('price', extract(product({'price': '¥100'}), 'https://example.cn/product'))
        self.assertNotIn('price', extract(product({'price': 400}), URL))

    def test_yen_ranges_and_conflicts(self):
        for offer in (dict(price=400, priceCurrency='USD'),
                      dict(lowPrice=200, highPrice=600, priceCurrency='JPY'),
                      dict(lowPrice=500, priceCurrency='JPY'),
                      [dict(price=600, priceCurrency='JPY'), dict(price=800, priceCurrency='JPY')]):
            candidate = extract(product(offer), URL)
            self.assertIn('priceNote', candidate)
            self.assertNotIn('price', candidate)
        self.assertNotIn('price', extract(product({'price': '300円'}) +
                                          '<meta itemprop="price" content="600円">', URL))
        self.assertEqual(extract(product({'lowPrice': 500, 'highPrice': 500, 'priceCurrency':'JPY'}), URL)['price'], 500)

    def test_listing(self):
        self.assertEqual(extract('<title>検索結果 - 通販</title>' + product({'price': '300円'}), URL), {})
        self.assertEqual(extract(ld({'@type':'ItemList', 'itemListElement': [
            {'@type':'Product', 'offers': {'price': '300円'}}]}), URL), {})
        self.assertEqual(extract(product({'price': '300円'}) + product({'price': '200円'}), URL), {})

    def test_summary_and_unsafe_images(self):
        sentence = '晴れた日に、近くの公園でのピクニックやお散歩に使える軽量のバッグです。'
        markup = ld({'@type':'Product','description':sentence * 5,
                     'image':['javascript:alert(1)','https://user:pass@example.com/x','http://test.jp']})
        result = extract(markup, URL)
        self.assertNotIn('image', result)
        self.assertTrue(result['description'].endswith('。'))
        self.assertLessEqual(len(result['description']), 115)

    def test_shopify_exact_variant(self):
        page = 'https://www.ankerjapan.com/products/a3955'
        selected = page + '?variant=44004222304417'
        description = '通勤や通学の音楽を楽しむための完全ワイヤレスイヤホンです。'
        markup = (ld({'@type': 'Product', 'name': 'Soundcore P40i', 'description': description}) +
                  ld({'@type': 'Product', 'name': '【公式】Soundcore P40i',
                      'description': 'Soundcore P40i', 'url': page,
                      'offers': [{'url': selected, 'priceCurrency': 'JPY', 'price': 8000},
                                 {'url': page + '?variant=2', 'priceCurrency': 'JPY', 'price': 7000}]}) +
                  '<meta property="og:title" content="Soundcore P40i | 完全ワイヤレスイヤホンの製品情報">'
                  '<meta property="og:price:amount" content="8000"><meta property="og:price:currency" content="JPY">')
        result = extract(markup, selected + '&utm_source=test#detail')
        self.assertEqual(result, {'isProduct':True, 'title': 'Soundcore P40i', 'price': 8000, 'description': description,
                                  'pageTitle':'Soundcore P40i | 完全ワイヤレスイヤホンの製品情報'})
        for url in (page, page+'?variant=2', page+'?variant=unknown'):
            result = extract(markup, url)
            self.assertNotIn('price', result)
            self.assertIn('priceNote', result)

    def test_prefer_complete_sentences(self):
        markup = ld({'@type':'Product', 'name':'マグ', 'description':'説明'*100}) + """
        <meta property="og:description" content="マグならABC公式ストア。持ち運べるふた付きのマグです。保温と保冷の両方に対応します。">"""
        self.assertEqual(extract(markup, URL)['description'], '持ち運べるふた付きのマグです。保温と保冷の両方に対応します。')

    def test_unique_variant_wins_over_generic_duplicate(self):
        generic = {'@type':'Product', 'name':'カップ', 'url':URL,
                   'offers':{'priceCurrency':'JPY', 'price':800}}
        special = {'@type':'Product', 'name':'カップ（大）', 'url':URL,
                   'offers':{'priceCurrency':'JPY', 'price':1200, 'url':'?variant=001'}}
        markup = ld([generic, special])
        self.assertEqual(extract(markup, URL+'?variant=001'), {'isProduct':True, 'title':'カップ（大）','price':1200})
        self.assertEqual(extract(markup, URL), {})

    def test_canonical_product_keeps_query_id(self):
        markup = ld([{'@type':'Product','name':'バッグ','url':'?item=1'},
                     {'@type':'Product','name':'バッグ（小）','url':'?item=2'}])
        self.assertEqual(extract(markup, URL+'?item=2&variant=black&gclid=abc')['title'], 'バッグ（小）')
        self.assertEqual(extract(markup, URL+'?item=3&variant=black'), {})
        self.assertEqual(extract(markup, URL+'?variant=black'), {})

    def test_fallback_copy_and_price(self):
        markup = ld({'@type':'Product', 'name':'商品詳細', 'description':'商品説明'}) + """
        <meta property="og:title" content="ステンレスマグ | 商品情報">
        <meta property="og:description" content="持ち運びに便利なふた付きのマグカップです。">
        <meta property="og:price" content="1760"><meta property="og:price:currency" content="JPY">"""
        self.assertEqual(extract(markup, URL), {'isProduct':True, 'title':'ステンレスマグ', 'price':1760,
                         'description':'持ち運びに便利なふた付きのマグカップです。'})

    def test_item_heading_in_header(self):
        markup = ('<header><h1>ふた付きケトル</h1></header>'
                  '<div class="product-description"><header>商品の紹介文</header>木製の持ち手です。</div>')
        self.assertEqual(extract(markup, URL), {'title':'ふた付きケトル', 'description':'木製の持ち手です。'})

    def test_visible_description_only_when_needed(self):
        for attr in ('id="productDescription"', 'class="rte product-description"',
                     'class="product__description rte"'):
            with self.subTest(attr=attr):
                markup = f"""<div {attr}>
                  <h2>商品の説明</h2><p>持ち手に<b>天然木</b>を使用しています。</p>
                  <p>長さは約30cmです。</p></div>"""
                result = extract(product({'price': '1200円'}) + markup, URL)
                self.assertEqual(result['price'], 1200)
                self.assertEqual(result['description'], '持ち手に天然木を使用しています。長さは約30cmです。')
                meta = ld({'@type':'Product', 'name':'商品名', 'description':'詳しい説明です。'})
                self.assertEqual(extract(meta + markup, URL)['description'], '詳しい説明です。')

    def test_feature_bullets_skip_controls_and_promotions(self):
        markup = """
          <h1>軽量マグ</h1>
          <nav><div class="product-description">非表示の商品</div></nav>
          <div id="feature-bullets">
            <h3>この商品について</h3>
            <div hidden>非表示の項目</div><p aria-hidden="true">装飾用の文言</p>
            <p style="Display: none">非表示の説明</p>
            <button>この商品を購入</button><a>トップページへ</a>
            <ul><li>送料無料！ポイント10倍。</li>
                <li><span>ふた付きで持ち運びに便利</span></li>
                <li>保温・保冷に対応しています。</li></ul>
            <script>var foo = "見せないデータ";</script>
          </div>"""
        result = extract(markup, URL)
        self.assertEqual(result['description'], 'ふた付きで持ち運びに便利。保温・保冷に対応しています。')
        self.assertNotIn('price', result)

    def test_no_general_page_or_recommendation_scraping(self):
        block = '<div class="product-description">チタン製のカップです。</div>'
        for markup in ('<h1>カップ</h1><div class="recommended">' + block + '</div>',
                       '<h1>カップ</h1><div class="description">チタン製のカップです。</div>',
                       '<meta property="og:type" content="article"><h1>旅行記</h1>' + block,
                       '<title>検索結果</title>' + block, block):
            self.assertNotIn('description', extract(markup, URL))

    def test_model_title_uses_exact_match(self):
        markup = ld({'@type':'Product', 'name':'ABC-100', 'description':'ABC-100'})
        detail = '<div class="product-description">単三電池で動作します。</div>'
        h1 = '<h1>卓上ラジオ ABC-100</h1>'
        self.assertEqual(extract(markup + h1 + detail, URL),
                         {'isProduct':True, 'title':'卓上ラジオ ABC-100','description':'単三電池で動作します。'})
        for title in ('卓上ラジオ ABC-1000', '卓上ラジオ ABC-100-S', '送料無料 ABC-100'):
            self.assertEqual(extract(markup + '<h1>' + title + '</h1>', URL)['title'], 'ABC-100')

    def test_offer_availability(self):
        for raw, expected in (('https://schema.org/Discontinued', 'discontinued'),
                              ('http://schema.org/OutOfStock', 'out_of_stock'),
                              ('SoldOut', 'out_of_stock'), ('preorder', 'uncertain'),
                              ({'@id':'https://schema.org/InStock'}, 'in_stock')):
            with self.subTest(raw=raw):
                result = extract(product({'availability': raw}), URL)
                self.assertEqual(result['availability'], expected)
                self.assertTrue(result['isProduct'])
        self.assertNotIn('availability', extract(product({'price': '0円'}), URL))

    def test_offer_price_stock_and_sku_select_same_variant(self):
        markup = ld({'@type':'Product', 'name':'バッグ', 'sku':'PARENT', 'offers':[
            {'availability':'SoldOut','sku':'BK-500','url':'?variant=black','price':'500円'},
            {'availability':'InStock','sku':'WT-700','url':'?variant=white','price':'700円'}]})
        result = extract(markup, URL+'?variant=white&utm_medium=test')
        self.assertEqual(result['availability'], 'in_stock')
        self.assertEqual(result['productId'], 'sku:WT-700')
        self.assertEqual(result['price'], 700)
        self.assertEqual(extract(markup, URL+'?variant=black')['availability'], 'out_of_stock')
        for url in (URL, URL+'?variant=red'):
            self.assertEqual(extract(markup, url)['availability'], 'uncertain')
        self.assertNotIn('productId', extract(markup, URL+'?variant=red'))

    def test_micro_stock_and_identifier(self):
        markup = """
        <div itemscope itemtype="https://schema.org/Product">
            <h1 itemprop="name">シャツ</h1>
            <link itemprop="availability" href="https://schema.org/InStock">
            <meta itemprop="gtin13" content="4901234567894">
            <meta itemprop="sku" content="ABC123">
        </div>
        <section class="related-products">
            <meta itemprop="availability" content="Discontinued">
        </section>"""
        result = extract(markup, URL)
        self.assertEqual(result['availability'], 'in_stock')
        self.assertEqual(result['productId'], 'gtin:4901234567894')

    def test_opengraph_stock_and_mixed_signals(self):
        markup = ('<meta property="og:type" content="product">'
                  '<meta property="product:availability" content="out of stock">')
        self.assertEqual(extract(markup, URL), {'isProduct':True, 'availability':'out_of_stock'})
        for html in (markup + product({'availability':'Discontinued'}),
                     product([{'availability':'Discontinued'}, {'price':'100円'}]),
                     product([{'availability':'SoldOut'}, {'availability':'InStock'}]),
                     product({'availability':['InStock', 'SoldOut']})):
            self.assertEqual(extract(html, URL)['availability'], 'uncertain')

    def test_only_unmistakable_gone_heading(self):
        for heading in ('<title>お探しの商品が見つかりませんでした。 | 店舗</title>',
                        '<h1>この商品は販売を終了しました</h1>',
                        '<h1>ご指定の商品ページは削除されました。</h1>'):
            self.assertEqual(extract(heading, URL), {'availability':'discontinued'})
        for markup in ('<p>この商品は販売を終了しました。</p>',
                       '<h1>現在、在庫がありません</h1>',
                       '<title>ページが見つかりません</title>',
                       '<title>商品が見つかりませんでしたか？</title>',
                       '<meta property="og:type" content="article"><h1>商品が見つかりません</h1>',
                       '<div class="reviews"><h1>商品が見つかりません</h1></div>',
                       '<h1 hidden>商品が見つかりません</h1>',
                       '<div id="productTitle">商品が見つかりません</div>',
                       '<title>検索結果</title><h1>商品が見つかりません</h1>',
                       '<section class="recommendations"><h1>商品が見つかりません</h1></section>'):
            result = extract(markup, URL)
            self.assertNotIn('availability', result)
            self.assertNotIn('isProduct', result)
        live = product({'availability':'InStock'}) + '<h1>商品が見つかりません</h1>'
        self.assertEqual(extract(live, URL)['availability'], 'uncertain')

if __name__ == '__main__':
    unittest.main()
