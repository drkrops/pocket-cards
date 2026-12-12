"""Assemble prebuilt runtimes, not compile them. Output contains no local CA."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import shutil
import tarfile
import urllib.request
import zipfile

BASE=Path(__file__).resolve().parent
PYTHON='3.13.18'
RELEASE='20261211'
MAC_HASHES={'arm64':'20f92cc152f5aa46ea47acace237833feb7c1b2a538e7845cca186aa69f99041',
            'x86_64':'55b6910ea46be6277d7076bae8a837f941907af146cba5327076a6d3e22d63ae'}


def assemble(cache):
    cache.mkdir(parents=True,exist_ok=True)
    sources=[]
    for arch,target in [('arm64','aarch64'),('x86_64','x86_64')]:
        name=f'cpython-{PYTHON}+{RELEASE}-{target}-apple-darwin-install_only_stripped.tar.gz'
        sources.append((name,f'https://github.com/astral-sh/python-build-standalone/releases/download/{RELEASE}/{name}',MAC_HASHES[arch]))
    win=f'cpython-{PYTHON}+{RELEASE}-x86_64-pc-windows-msvc-install_only_stripped.tar.gz'
    sources.append((win,f'https://github.com/astral-sh/python-build-standalone/releases/download/{RELEASE}/{win}','4a00e4412e88a7fd2ca85331432f975f1da007e125b304a36c5b21a7a443bdfc'))
    for target in ['darwin-arm64','darwin-amd64','windows-amd64.exe']:
        name='mkcert-v1.4.4-'+target
        sources.append((name,'https://github.com/FiloSottile/mkcert/releases/download/v1.4.4/'+name,None))
    sources.append(('mkcert-LICENSE','https://raw.githubusercontent.com/FiloSottile/mkcert/v1.4.4/LICENSE',None))
    def download(source):
        name,url,expected=source;path=cache/name
        if not path.exists():
            req=urllib.request.Request(url,headers={'User-Agent':'PocketCards-portable-packager'})
            with urllib.request.urlopen(req,timeout=120) as response:
                temporary=path.with_suffix(path.suffix+'.part')
                with temporary.open('wb') as out: shutil.copyfileobj(response,out)
            temporary.replace(path)
        digest=hashlib.file_digest(path.open('rb'),'sha256').hexdigest()
        if expected and digest!=expected: raise RuntimeError('Checksum mismatch: '+name)
        print('Downloaded:',name,flush=True)
        return {'file':name,'url':url,'sha256':digest,'upstream_sha256_verified':bool(expected)}
    with ThreadPoolExecutor(max_workers=4) as pool: records=list(pool.map(download,sources))
    for target in ['macOS','Windows']:
        folder=cache/('PocketCards-'+target)
        if folder.exists(): shutil.rmtree(folder)
        folder.mkdir()
        for name in ['serve.py','onboarding.py','portable_tls.py','README.md','THIRD_PARTY.md']:
            shutil.copy2(BASE/name,folder/name)
        shutil.copytree(BASE/'app',folder/'app',ignore=shutil.ignore_patterns('__pycache__','*.pyc','.DS_Store'))
        for directory in ['.github','docs']:
            if (BASE/directory).is_dir(): shutil.copytree(BASE/directory,folder/directory)
        runtime=folder/'runtime';runtime.mkdir()
        if target=='macOS':
            for arch,cpu in [('arm64','aarch64'),('x86_64','x86_64')]:
                destination=runtime/('mac-'+arch);destination.mkdir()
                archive=cache/f'cpython-{PYTHON}+{RELEASE}-{cpu}-apple-darwin-install_only_stripped.tar.gz'
                with tarfile.open(archive) as tar: tar.extractall(destination,filter='data')
                shutil.copy2(cache/('mkcert-v1.4.4-darwin-'+('arm64' if arch=='arm64' else 'amd64')),destination/'mkcert')
                (destination/'mkcert').chmod(0o755)
            (folder/'Start.command').write_text('''#!/bin/zsh
cd -- "${0:A:h}"
arch=$(/usr/bin/uname -m)
if [[ "$arch" == "arm64" ]]; then runtime="runtime/mac-arm64"; else runtime="runtime/mac-x86_64"; fi
"$runtime/python/bin/python3.13" -E -s serve.py "$@"
result=$?
if (( result != 0 )); then
  echo "Could not start Pocket Cards. Extract the full archive, then try again."
  read "?Press Enter to close."
fi
exit $result
''')
            (folder/'Start.command').chmod(0o755)
        else:
            destination=runtime/'windows-x64';destination.mkdir()
            with tarfile.open(cache/win) as tar: tar.extractall(destination,filter='data')
            if not (destination/'python/python.exe').is_file(): raise RuntimeError('Unexpected Windows runtime layout')
            shutil.copy2(cache/'mkcert-v1.4.4-windows-amd64.exe',destination/'mkcert.exe')
            (folder/'Start-Windows.cmd').write_bytes(b'@echo off\r\nsetlocal\r\ncd /d "%~dp0"\r\n"runtime\\windows-x64\\python\\python.exe" -E -s -X utf8 serve.py %*\r\nif errorlevel 1 (\r\n echo Could not start Pocket Cards. Extract the full archive and try again.\r\n pause\r\n exit /b 1\r\n)\r\n')
        shutil.copy2(cache/'mkcert-LICENSE',runtime/'mkcert-LICENSE.txt')
        (folder/'RUNTIME-SOURCES.json').write_text(json.dumps(records,indent=2))
        (folder/'START-HERE.txt').write_text('Pocket Cards — '+target+'\n\n'+
            '1. Extract the WHOLE archive to your own folder. Do not run inside ZIP.\n'+
            ('2. Double-click Start.command. Apple Silicon and Intel are included.\n' if target=='macOS' else '2. Double-click Start-Windows.cmd (Windows 10/11 x64).\n')+
            '3. Open the printed address on your phone, connected to the same Wi-Fi.\n'+
            '4. Follow the iPhone or Android certificate/install instructions.\n\n'+
            'Python, pip and OpenSSL do NOT need to be installed. No internet is required to start.\n'+
            'Keep the runtime folder next to the launcher. Keep .local private; never share it.\n'+
            'First launch can show an OS warning for an unsigned downloaded program or a private-network firewall prompt.\n'+
            'See README.md for details. Stop the server with Ctrl+C.\n',encoding='utf-8')
        out=BASE.parent/f'PocketCards-{target}-Portable.zip'
        with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
            for file in sorted(folder.rglob('*')):
                if file.is_file(): z.write(file,folder.name+'/'+file.relative_to(folder).as_posix())
        print('Packaged:',out,out.stat().st_size,flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--cache',type=Path,required=True)
    assemble(parser.parse_args().cache.resolve())
