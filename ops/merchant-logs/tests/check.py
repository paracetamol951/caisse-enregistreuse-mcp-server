"""Run in the disposable test container only. No host PM2 directory is mounted."""
import ctypes
import datetime
import gzip
import os
from pathlib import Path
import resource
import signal
import subprocess as sp
import time

assert Path('/.dockerenv').exists() and Path.cwd() == Path('/test')
assert not Path('/root/.pm2/pm2.pid').exists()
rules = '/etc/logrotate.d/kash-mcp-merchant'
helper = '/usr/local/sbin/kash-mcp-logfiles'
for name, dst, mode in [('kash-mcp-merchant', rules, 0o644), ('kash-mcp-logfiles', helper, 0o755)]:
    source = Path(name).read_bytes()
    assert b'\r' not in source, name
    Path(dst).write_bytes(source)
    os.chmod(dst, mode)
limit = int(next(l.split()[1] for l in Path(rules).read_text().splitlines() if l.strip().startswith('rotate ')))
assert limit == 14
directives = {line.strip() for line in Path(rules).read_text().splitlines()}
assert {'daily', 'ifempty', 'compress', 'delaycompress', 'sharedscripts'} <= directives
assert not {'copytruncate', 'notifempty'} & directives
logs = Path('/root/.pm2/logs')
files = [logs / ('caisse-mcp-' + stream + '.log') for stream in ('out', 'error')]
state = '/tmp/rotation.state'
probe = Path('/tmp/probe.js')
probe.write_text("""let n = 0;
function write() {
  console.log('out-test-' + n);
  console.error('error-test-' + n++);
}
process.on('SIGUSR2', write);
write();
setInterval(() => {}, 60000);""")

def run(*cmd, expect=True):
    r = sp.run(cmd, capture_output=True, timeout=52, text=True)
    if expect and r.returncode:
        raise RuntimeError(' '.join(cmd) + ' failed: ' + r.stderr[-450:])
    if not expect:
        assert r.returncode, 'expected failure'
    return r.stdout.strip()

def pids():
    return {f.name:int(f.read_text()) for f in Path('/root/.pm2/pids').glob('*.pid')}

def wait_marker(n):
    for _ in range(120):
        if all(f.exists() and ('-test-'+str(n)+'\n') in f.read_text() for f in files):
            return
        time.sleep(0.1)
    raise RuntimeError('marker absent on new streams')

def rotate():
    run('logrotate','-f','-s',state,rules)

def archive(f, n):
    return Path(str(f)+'.'+str(n)+('.gz' if n>1 else ''))

for tag in ['caisse-mcp','control']:
    run('pm2','start',str(probe),'--name',tag,'--force')
wait_marker(0)
before = pids()
assert len(before) == 2, before
merchant = next(v for k,v in before.items() if k.startswith('caisse-mcp-'))
control = next(v for k,v in before.items() if k.startswith('control-'))
untouched = {f:f.stat().st_ino for f in logs.glob('control-*.log')}
assert len(untouched)==2
# Match logrotate.service's MemoryDenyWriteExecute for the rotation subprocesses.
# The two simulated apps and their PM2 daemon, started above, are independent.
resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
PR_SET_MDWE, PR_MDWE_REFUSE_EXEC_GAIN = 65, 1
libc = ctypes.CDLL(None, use_errno=True)
if libc.prctl(PR_SET_MDWE, PR_MDWE_REFUSE_EXEC_GAIN, 0, 0, 0) != 0:
    raise OSError(ctypes.get_errno(), 'Test requires Linux with PR_SET_MDWE support')
print('Enforcing memory write/execute protection for logrotate', flush=True)
run('python3','-I','-B',helper,'check')
run('logrotate','-d','-s',state,rules)
snapshot = {f:(f.stat().st_ino,f.read_bytes()) for f in files}
# A short first day must still roll at the next daily run, without a force flag.
previous = (datetime.date.today() - datetime.timedelta(days=1)).isoformat() + '-23:45:3'
Path(state).write_text('logrotate state -- version 2\n' + ''.join(f'"{f}" {previous}\n' for f in files))
run('logrotate','-s',state,rules)
for f in files:
    assert archive(f,1).stat().st_ino == snapshot[f][0] and archive(f,1).read_bytes() == snapshot[f][1]
    assert f.stat().st_ino != snapshot[f][0] and f.stat().st_mode & 0o777 == 0o600
os.kill(merchant,signal.SIGUSR2)
os.kill(control,signal.SIGUSR2)
wait_marker(1)
assert all(f.read_bytes()==snapshot[k][1] for k in files for f in [archive(k,1)])
run('logrotate','-s',state,rules)
assert all(not archive(f,2).exists() for f in files)
print('PASS: first handoff, archive bytes, file modes, same-day no-op',flush=True)
for _ in range(limit - 1):
    rotate()
for f in files:
    assert gzip.open(archive(f,limit),'rb').read()==snapshot[f][1]
    assert gzip.open(archive(f,limit-1),'rt').read().strip().endswith('-test-1')
rotate()
for f in files:
    assert not archive(f,limit+1).exists() and len(list(logs.glob(f.name+'.*')))==limit
    assert gzip.open(archive(f,limit),'rt').read().strip().endswith('-test-1')
os.kill(merchant,signal.SIGUSR2)
wait_marker(2)
assert before == pids()
assert all(f.stat().st_ino==ino and '-test-1' in f.read_text() for f,ino in untouched.items())
assert not list(logs.glob('control-*.log.*'))
print('PASS:',limit,'archives including idle days, compression, expiry, process continuity and control inodes',flush=True)
saved = files[0].rename('/tmp/detached')
files[0].touch(mode=0o600)
newest = archive(files[0],1).stat().st_ino
run('logrotate','-f','-s',state,rules,expect=False)
assert archive(files[0],1).stat().st_ino==newest and files[0].stat().st_size==0
saved.replace(files[0])
run('python3','-I','-B',helper,'check')
print('PASS: stale descriptor stops rotation before archive changes')
