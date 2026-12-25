"""Optional offline Chromium checks. All URLs are fulfilled locally or blocked."""
import json
from pathlib import Path
from shutil import which
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SITE = "https://catalog.invalid/shopping/"
AD = ('<a href="https://px.a8.net/svt/ejp?a8mat=TEST&amp;a8ejpredirect='
      'https%3A%2F%2Fshop.invalid%2Fitem%2F1" rel="nofollow" target="_blank">'
      '<img border="0" width="120" height="90" alt="ABC イヤホン" '
      'src="https://shop.invalid/p.jpg"></a>\n'
      '<img width="1" height="1" src="https://www1.a8.net/0.gif?a8mat=TEST" alt="">')
ROW = dict(approved=True, company="テスト会社", site=SITE, html=AD)


def check(browser, width):
    context = browser.new_context(viewport={"width": width, "height": 800}, service_workers="block")
    errors, external = [], []
    catalog = None

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != "catalog.invalid":
            external.append((url.hostname, url.path))
            route.abort()
            return
        if url.path == "/shopping/data.js" and catalog:
            route.fulfill(body=catalog, content_type="text/javascript")
            return
        path = ROOT / url.path.lstrip("/")
        if path.is_dir():
            path = path / "index.html"
        if not path.is_file() or not path.resolve().is_relative_to(ROOT):
            errors.append(url.path)
            route.abort()
            return
        route.fulfill(path=path)

    context.route("**/*", serve)
    page = context.new_page()
    page.set_default_timeout(4500)
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.goto("https://catalog.invalid/_shopping-admin/editor.html")
    page.fill("#paste", AD)
    assert page.input_value("#title") == "ABC イヤホン"
    assert page.input_value("#sub") == "イヤホン・ヘッドホン"
    assert page.is_disabled("#preview")
    page.fill("#a8-site", SITE)
    page.click("#save")
    assert page.evaluate("data.products.length") == 0
    page.check("#a8-approved")
    page.click("#save")
    assert page.evaluate("data.products.length") == 1
    assert page.evaluate("data.products[0].a8Html") == AD

    rows = [ROW, dict(ROW, html=AD.replace("TEST", "OTHER")),
            dict(ROW, approved=False), dict(ROW, html=AD.replace('border=', 'onerror=')),
            dict(ROW, html=AD.replace('0.gif', 'wrong.gif')),
            dict(ROW, html=AD.replace('%2F1"', '%2F2"'), title='スニーカー', price='1,000円')]
    page.locator("#a8-file").set_input_files({
        "name": "batch.json", "mimeType": "application/json", "buffer": json.dumps(rows).encode()
    })
    page.wait_for_function("data.products.length === 2")
    report = page.text_content("#a8-report")
    assert "1社・1商品を追加、未登録 5件" in report and report.count("重複") == 2, report
    assert page.evaluate("data.products[0].price") == 1000
    page.click("#update-products")
    page.wait_for_selector("#update-actions")
    assert "自動取得対象外" in page.text_content("#update-list")
    page.click("#update-stop")
    page.click("#view")
    preview = page.frame_locator("#viewer iframe")
    preview.locator(".a8-placement").first.scroll_into_view_if_needed()
    assert preview.locator(".a8-placement a, .a8-placement img").count() == 0
    assert not external and not errors, (external, errors)
    catalog = page.evaluate("exportData(visibleItems(data))")
    assert "テスト会社" not in catalog
    assert page.evaluate("parseData(exportData(visibleItems(data))).products[1].a8Html") == AD
    page = context.new_page()
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.goto(SITE + "?q=ABC")
    page.locator(".a8-placement").scroll_into_view_if_needed()
    page.wait_for_selector(".a8-placement a")
    assert page.locator(".a8-placement img").count() == 2
    assert page.locator(".a8-placement a").get_attribute("href") == AD.split('"')[1].replace("&amp;", "&")
    page.click(".product")
    assert page.locator("#detail .a8-placement a").count() == 1
    page.click("#detail .close")
    page.wait_for_selector(".card .a8-placement a")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert sorted(external) == [('shop.invalid', '/p.jpg'), ('www1.a8.net', '/0.gif')], external
    assert not errors, errors
    context.close()
    print(width, 'OK')


if __name__ == "__main__":
    with sync_playwright() as runner:
        chrome = runner.chromium.launch(executable_path=which("chromium"))
        for size in (320, 390, 1360):
            check(chrome, size)
        chrome.close()
