#!/usr/bin/env python3
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Root-only local handoff under the real broker flock and maintenance lock.
# No credentials, network, provider request or changes to the original.
import hashlib
import json
import os
import pwd
import re
import sqlite3
import stat
import subprocess
import sys
from pathlib import Path

ROOT = Path('/var/lib/smm-video-broker')
LOCK = Path('/var/lib/smm-video-capacity/locks/broker.lock')
MAINTENANCE = Path('/run/lock/smm-video-decoder-provision')

def require(ok):
    if not ok:
        raise RuntimeError('handoff denied')

def identity(s):
    return (s.st_dev, s.st_ino, s.st_uid, s.st_gid, s.st_mode,
            s.st_nlink, s.st_size, s.st_mtime_ns, s.st_ctime_ns)

def directory(path, uid, mode):
    s = path.lstat()
    require(stat.S_ISDIR(s.st_mode) and s.st_uid == uid and
            stat.S_IMODE(s.st_mode) == mode and path.resolve() == path)

def absent(path):
    require(not path.exists() and not path.is_symlink())

def stable_file(path, uid, mode, size, maximum):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        s = os.fstat(fd)
        require(stat.S_ISREG(s.st_mode) and s.st_uid == uid and
                stat.S_IMODE(s.st_mode) == mode and s.st_nlink == 1 and
                0 < s.st_size <= maximum and (size is None or s.st_size == size)
                and identity(path.lstat()) == identity(s))
        return fd, s
    except BaseException:
        os.close(fd)
        raise

def copy_exact(src, dst, uid, mode, size, maximum, expected=None):
    fd, before = stable_file(src, uid, mode, size, maximum)
    try:
        out = os.open(dst, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            digest = hashlib.sha256()
            count = 0
            while count < before.st_size:
                b = os.read(fd, min(65536, before.st_size - count))
                require(bool(b))
                digest.update(b)
                view = memoryview(b)
                while view:
                    n = os.write(out, view)
                    require(n > 0)
                    view = view[n:]
                count += len(b)
            require(os.read(fd, 1) == b'' and count == before.st_size)
            require(identity(os.fstat(fd)) == identity(before) == identity(src.lstat()))
            hexdigest = digest.hexdigest()
            require(expected is None or hexdigest == expected)
            os.fsync(out)
            return hexdigest
        finally:
            os.close(out)
    finally:
        os.close(fd)

def sync_dir(p):
    fd = os.open(p, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)

def closed():
    for name in ('smm-video-intake.socket', 'smm-video-decoder.socket'):
        a = subprocess.run(['/usr/bin/systemctl','is-active',name],capture_output=True,text=True)
        e = subprocess.run(['/usr/bin/systemctl','is-enabled',name],capture_output=True,text=True)
        require(a.stdout.strip() == 'inactive' and e.stdout.strip() == 'disabled')
    r = subprocess.run(['/usr/bin/systemctl','list-units','--plain','--no-legend',
        '--state=active,activating,deactivating','smm-video-intake@*.service',
        'smm-video-decoder@*.service','smm-video-receive-expire-*.timer','smm-video-receive-expire-*.service'],
        capture_output=True,text=True,check=True)
    require(not r.stdout.strip())
    for p in (ROOT/'video-intake-pending',Path('/run/smm-video-intake.sock'),Path('/run/smm-video-decoder.sock'),
              Path('/etc/smm-video-intake/video-intake-approval.json'),
              Path('/home/ubuntu/.smm-public-connection/routine-video.json')):
        absent(p)

def main():
    require(os.getuid() == 0 and os.uname().nodename.split('.')[0] == 'kairoseth-devops-01' and len(sys.argv) == 4)
    lab, digest, raw_bytes = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
    require(bool(re.fullmatch(r'/run/smm-vupload\.[A-Za-z0-9]{8}',str(lab))) and
            bool(re.fullmatch(r'[a-f0-9]{64}',digest)) and bool(re.fullmatch(r'[1-9][0-9]{1,8}',raw_bytes)))
    size = int(raw_bytes)
    require(16 <= size <= 160*1024*1024)
    broker = pwd.getpwnam('smm-video-broker')
    owner = pwd.getpwnam('ubuntu')
    require(broker.pw_uid not in (0,65534,owner.pw_uid) and owner.pw_uid not in (0,65534))
    directory(lab,0,0o711)
    directory(MAINTENANCE,0,0o700)
    directory(ROOT,broker.pw_uid,0o700)
    directory(ROOT/'input',broker.pw_uid,0o700)
    require((ROOT/'input').is_mount() and sorted(p.name for p in (ROOT/'input').iterdir()) == ['source.mp4'])
    # Caller must hold the actual shared flock, not an unrelated mutex.
    r=subprocess.run(['/usr/bin/flock','-n','-E','75',str(LOCK),'/usr/bin/true'],capture_output=True)
    require(r.returncode == 75)
    closed()
    space=os.statvfs(lab)
    require(space.f_bavail*space.f_frsize >= size+16*1024*1024)
    journal=ROOT/'video-jobs.sqlite'
    for suffix in ('-journal','-wal','-shm'):
        absent(Path(str(journal)+suffix))
    fd, js=stable_file(journal,broker.pw_uid,0o600,None,1024*1024)
    os.close(fd)
    with sqlite3.connect('file:'+str(journal)+'?mode=ro',uri=True) as db:
        db.execute('PRAGMA query_only=ON')
        require(db.execute('PRAGMA quick_check').fetchall()==[('ok',)])
        rows=db.execute('SELECT job_id,state,request_json,receipt_json FROM video_job').fetchall()
        require(len(rows)==1 and rows[0][1]=='validated')
        job, _, q, receipt=rows[0]
        q, receipt=json.loads(q),json.loads(receipt)
        for x in (q,receipt):
            require(x['jobId']==job and x['sha256']==digest and x['byteLength']==size)
        require(receipt['decoderVerified'] is True and receipt['publicationEnabled'] is False)
    require(identity(journal.lstat())==identity(js))
    target=lab/'source'
    absent(target)
    target.mkdir(mode=0o700)
    (target/'input').mkdir(mode=0o700)
    media=target/'input/source.mp4'
    snapshot=target/'video-jobs.sqlite'
    copy_exact(ROOT/'input/source.mp4',media,broker.pw_uid,0o444,size,160*1024*1024,digest)
    copy_exact(journal,snapshot,broker.pw_uid,0o600,js.st_size,1024*1024)
    require(identity(journal.lstat())==identity(js))
    closed()
    # Only the bounded temporary snapshot is handed to ubuntu. The original,
    # broker journal, authority and all credential files retain their modes.
    for p,mode in ((media,0o444),(snapshot,0o600),(target/'input',0o700),(target,0o700)):
        os.chown(p,owner.pw_uid,owner.pw_gid,follow_symlinks=False)
        os.chmod(p,mode,follow_symlinks=False)
    sync_dir(target/'input');sync_dir(target);sync_dir(lab)
    print('VIDEO_OWNER_HANDOFF_EXACT_DIGEST_VERIFIED')
    print('VIDEO_OWNER_HANDOFF_LOCAL_ONLY')

if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('VIDEO_OWNER_HANDOFF_REJECTED',file=sys.stderr)
        sys.exit(1)
