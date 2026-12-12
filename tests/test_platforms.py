import importlib.util
from pathlib import Path
import ssl
import sys
import tempfile
import unittest
from unittest.mock import patch

BASE = Path(__file__).resolve().parent.parent
sys.path.insert(0,str(BASE))
import serve
from windows_tls import ensure_certificates


class Platforms(unittest.TestCase):
    def test_windows_network_filters_addresses(self):
        with patch.object(serve,'command',return_value='192.168.1.8\n127.0.0.1\n169.254.1.2\n::1'), patch.object(serve.socket,'gethostname',return_value='MY-PC'):
            self.assertEqual(serve.network('win32'),('MY-PC',['192.168.1.8']))

    def test_phone_instructions(self):
        chooser = serve.setup_page('MY-PC',8443,'abc','https://192.168.1.8:8443/').decode()
        self.assertIn('Какой у тебя телефон?',chooser)
        self.assertLess(chooser.index('У меня iPhone'),chooser.index('У меня Android'))
        self.assertNotIn('Доверие сертификатам',chooser)
        iphone = serve.setup_page('MY-PC',8443,'abc','https://192.168.1.8:8443/','iphone').decode()
        android = serve.setup_page('MY-PC',8443,'abc','https://192.168.1.8:8443/','android').decode()
        for needle in ['Safari','/PocketCards.mobileconfig','Профиль загружен','код-пароль','Не открывай раздел VPN','8 минут','Доверие сертификатам','На экран Домой']:
            self.assertIn(needle,iphone)
        self.assertNotIn('Скачать сертификат Android',iphone)
        self.assertIn('/ca.crt',android)
        self.assertIn('https://192.168.1.8:8443/',android)
        self.assertNotIn('VPN и управление устройством',android)

    def test_console_contains_full_phone_steps_and_actual_urls(self):
        from onboarding import console_guide, steps
        info={'setup':'http://192.168.1.8:18080/','app':'https://192.168.1.8:18443/','fallback':'https://192.168.1.8:18443/'}
        for phone in ['iphone','android']:
            text=console_guide(info,phone)
            for heading,paragraphs,action in steps(phone,info['setup'],info['app']):
                self.assertIn(heading,text)
                for paragraph in paragraphs:self.assertIn(paragraph,text)
                if action:self.assertIn(action[1],text)
            self.assertIn(info['setup'],text)
        iphone=console_guide(info)
        self.assertIn('http://192.168.1.8:18080/PocketCards.mobileconfig',iphone)
        self.assertIn('Доверие сертификатам',iphone)

    def test_windows_tls_reuses_ca_and_supports_ip(self):
        try:
            from cryptography import x509
            from cryptography.hazmat.primitives import serialization
        except ImportError:
            self.skipTest('cryptography is required to exercise the Windows backend')
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            ensure_certificates(root,'MY-PC',['192.168.1.8'])
            ca=(root/'ca.pem').read_bytes()
            context=ssl.create_default_context(cafile=str(root/'ca.pem'))
            context.load_cert_chain(root/'server.pem',root/'server.key')
            cert=x509.load_pem_x509_certificate((root/'server.pem').read_bytes())
            self.assertEqual(cert.issuer,x509.load_pem_x509_certificate(ca).subject)
            self.assertIn('192.168.1.8',[str(ip) for ip in cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value.get_values_for_type(x509.IPAddress)])
            before=(root/'server.pem').read_bytes()
            ensure_certificates(root,'MY-PC',['192.168.1.8'])
            self.assertEqual(before,(root/'server.pem').read_bytes())
            ensure_certificates(root,'MY-PC',['192.168.1.9'])
            self.assertEqual(ca,(root/'ca.pem').read_bytes())
            self.assertNotEqual(before,(root/'server.pem').read_bytes())


if __name__=='__main__':
    unittest.main()
