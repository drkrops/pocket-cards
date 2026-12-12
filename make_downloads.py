"""Package source launchers; never copy local keys, environment or user data."""
from pathlib import Path
import zipfile

BASE = Path(__file__).resolve().parent
COMMON = ['README.md','THIRD_PARTY.md','serve.py','onboarding.py','windows_tls.py']


def package(platform):
    root = 'PocketCards-' + platform
    files = [BASE / name for name in COMMON]
    files += [p for p in (BASE/'app').rglob('*') if p.is_file()]
    for directory in ['.github','docs']:
        files += [p for p in (BASE/directory).rglob('*') if p.is_file()]
    files += [p for p in (BASE/'tests').rglob('*') if p.is_file() and '__pycache__' not in p.parts and p.suffix != '.pyc']
    files += [BASE/'Start.command'] if platform == 'macOS' else [BASE/'Start-Windows.cmd',BASE/'requirements-windows.txt']
    path = BASE.parent / (root + '.zip')
    with zipfile.ZipFile(path,'w',compression=zipfile.ZIP_DEFLATED) as archive:
        for file in sorted(files):
            if file.suffix in {'.key','.pem','.cer','.crt','.mobileconfig'} or '.local' in file.parts:
                raise RuntimeError('Refusing to package local certificate material')
            archive.write(file,root+'/'+file.relative_to(BASE).as_posix())
    return path


if __name__ == '__main__':
    for platform in ('macOS','Windows'):
        print(package(platform))
