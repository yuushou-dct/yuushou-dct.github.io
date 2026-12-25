"""Offline tests for the editor lookup. All outbound connections are simulated."""

import gzip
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
