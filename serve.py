#!/usr/bin/env python3
"""Local-only deployment; Python stdlib + installed OpenSSL, no build step."""
import argparse
import functools
import hashlib
import html
import http.server
import ipaddress
import json
import os
from pathlib import Path
import plistlib
import socket
import ssl
import subprocess
import sys
import threading
import uuid

BASE = Path(__file__).resolve().parent
APP = BASE / 'app'
RUNTIME = BASE / '.local'


def command(*args):
    return subprocess.check_output(args, stderr=subprocess.DEVNULL, text=True, errors='replace').strip()


def local_address(value):
    try:
        address = ipaddress.ip_address(value)
        return address.version == 4 and address.is_private and not address.is_loopback and not address.is_link_local and not address.is_unspecified
    except ValueError:
        return False


def network(platform=None):
    platform = platform or sys.platform
    if platform == 'win32':
        addresses = []
        try:
            output = command('powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
                'Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | ForEach-Object { $_.IPv4Address.IPAddress }')
            addresses = [ip.strip() for ip in output.splitlines() if local_address(ip.strip())]
        except (OSError, subprocess.CalledProcessError):
            pass
        if not addresses:
            try:
                with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
                    probe.connect(('192.0.2.1', 9))  # routing lookup; no data is sent
                    ip = probe.getsockname()[0]
                    if local_address(ip): addresses.append(ip)
            except OSError:
                pass
        try:
            name = socket.gethostname().encode('idna').decode('ascii')
        except UnicodeError:
            name = 'pocketcards.local'
        return name, sorted(set(addresses))
    addresses = []
    for interface in ('en0', 'en1', 'en2', 'en3', 'en4', 'en5'):
        try:
            address = command('/usr/sbin/ipconfig', 'getifaddr', interface)
            if local_address(address):
                addresses.append(address)
        except (OSError, ValueError, subprocess.CalledProcessError):
            pass
    try:
        name = command('/usr/sbin/scutil', '--get', 'LocalHostName') + '.local'
    except (OSError, subprocess.CalledProcessError):
        name = socket.gethostname()
    if not name or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-.' for c in name):
        name = 'localhost'
    return name, sorted(set(addresses))


def certificates(hostname, addresses):
    RUNTIME.mkdir(mode=0o700, exist_ok=True)
    RUNTIME.chmod(0o700)
    if sys.platform == 'win32':
        import csv
        sid = next(csv.reader([command('whoami', '/user', '/fo', 'csv', '/nh')]))[1]
        subprocess.run(['icacls', str(RUNTIME), '/inheritance:r', '/grant:r', '*'+sid+':(OI)(CI)F', '*S-1-5-18:(OI)(CI)F'], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    old_umask = os.umask(0o077)
    try:
        if (BASE/'runtime').is_dir():
            from portable_tls import ensure_certificates
            ensure_certificates(BASE,RUNTIME,hostname,addresses)
            ca_pem = RUNTIME/'ca.pem'
        elif sys.platform == 'win32':
            from windows_tls import ensure_certificates
            ensure_certificates(RUNTIME, hostname, addresses)
            ca_pem = RUNTIME / 'ca.pem'
        else:
            ca_key, ca_pem = RUNTIME / 'ca.key', RUNTIME / 'ca.pem'
            if not ca_key.exists() or not ca_pem.exists():
                subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '3650', '-keyout', str(ca_key), '-out', str(ca_pem), '-subj', '/CN=Pocket Cards Personal Local CA', '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0', '-addext', 'keyUsage=critical,keyCertSign,cRLSign'], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            sans = ['DNS:' + hostname, 'DNS:localhost', 'IP:127.0.0.1'] + ['IP:' + ip for ip in addresses]
            marker = RUNTIME / 'sans.json'
            cert, key = RUNTIME / 'server.pem', RUNTIME / 'server.key'
            renew = not cert.exists() or not key.exists() or not marker.exists() or json.loads(marker.read_text()) != sans
            if not renew:
                renew = subprocess.run(['openssl', 'x509', '-checkend', '604800', '-noout', '-in', str(cert)], capture_output=True).returncode != 0
            if renew:
                ext = RUNTIME / 'extensions.cnf'
                ext.write_text('basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=' + ','.join(sans) + '\n')
                csr = RUNTIME / 'server.csr'
                subprocess.run(['openssl', 'req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-keyout', str(key), '-out', str(csr), '-subj', '/CN=' + hostname], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                subprocess.run(['openssl', 'x509', '-req', '-in', str(csr), '-CA', str(ca_pem), '-CAkey', str(ca_key), '-CAcreateserial', '-out', str(cert), '-days', '365', '-sha256', '-extfile', str(ext)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                marker.write_text(json.dumps(sans))
        der = ssl.PEM_cert_to_DER_cert(ca_pem.read_text())
        (RUNTIME / 'ca.cer').write_bytes(der)
        profile = {
            'PayloadContent': [{
                'PayloadType': 'com.apple.security.root',
                'PayloadVersion': 1,
                'PayloadIdentifier': 'local.pocketcards.root',
                'PayloadUUID': str(uuid.uuid5(uuid.NAMESPACE_OID, hashlib.sha256(der).hexdigest())),
                'PayloadDisplayName': 'Pocket Cards — локальный сертификат',
                'PayloadDescription': 'Сертификат для загрузки Pocket Cards с твоего компьютера по Wi-Fi. Профиль не настраивает VPN, прокси или управление устройством.',
                'PayloadCertificateFileName': 'PocketCards-CA.cer',
                'PayloadContent': der,
            }],
            'PayloadType': 'Configuration',
            'PayloadVersion': 1,
            'PayloadIdentifier': 'local.pocketcards.profile',
            'PayloadUUID': str(uuid.uuid5(uuid.NAMESPACE_URL, hashlib.sha256(der).hexdigest())),
            'PayloadDisplayName': 'Pocket Cards — личный компьютер',
            'PayloadDescription': 'Один корневой сертификат для локального HTTPS. Без управления устройством, VPN и прокси.',
            'PayloadRemovalDisallowed': False,
            'PayloadContentScope': 'User',
        }
        (RUNTIME / 'PocketCards.mobileconfig').write_bytes(plistlib.dumps(profile))
        return hashlib.sha256(der).hexdigest().upper()
    finally:
        os.umask(old_umask)


def setup_page(host, https_port, fingerprint, ip_fallback):
    url = f'https://{host}:{https_port}/'
    return f'''<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Установка Pocket Cards</title>
<style>body{{font:16px/1.7 -apple-system,sans-serif;max-width:620px;margin:40px auto;padding:0 24px;color:#294d3b;background:#f6f5ee}}h1{{line-height:1.2;letter-spacing:-1px}}a{{color:#294d3b}}.button{{display:inline-block;background:#294d3b;color:white;padding:13px 20px;border-radius:12px;text-decoration:none}}li{{margin:20px 0}}code{{overflow-wrap:anywhere;font-size:12px}}small{{color:#758176}}hr{{border:0;border-top:1px solid #dfe3d8;margin:30px 0}}</style>
<h1>Твои карточки.<br>Теперь на телефоне.</h1><p>Компьютер и телефон должны быть в одной Wi-Fi-сети. Выбери инструкцию для своего телефона.</p>
<h2>Android · Chrome</h2><ol>
<li><a class="button" href="/ca.crt">Скачать сертификат Android</a></li>
<li>В настройках Android найди «Установка сертификата» → <b>Сертификат центра сертификации (CA)</b>. Выбери скачанный <b>PocketCards-CA.crt</b>. Это не сертификат Wi-Fi или VPN. Названия пунктов зависят от производителя; может понадобиться PIN телефона.</li>
<li>Открой <a href="{html.escape(ip_fallback)}"><b>приложение в Chrome по IP-адресу</b></a>. Предупреждений о сертификате быть не должно. Если они остаются, проверь установку CA и адрес; не обходи предупреждение.</li>
<li>В меню Chrome <b>⋮ → Установить приложение</b> или <b>Добавить на главный экран</b> (в некоторых версиях «Установить и создать ярлык»).</li>
<li>Запусти через иконку, дождись «Готово к работе без интернета», импортируй .apkg из файлов телефона. Включи авиарежим и отдельно выключи Wi-Fi, полностью закрой и открой приложение. Проверь карточку, звук и сохранение ответа. Затем компьютер можно выключить.</li></ol>
<h2>iPhone · Safari</h2><p>Открой эту страницу в Safari.</p>
<ol><li><a class="button" href="/PocketCards.mobileconfig">Скачать сертификат</a><br>Разреши загрузку профиля.</li>
<li>Открой <b>Настройки → Основные → VPN и управление устройством</b> (либо «Профиль загружен» в начале настроек). Установи профиль <b>Pocket Cards — личный компьютер</b>. Потребуется код-пароль iPhone.</li>
<li>Открой <b>Настройки → Основные → Об этом устройстве → Доверие сертификатам</b>. Включи полное доверие к <b>Pocket Cards Personal Local CA</b>.</li>
<li>Вернись в Safari и <a href="{html.escape(url)}"><b>открой приложение</b></a>. Предупреждений о сертификате быть не должно.</li>
<li>Нажми «Поделиться» → <b>На экран Домой</b>. Если есть переключатель «Открывать как веб-приложение», включи его.</li>
<li><b>Запусти приложение через новую иконку</b> и дождись «Готово к работе без интернета». Загрузи свой .apkg кнопкой «Добавить».</li>
<li>После завершения импорта включи авиарежим и полностью закрой/открой приложение. Проверь вопрос, ответ и звук. Только после этой проверки выключай сервер на компьютере.</li></ol>
<p><a class="button" href="{html.escape(url)}">Открыть Pocket Cards →</a></p>
<hr><p><b>Если адрес не открывается:</b> проверь общую Wi-Fi-сеть, разрешение локальной сети для Safari (если iOS его запросит), VPN и брандмауэр компьютера. Компьютер должен оставаться включённым при установке.</p>
<p>Запасной адрес по IP: <code>{html.escape(ip_fallback)}</code>. Выбирай один адрес и пользуйся им постоянно: разные адреса имеют отдельные данные приложения.</p>
<p><small>Профиль содержит только корневой сертификат. Его закрытый ключ хранится на этом компьютере и не выдаётся сервером. Отпечаток SHA-256 сертификата (такой же показан в Терминале):<br><code>{fingerprint}</code></small></p>
<p><small>Для обновления запусти тот же сервер и открой приложение с включённым Wi-Fi. Не удаляй .local: это сертификат, которому доверяет твой iPhone. Удаление данных приложения может стереть прогресс — сохраняй его копии через настройки.</small></p></html>'''.encode()


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".wasm":"application/wasm", ".webmanifest":"application/manifest+json"}

    def __init__(self, *args, secure=False, page=b'', **kwargs):
        self.secure = secure
        self.page = page
        super().__init__(*args, directory=str(APP), **kwargs)

    def end_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Cache-Control', 'no-cache')
        if self.secure:
            self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self' blob:; connect-src 'self'; worker-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
        super().end_headers()

    def do_GET(self):
        self.serve(head=False)

    def do_HEAD(self):
        self.serve(head=True)

    def serve(self, head):
        path = self.path.split('?', 1)[0]
        if path in ('/setup', '/setup/') or (not self.secure and path == '/'):
            return self.send_data(self.page, 'text/html; charset=utf-8', head)
        if path in ('/PocketCards.mobileconfig', '/ca.cer', '/ca.crt'):
            filename = 'ca.cer' if path == '/ca.crt' else path[1:]
            return self.send_data((RUNTIME / filename).read_bytes(), 'application/x-apple-aspen-config' if filename.endswith('mobileconfig') else 'application/x-x509-ca-cert', head, 'PocketCards-CA.crt' if path == '/ca.crt' else filename)
        if path == '/health':
            return self.send_data(b'Pocket Cards OK\n', 'text/plain', head)
        if not self.secure:
            return self.send_error(404)
        # Exact allowlist: no directory listing, traversal, runtime keys or source tree.
        allowed = {'/' + p.relative_to(APP).as_posix() for p in APP.rglob('*') if p.is_file()}
        if path != '/' and path not in allowed:
            return self.send_error(404)
        if head:
            return super().do_HEAD()
        return super().do_GET()

    def send_data(self, data, content_type, head, filename=None):
        self.send_response(200)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(data)))
        if filename:
            self.send_header('Content-Disposition', 'attachment; filename="' + filename + '"')
        self.end_headers()
        if not head:
            self.wfile.write(data)

    def list_directory(self, path):
        self.send_error(404)
        return None

    def log_message(self, fmt, *args):
        if args and str(args[1] if len(args) > 1 else '').startswith(('4', '5')):
            super().log_message(fmt, *args)


def main():
    parser = argparse.ArgumentParser(description='Pocket Cards — сервер установки по Wi-Fi')
    parser.add_argument('--http-port', type=int, default=8080)
    parser.add_argument('--https-port', type=int, default=8443)
    parser.add_argument('--prepare-only', action='store_true')
    parser.add_argument('--host-ip', action='append', default=[], help='Local Wi-Fi IPv4, if detection fails')
    args = parser.parse_args()
    hostname, addresses = network()
    if any(not local_address(ip) for ip in args.host_ip):
        parser.error('--host-ip must be a local non-loopback IPv4 address')
    addresses = sorted(set(addresses + args.host_ip))
    if sys.platform == 'win32':
        if not addresses: raise RuntimeError('No local IPv4 found. Connect Wi-Fi or use --host-ip 192.168.x.x.')
    fingerprint = certificates(hostname, addresses)
    fallback = f'https://{addresses[0] if addresses else hostname}:{args.https_port}/'
    preferred = addresses[0] if sys.platform == 'win32' else hostname
    page = setup_page(preferred, args.https_port, fingerprint, fallback)
    info = {'hostname':hostname, 'ips':addresses, 'setup':f'http://{preferred}:{args.http_port}/', 'app':f'https://{preferred}:{args.https_port}/', 'fallback':fallback, 'fingerprint':fingerprint}
    (RUNTIME / 'connection.json').write_text(json.dumps(info, ensure_ascii=False, indent=2))
    if args.prepare_only:
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(RUNTIME / 'server.pem', RUNTIME / 'server.key')
    http = Server(('0.0.0.0', args.http_port), functools.partial(Handler, secure=False, page=page))
    try:
        https = Server(('0.0.0.0', args.https_port), functools.partial(Handler, secure=True, page=page))
    except Exception:
        http.server_close()
        raise
    https.socket = context.wrap_socket(https.socket, server_side=True)
    threading.Thread(target=http.serve_forever, daemon=True).start()
    threading.Thread(target=https.serve_forever, daemon=True).start()
    print('\nPOCKET CARDS · IPHONE / ANDROID\n', flush=True)
    print('Открой на телефоне (Safari / Chrome): ' + info['setup'], flush=True)
    for ip in addresses:
        print(f'Или по IP: http://{ip}:{args.http_port}/', flush=True)
    print('\nПриложение: ' + info['app'], flush=True)
    print('SHA-256 сертификата: ' + fingerprint, flush=True)
    print('\nОставь окно открытым до завершения установки. Остановить: Ctrl+C.\n', flush=True)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        pass
    finally:
        http.shutdown()
        https.shutdown()
        http.server_close()
        https.server_close()


if __name__ == '__main__':
    try:
        main()
    except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
        print('Не удалось запустить сервер: ' + str(error), file=sys.stderr)
        print('На Windows запусти Start-Windows.cmd; на Mac нужны Python 3 и openssl. Если порт занят — закрой предыдущий сервер.', file=sys.stderr)
        sys.exit(1)
