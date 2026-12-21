"""Make byte-reproducible, uncompressed archives from an approved clean build."""
import hashlib
from pathlib import Path
import re
import sys
import zipfile

PROFILES = ('merchant', 'essential', 'buyer', 'nearby')
ALLOWED = re.compile(r'(?:build/[A-Za-z0-9_/-]+\.(?:js|json)|package(?:-lock)?\.json|start\.mjs|LICENSE|locales/(?:fr|en)/common\.json)')


def package(source, output):
    if output.exists():
        raise ValueError('Use a new output directory')
    files = {}
    manifest = (source / 'SHA256SUMS').read_text(encoding='ascii').splitlines()
    for profile in PROFILES:
        directory = source / profile
        if directory.is_symlink() or not directory.is_dir():
            raise ValueError(profile)
        files[profile] = {}
        for file in sorted(directory.rglob('*')):
            if file.is_symlink() or not file.resolve().is_relative_to(directory.resolve()):
                raise ValueError('Unexpected link')
            if file.is_dir():
                continue
            name = file.relative_to(directory).as_posix()
            if not ALLOWED.fullmatch(name):
                raise ValueError('Unexpected file ' + name)
            files[profile][name] = file.read_bytes()
        if not {'LICENSE', 'package.json', 'package-lock.json'} <= set(files[profile]):
            raise ValueError('Incomplete ' + profile)

    actual = [hashlib.sha256(data).hexdigest() + '  ' + profile + '/' + name
              for profile, entries in files.items() for name, data in entries.items()]
    if sorted(actual) != sorted(manifest):
        raise ValueError('Build contents differ from SHA256SUMS')
    output.mkdir()
    sums = []
    for profile, entries in files.items():
        dest = output / (profile + '.zip')
        with zipfile.ZipFile(dest, 'x', compression=zipfile.ZIP_STORED) as archive:
            for name in sorted(entries):
                info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                archive.writestr(info, entries[name])
        with zipfile.ZipFile(dest, 'r') as archive:
            if archive.testzip() is not None or any(archive.read(k) != v for k, v in entries.items()):
                raise ValueError('Invalid archive ' + dest.name)
        sums.append(hashlib.sha256(dest.read_bytes()).hexdigest() + '  ' + dest.name)
    (output / 'SHA256SUMS').write_bytes(('\n'.join(sums) + '\n').encode('ascii'))
    print('\n'.join(sums))


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('Usage: python scripts/release/pack.py BUILD NEW_ARCHIVE_DIR')
    package(Path(sys.argv[1]), Path(sys.argv[2]))
