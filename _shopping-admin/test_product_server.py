"""Offline tests for the editor lookup. All outbound connections are simulated."""

import gzip
import json
from http.client import HTTPMessage
from io import BytesIO
import unittest
from unittest.mock import Mock, patch

import product_server as server


PRODUCT = 'https://shop.example.org/offer'
ORIGIN = 'http://localhost:3000'


def connection(status=200, body=b'', **headers):
    conn = Mock()
    response = conn.getresponse.return_value
    response.status = status
    response.headers = HTTPMessage()
    for key, value in {'Content-Type': 'text/html; charset=utf-8', **headers}.items():
        response.headers[key] = value
    response.getheader.side_effect = response.headers.get
    response.read1.side_effect = BytesIO(body).read1
    return conn


class ServerTests(unittest.TestCase):
    def post(self, **options):
        message = json.dumps({'url':PRODUCT, **options}).encode()
        handler = Mock()
        handler.path = '/_shopping-admin/product-info'
        handler.server.origins = {ORIGIN}
        handler.headers = HTTPMessage()
        for key, value in {'Origin':ORIGIN, 'Content-Type':'application/json',
                           'X-Catalog-Editor':'lookup', 'Content-Length':str(len(message))}.items():
            handler.headers[key] = value
        handler.rfile = BytesIO(message)
        server.Editor.do_POST(handler)
        return handler.respond.call_args.args

    @patch.object(server, 'connect')
    def test_only_refresh_can_report_missing(self, connect):
        for status in (404,410):
            for payload in ({}, {'refresh':False}, {'refresh':'true'}, {'refresh':1}):
                connect.return_value = connection(status)
                self.assertEqual(self.post(**payload)[0], 422)
            connect.return_value = connection(status, body=b'<title>Page not found</title>')
            self.assertEqual(self.post(refresh=True),
                             (200, {'source':'shop.example.org', 'metadata':{'availability':'missing'},
                                    'status':status}))
        for status in (204,301,400,401,403,429,500,503):
            connect.return_value = connection(status)
            self.assertEqual(self.post(refresh=True)[0], 422)
        for exc, code in ((TimeoutError(),504), (ConnectionError(),502)):
            connect.side_effect = exc
            self.assertEqual(self.post(refresh=True)[0], code)

    @patch.object(server, 'connect')
    def test_refresh_redirects(self, connect):
        for target, changed in (('/offer/',False),('/offer?utm_source=ref',False),
                                ('/offer?variant=3',True),('/products/123', True),
                                ('https://other.example.org/offer',True)):
            connect.side_effect = [connection(302, Location=target),
                                   connection(body=b'<title>Example item</title>')]
            code, result = self.post(refresh=True)
            self.assertEqual(code, 200)
            self.assertEqual('redirected' in result, changed)
            if changed:
                self.assertIs(result['redirected'], True)
        connect.side_effect = [connection(301, Location='/other/product'), connection(410)]
        self.assertEqual(self.post(refresh=True), (200, {'redirected':True,
                         'source':'shop.example.org','status':410,'metadata':{'availability':'missing'}}))

    @patch.object(server, 'connect')
    def test_refresh_never_treats_wall_or_home_as_missing(self, connect):
        for location in ('/', '/index.html', '/home', '/?ref=product', '/ap/signin?next=/offer',
                         '/captcha', '/404', '/error.html', 'https://other.example.org/'):
            with self.subTest(location=location):
                connect.side_effect = [connection(302, Location=location), connection(404)]
                self.assertEqual(self.post(refresh=True)[0], 422)
        for status in (200,404,410):
            for heading in ('<title>CAPTCHA</title>', '<h1>会員ログイン</h1>', 'Access denied'):
                connect.side_effect = [connection(302, Location='/items/3'),
                                       connection(status, body=heading.encode())]
                self.assertEqual(self.post(refresh=True)[0], 422)
        connect.side_effect = [connection(302, Location='/landing'),
                               connection(body=b'<title>Page not found</title>')]
        self.assertEqual(self.post(refresh=True)[0], 422)

    def test_public_https_product_pages_only(self):
        for url in (None, '', 'http://shop.example.org/', 'https://shop.example.org:8080/',
                    'https://user@shop.example.org/', 'https://127.0.0.1/', 'https://[::1]/',
                    'https://localhost/', 'https://printer.local/', 'https://a.example.internal/',
                    'https://px.a8.net/redirect', 'https://trafficgate.net/', PRODUCT + '\n',
                    PRODUCT + 'x' * server.MAX_URL):
            with self.subTest(url=str(url)[:48]), self.assertRaises(server.LookupError):
                server.destination(url)
        self.assertEqual(server.destination(PRODUCT + '?id=3%2F4&variant=5#details'),
                         ('shop.example.org', '/offer?id=3%2F4&variant=5'))

    def test_every_resolved_address_must_be_public(self):
        with patch.object(server.socket, 'getaddrinfo') as dns:
            dns.return_value = [(None, None, None, None, ('93.184.216.34', 443))]
            self.assertEqual(server.public_address('shop.example.org'), '93.184.216.34')
            dns.return_value.append((None, None, None, None, ('192.168.1.1', 443)))
            with self.assertRaises(server.LookupError):
                server.public_address('shop.example.org')

    @patch.object(server, 'connect')
    def test_relative_and_cross_host_redirect(self, connect):
        first = connection(302, Location='/next')
        second = connection(307, Location='https://manufacturer.example.org/catalog/item')
        final = connection(body=b'<title>Test</title><meta property="og:image" content="photo.jpg">')
        connect.side_effect = [first, second, final]
        result = server.lookup(PRODUCT)
        self.assertEqual(result['source'], 'manufacturer.example.org')
        self.assertEqual(result['metadata']['image'], 'https://manufacturer.example.org/catalog/photo.jpg')
        self.assertEqual([c.args[0] for c in connect.call_args_list],
                         ['shop.example.org', 'shop.example.org', 'manufacturer.example.org'])
        for conn, path in zip((first, second, final), ('/offer','/next','/catalog/item')):
            self.assertEqual(conn.request.call_args.args, ('GET', path))
            conn.close.assert_called_once()

    @patch.object(server, 'connect')
    def test_redirect_is_checked_before_connecting(self, connect):
        for location in ('http://shop.example.org/', 'https://127.0.0.1/', '//px.a8.net/redirect'):
            with self.subTest(location=location):
                connect.reset_mock()
                conn = connect.return_value = connection(301, Location=location)
                with self.assertRaises(server.LookupError):
                    server.lookup(PRODUCT)
                connect.assert_called_once()
                conn.close.assert_called_once()

    @patch.object(server, 'connect')
    def test_redirect_limit(self, connect):
        conn = connect.return_value = connection(308, Location=PRODUCT)
        with self.assertRaises(server.LookupError):
            server.lookup(PRODUCT)
        self.assertEqual(connect.call_count, 5)
        self.assertEqual(conn.close.call_count, 5)

    @patch.object(server, 'MAX_HTML', 128)
    @patch.object(server, 'connect')
    def test_reject_non_html_and_large_payloads(self, connect):
        for conn in (
            connection(body=b'<title>test</title>', **{'Content-Type': 'application/json'}),
            connection(body=b'<title>test</title>' + b'x'*128),
            connection(body=gzip.compress(b'<title>test</title>' + b'x'*128),
                       **{'Content-Encoding': 'gzip'}),
        ):
            connect.return_value = conn
            with self.assertRaises(server.LookupError):
                server.lookup(PRODUCT)
            conn.close.assert_called_once()

    @patch.object(server, 'lookup')
    def test_editor_origin_and_size(self, lookup):
        handler = Mock()
        handler.path = '/_shopping-admin/product-info'
        handler.server.origins = {ORIGIN}
        for extra, code in (({'Origin':'https://other.example.org'}, 403),
                            ({'Sec-Fetch-Site':'cross-site'}, 403),
                            ({'X-Catalog-Editor':''}, 403),
                            ({'Content-Type':'text/plain'}, 403),
                            ({'Content-Length':'25000'}, 400)):
            headers = {'Origin':ORIGIN, 'Content-Type':'application/json',
                       'X-Catalog-Editor':'lookup', 'Content-Length':'48', **extra}
            handler.headers = HTTPMessage()
            for key, value in headers.items():
                handler.headers[key] = value
            server.Editor.do_POST(handler)
            handler.respond.assert_called_with(code, {})
        lookup.assert_not_called()
        handler.rfile.read.assert_not_called()


if __name__ == '__main__':
    unittest.main()
