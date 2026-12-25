"""Private catalog editor. Run from the repo with python3 _shopping-admin/product_server.py."""
import argparse
import gzip
import http.client
import io
import ipaddress
import json
import mimetypes
import os
from pathlib import Path
import re
import socket
import ssl
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, quote, unquote, urljoin, urlsplit

from metadata import extract

ROOT = Path(__file__).resolve().parent.parent
MAX_HTML = 4 * 1024 * 1024
MAX_URL = 8192
SLOTS = threading.BoundedSemaphore(4)
TRACKERS = ('a8.net', 'trafficgate.net', 'tglink.jp', 'valuecommerce.com',
            'linksynergy.com', 'afl.rakuten.co.jp', 'af.moshimo.com', 'accesstrade.net',
            'affiliate-b.com', 'ad.admitad.com', 'amazon-adsystem.com')


class LookupError(ValueError):
    """Only messages from this class are returned to the editor."""


def destination(url):
    if (not isinstance(url, str) or not url or len(url) > MAX_URL
            or re.search(r'[\x00-\x20\x7f\\]', url)):
        raise LookupError('公開商品ページの HTTPS URL を指定してください。')
    try:
        parts = urlsplit(url)
        host = (parts.hostname or '').encode('idna').decode().lower()
        if parts.scheme != 'https' or parts.port not in (None, 443) or parts.username is not None:
            raise ValueError
        if not re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}', host):
            raise ValueError
        if host.endswith(('.local', '.internal', '.localhost', '.home.arpa', '.localdomain')):
            raise ValueError
    except (ValueError, UnicodeError):
        raise LookupError('公開商品ページの HTTPS URL を指定してください。') from None
    if any(host == name or host.endswith('.' + name) for name in TRACKERS):
        raise LookupError('広告の転送先を特定できません。商品ページのURLを補足してください。')
    path = quote(parts.path or '/', safe="/%:@!$&'()*+,;=-._~")
    if parts.query:
        path += '?' + quote(parts.query, safe="/%?:@!$&'()*+,;=-._~")
    return host, path


def public_address(host):
    addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    for _, _, _, _, addr in addresses:
        ip = ipaddress.ip_address(addr[0])
        if (not ip.is_global or ip.is_multicast or ip.is_reserved
                or (ip.version == 6 and (ip.ipv4_mapped or ip.sixtofour or ip.teredo))):
            raise LookupError('公開されている商品ページを指定してください。')
    return addresses[0][4][0]


def connect(host, proxy, timeout):
    # Resolve and check every redirect. Direct connections use the checked IP,
    # while TLS always verifies the original host. A managed egress proxy, when
    # explicitly configured by the operator, enforces its own destination policy.
    address = public_address(host)
    tls = ssl.create_default_context()
    if proxy:
        conn = http.client.HTTPSConnection(proxy.hostname, proxy.port or 80,
                                           context=tls, timeout=timeout)
        conn.set_tunnel(host, 443)
    else:
        conn = http.client.HTTPSConnection(host, context=tls, timeout=timeout)
        conn._create_connection = lambda _, timeout, source: socket.create_connection(
            (address, 443), timeout, source)
    return conn


def decode(raw, charset):
    meta = re.search(br'''charset\s*=\s*["']?([\w.-]+)''', raw[:4096], re.I)
    encodings = {'utf-8':'utf-8-sig','utf8':'utf-8-sig','shift_jis':'cp932',
                 'shift-jis':'cp932','windows-31j':'cp932','sjis':'cp932',
                 'euc-jp':'euc_jp','iso-2022-jp':'iso2022_jp'}
    preferred = [charset or '', meta[1].decode('ascii') if meta else '', 'utf-8','sjis']
    for hint in preferred:
        if hint.lower() in encodings:
            try:
                return raw.decode(encodings[hint.lower()])
            except UnicodeDecodeError:
                continue
    return raw.decode('utf-8', 'replace')


def refresh_key(host, path):
    # Fragments, a trailing slash and common marketing parameters do not change
    # the item. Keep unknown query parameters (in particular IDs and variants).
    route, _, query = path.partition('?')
    params = tuple((k, v) for k, v in parse_qsl(query, keep_blank_values=True)
                   if not k.lower().startswith('utm_')
                   and k.lower() not in ('gclid', 'fbclid', 'yclid', 'msclkid', 'srsltid'))
    return host.removeprefix('www.'), route.rstrip('/'), params


def guard_redirect(key):
    host, route, params = key
    route = unquote(route).lower()
    product_query = any(v and k.lower() in {'id','item','product','item_id','product_id','sku','variant'}
                        for k, v in params)
    if (re.match(r'^(?:login|auth|signin|captcha)\.', host)
            or re.search(r'/(?:log[-_]?in|sign[-_]?in|auth|oauth|captcha|challenge|'
                         r'errors?|404|410|not[-_]?found|ログイン)(?:[./_-]|$)', route)
            or (not product_query and re.fullmatch(r'(?:/(?:ja|jp|en)(?:-jp)?)?'
                                                   r'(?:/(?:index|home|top)(?:\.\w+)?)?', route))):
        raise LookupError('商品ページ以外に転送されたため、掲載状況を確認できません。')


def guard_wall(html, check_error):
    # A challenge can be returned with HTTP 200, 404 or 410. Check the main
    # headings rather than incidental login links in a shop's navigation.
    headings = re.findall(r'<(?:title|h1)\b[^>]*>(.{0,500}?)</(?:title|h1)\s*>', html, re.I | re.S)
    label = ' '.join(headings) if headings else html[:500]
    if re.search(r'captcha|robot check|verify you are human|access denied|just a moment|'
                 r'\b(?:log[ -]?in|sign[ -]?in|authentication required)\b|'
                 r'ログイン|サインイン|画像認証|本人確認|ロボットではない|アクセスが拒否', label, re.I):
        raise LookupError('認証が必要なため、掲載状況を確認できません。')
    if check_error and re.search(r'\b(?:error|not found|404|410)\b|エラー|ページが見つかりません|'
                                 r'トップページ|ホームページ', label, re.I):
        raise LookupError('商品ページ以外に転送されたため、掲載状況を確認できません。')


def lookup(url, proxy=None, refresh=False):
    deadline = time.monotonic() + 12
    previous = None
    redirected = False
    for _ in range(5):
        host, path = destination(url)
        if refresh:
            key = refresh_key(host, path)
            if previous is not None and previous != key:
                guard_redirect(key)
                redirected = True
            previous = key
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError
        conn = connect(host, proxy, min(remaining, 7))
        try:
            conn.request('GET', path, headers={
                'User-Agent':'ShoppingCatalogPreview/1.0',
                'Accept':'text/html,application/xhtml+xml',
                'Accept-Language':'ja,en;q=0.5',
                'Accept-Encoding':'gzip',
                'Connection':'close',
            })
            response = conn.getresponse()
            if response.status in (301,302,303,307,308) and response.getheader('Location'):
                url = urljoin(url, response.getheader('Location'))
                continue
            missing = refresh and response.status in (404, 410)
            if not missing and (response.status != 200 or response.headers.get_content_type()
                                not in ('text/html', 'application/xhtml+xml')):
                raise LookupError('商品ページを取得できません。直接の商品URLか手入力をお試しください。')
            parts, total = [], 0
            while total <= MAX_HTML:
                if time.monotonic() > deadline:
                    raise TimeoutError
                chunk = response.read1(65536)
                if not chunk:
                    break
                parts.append(chunk)
                total += len(chunk)
            raw = b''.join(parts)
            if len(raw) <= MAX_HTML and response.getheader('Content-Encoding','').lower() == 'gzip':
                raw = gzip.GzipFile(fileobj=io.BytesIO(raw)).read(MAX_HTML+1)
            if len(raw) > MAX_HTML:
                raise LookupError('ページの容量が大きいため、手入力してください。')
            html = decode(raw, response.headers.get_content_charset())
            if refresh:
                guard_wall(html, redirected and not missing)
            info = {'availability':'missing'} if missing else extract(html, url)
            if not info:
                raise LookupError('商品の情報が見つかりません。個別の商品ページを指定するか、手入力してください。')
            result = {'metadata': info, 'source': host}
            if missing:
                result['status'] = response.status
            if redirected:
                result['redirected'] = True
            return result
        finally:
            conn.close()
    raise LookupError('転送の少ない、直接の商品URLを指定してください。')


class Editor(BaseHTTPRequestHandler):
    def log_message(self, *args):
        # Never log link queries or pasted text.
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def respond(self, code, content, mime='application/json; charset=utf-8'):
        if not isinstance(content, bytes):
            content = json.dumps(content, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Referrer-Policy','no-referrer')
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(content)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == '/':
            self.send_response(302)
            self.send_header('Location','/_shopping-admin/editor.html')
            self.end_headers()
            return
        if path in ('/shopping','/shopping/'):
            path = '/shopping/index.html'
        # No directory listing, source files, Git configuration or local drafts.
        if not re.fullmatch(r'/(?:_shopping-admin/(?:editor\.(?:html|css|js)|updates\.js|suggestions\.js)'
                            r'|shopping/(?:index\.html|style\.css|mark\.svg|(?:app|links|categories|icons|data)\.js'
                            r'|images/(?:feature/)?[^/]+\.(?i:jpe?g|png|gif|webp|avif)))', path):
            return self.respond(404,{})
        asset = (ROOT / unquote(path).lstrip('/')).resolve()
        if (not asset.is_relative_to(ROOT) or not asset.is_file()
                or not re.fullmatch(r'[^/]+', unquote(path.rsplit('/',1)[-1]))):
            return self.respond(404,{})
        mime = mimetypes.guess_type(asset.name)[0] or 'application/octet-stream'
        if mime.startswith('text/'):
            mime += '; charset=utf-8'
        self.respond(200,asset.read_bytes(),mime)

    do_HEAD = do_GET

    def do_POST(self):
        if self.path != '/_shopping-admin/product-info':
            return self.respond(404,{})
        # Same-origin UI only. No cross-origin preflight or browser cookies forwarded.
        if (self.headers.get('X-Catalog-Editor') != 'lookup'
                or self.headers.get_content_type() != 'application/json'
                or self.headers.get('Sec-Fetch-Site','same-origin') != 'same-origin'
                or self.headers.get('Origin','') not in self.server.origins):
            return self.respond(403, {})
        if not SLOTS.acquire(blocking=False):
            return self.respond(429, {'error':'少し待ってから、もう一度お試しください。'})
        try:
            size = int(self.headers.get('Content-Length','0'))
            if not 0 < size <= 24576:
                return self.respond(400, {})
            body = json.loads(self.rfile.read(size))
            result = lookup(body.get('url'), self.server.proxy, refresh=body.get('refresh') is True)
        except LookupError as exc:
            return self.respond(422, {'error':str(exc)})
        except TimeoutError:
            return self.respond(504, {'error':'取得に時間がかかっています。再試行するか手入力してください。'})
        except Exception:
            return self.respond(502, {'error':'商品情報を読み取れませんでした。別の商品URLか手入力をお試しください。'})
        finally:
            SLOTS.release()
        self.respond(200, result)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=3000)
    parser.add_argument('--proxy', help='Trusted HTTP egress proxy, without credentials')
    args = parser.parse_args()
    preview = os.getenv('CODEX_PREVIEW_HOST')
    server = ThreadingHTTPServer(('0.0.0.0' if preview else '127.0.0.1',args.port), Editor)
    server.origins = {'https://' + preview} if preview else {
        f'http://localhost:{args.port}', f'http://127.0.0.1:{args.port}'}
    server.proxy = urlsplit(args.proxy) if args.proxy else None
    if server.proxy and (server.proxy.scheme != 'http' or not server.proxy.hostname or server.proxy.username is not None):
        parser.error('Use a trusted HTTP egress proxy without credentials.')
    server.serve_forever()
