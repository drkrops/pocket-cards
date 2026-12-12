"""Use bundled mkcert for certificate creation; never install a system CA."""
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys


def binary(base):
    if sys.platform == 'win32':
        return base/'runtime/windows-x64/mkcert.exe'
    arch = 'arm64' if platform.machine().lower() in ('arm64','aarch64') else 'x86_64'
    return base/('runtime/mac-'+arch)/'mkcert'


def ensure_certificates(base, runtime, hostname, addresses):
    executable = binary(base)
    if not executable.is_file():
        raise RuntimeError('Bundled certificate tool is missing. Extract the entire archive again.')
    ca, key = runtime/'ca.pem', runtime/'ca.key'
    root, root_key = runtime/'rootCA.pem', runtime/'rootCA-key.pem'
    if ca.exists() != key.exists() or root.exists() != root_key.exists():
        raise RuntimeError('Incomplete certificate files in .local. Restore the missing files.')
    if ca.exists() and not root.exists():
        shutil.copyfile(ca,root); shutil.copyfile(key,root_key)
    environment = {**os.environ,'CAROOT':str(runtime.resolve())}
    # No -install flag: the host trust store is never changed.
    result = subprocess.run([str(executable),'-cert-file',str(runtime/'server.pem'),'-key-file',str(runtime/'server.key'),
        hostname,'localhost','127.0.0.1',*addresses],env=environment,capture_output=True,text=True,errors='replace')
    if result.returncode:
        raise RuntimeError('Certificate generation failed: '+result.stderr.strip())
    if not ca.exists():
        shutil.copyfile(root,ca); shutil.copyfile(root_key,key)
    if ca.read_bytes() != root.read_bytes():
        raise RuntimeError('CA mismatch in .local; refusing to change the trusted certificate.')
