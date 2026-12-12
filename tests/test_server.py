import importlib.util
from pathlib import Path
import plistlib
import ssl
import subprocess
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import functools

BASE = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('server', BASE / 'serve.py')
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


class LocalServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.original = server.RUNTIME
        server.RUNTIME = Path(cls.temp.name)
        server.certificates('localhost', ['127.0.0.1'])
        cls.context = ssl.create_default_context(cafile=str(server.RUNTIME / 'ca.pem'))
        cls.http = server.Server(('127.0.0.1', 0), functools.partial(server.Handler, secure=True, page=b'setup'))
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(server.RUNTIME / 'server.pem', server.RUNTIME / 'server.key')
        cls.http.socket = context.wrap_socket(cls.http.socket, server_side=True)
        cls.thread = threading.Thread(target=cls.http.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f'https://localhost:{cls.http.server_port}'

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()
        server.RUNTIME = cls.original
        cls.temp.cleanup()

    def read(self, path):
        return urllib.request.urlopen(self.base + path, context=self.context, timeout=5)

    def test_https_with_trusted_ca_and_wasm(self):
        with self.read('/') as result:
            self.assertIn(b'Pocket Cards', result.read())
            self.assertIn("object-src 'none'", result.headers['Content-Security-Policy'])
        with self.read('/vendor/sql-wasm.wasm') as result:
            self.assertEqual(result.headers['Content-Type'], 'application/wasm')
            self.assertTrue(result.read().startswith(b'\x00asm'))

    def test_profile_contains_only_root_certificate(self):
        with self.read('/PocketCards.mobileconfig') as result:
            profile = plistlib.loads(result.read())
        self.assertEqual(len(profile['PayloadContent']), 1)
        self.assertEqual(profile['PayloadContent'][0]['PayloadType'], 'com.apple.security.root')
        self.assertIsInstance(profile['PayloadContent'][0]['PayloadContent'], bytes)

    def test_android_certificate_is_public_der(self):
        with self.read('/ca.crt') as result:
            self.assertIn('PocketCards-CA.crt',result.headers['Content-Disposition'])
            self.assertEqual(result.read(),(server.RUNTIME/'ca.cer').read_bytes())

    def test_setup_phone_routes_and_head(self):
        for path in ['/setup','/setup/','/setup/iphone','/setup/iphone/','/setup/android']:
            with self.read(path) as result:self.assertEqual(result.read(),b'setup')
        req=urllib.request.Request(self.base+'/setup/iphone',method='HEAD')
        with urllib.request.urlopen(req,context=self.context,timeout=5) as result:
            self.assertEqual(result.read(),b'')
            self.assertEqual(result.headers['Content-Type'],'text/html; charset=utf-8')

    def test_private_keys_and_traversal_not_served(self):
        for path in ['/../.local/ca.key','/.local/ca.key','/ca.key','/vendor/','/%2e%2e/serve.py','/serve.py']:
            with self.assertRaises(urllib.error.HTTPError) as result:
                self.read(path)
            self.assertEqual(result.exception.code, 404)

    def test_stable_ca_across_restart(self):
        before = (server.RUNTIME / 'ca.pem').read_bytes()
        server.certificates('localhost', ['127.0.0.1','192.168.1.1'])
        self.assertEqual((server.RUNTIME / 'ca.pem').read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
