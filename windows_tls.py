"""Certificate generation on Windows without an OpenSSL executable."""
import datetime
import ipaddress
import json


def ensure_certificates(runtime, hostname, addresses):
    try:
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.x509.oid import NameOID
    except ImportError as error:
        raise RuntimeError('Run Start-Windows.cmd to install the certificate dependency first.') from error
    now = datetime.datetime.now(datetime.timezone.utc)
    ca_key, ca_pem = runtime / 'ca.key', runtime / 'ca.pem'
    def save_key(path, key):
        path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    if ca_key.exists() != ca_pem.exists():
        raise RuntimeError('Incomplete CA files in .local. Restore the missing file before continuing.')
    if not ca_key.exists():
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'Pocket Cards Personal Local CA')])
        ca = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
              .serial_number(x509.random_serial_number()).not_valid_before(now-datetime.timedelta(days=1))
              .not_valid_after(now+datetime.timedelta(days=3650))
              .add_extension(x509.BasicConstraints(ca=True,path_length=0),critical=True)
              .add_extension(x509.KeyUsage(False,False,False,False,False,True,True,False,False),critical=True)
              .sign(key,hashes.SHA256()))
        save_key(ca_key,key); ca_pem.write_bytes(ca.public_bytes(serialization.Encoding.PEM))
    key = serialization.load_pem_private_key(ca_key.read_bytes(),password=None)
    ca = x509.load_pem_x509_certificate(ca_pem.read_bytes())
    sans = ['DNS:'+hostname,'DNS:localhost','IP:127.0.0.1']+['IP:'+ip for ip in addresses]
    marker, cert_path, key_path = runtime/'sans.json', runtime/'server.pem', runtime/'server.key'
    renew = not all(p.exists() for p in (marker,cert_path,key_path))
    if not renew:
        cert = x509.load_pem_x509_certificate(cert_path.read_bytes())
        renew = json.loads(marker.read_text()) != sans or cert.not_valid_after_utc < now+datetime.timedelta(days=7)
    if renew:
        server_key = rsa.generate_private_key(public_exponent=65537,key_size=2048)
        names = [x509.DNSName(hostname),x509.DNSName('localhost'),x509.IPAddress(ipaddress.ip_address('127.0.0.1'))]
        names += [x509.IPAddress(ipaddress.ip_address(ip)) for ip in addresses]
        cert = (x509.CertificateBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,hostname)]))
                .issuer_name(ca.subject).public_key(server_key.public_key()).serial_number(x509.random_serial_number())
                .not_valid_before(now-datetime.timedelta(minutes=5)).not_valid_after(now+datetime.timedelta(days=365))
                .add_extension(x509.SubjectAlternativeName(names),critical=False)
                .add_extension(x509.BasicConstraints(ca=False,path_length=None),critical=True)
                .add_extension(x509.KeyUsage(True,False,True,False,False,False,False,False,False),critical=True)
                .add_extension(x509.ExtendedKeyUsage([x509.oid.ExtendedKeyUsageOID.SERVER_AUTH]),critical=False)
                .sign(key,hashes.SHA256()))
        save_key(key_path,server_key); cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
        marker.write_text(json.dumps(sans))
