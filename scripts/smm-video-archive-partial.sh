#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Preserve a single verified incomplete receive outside the active slot.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 4 ]]
full="$1"; total="$2"; prefix="$3"; partial="$4"
[[ "$full" =~ ^[a-f0-9]{64}$ && "$prefix" =~ ^[a-f0-9]{64}$ && "$total" =~ ^[1-9][0-9]{1,8}$ && "$partial" =~ ^[1-9][0-9]{1,8}$ ]]
(( partial < total && total <= 160*1024*1024 ))
sudo -v
sudo /usr/bin/python3 - "$full" "$total" "$prefix" "$partial" <<'PY'
import os,sys,stat,hashlib,sqlite3,subprocess,fcntl,json,re
from pathlib import Path
assert os.geteuid()==0
full,total,prefix,partial=sys.argv[1],int(sys.argv[2]),sys.argv[3],int(sys.argv[4])
root=Path('/var/lib/smm-video-broker')
capacity=Path('/var/lib/smm-video-capacity')
guard=Path('/run/lock/smm-video-decoder-provision')
account=__import__('pwd').getpwnam('smm-video-broker')
uid=account.pw_uid
def command(*args):return subprocess.check_output(args,text=True).strip()
def quiescent():
    for unit in ('smm-video-intake.socket','smm-video-decoder.socket'):
        r=subprocess.run(['systemctl','is-active',unit],capture_output=True,text=True)
        assert r.stdout.strip()=='inactive'
        r=subprocess.run(['systemctl','is-enabled',unit],capture_output=True,text=True)
        assert r.stdout.strip()=='disabled'
    assert not command('systemctl','list-units','--plain','--no-legend','--state=active,activating,deactivating','smm-video-intake@*.service','smm-video-decoder@*.service','smm-video-receive-expire-*.timer','smm-video-receive-expire-*.service')
    for p in (Path('/run/smm-video-intake.sock'),Path('/run/smm-video-decoder.sock'),Path('/etc/smm-video-intake/video-intake-approval.json'),Path('/home/ubuntu/.smm-public-connection/routine-video.json')):
        assert not os.path.lexists(p)
def verify_dir(p,owner,mode):
    s=p.lstat()
    assert p.resolve()==p and stat.S_ISDIR(s.st_mode) and s.st_uid==owner and stat.S_IMODE(s.st_mode)==mode
def fsync_dir(p):
    fd=os.open(p,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)
def ident(s):return (s.st_dev,s.st_ino,s.st_uid,s.st_mode,s.st_nlink,s.st_size,s.st_ctime_ns,s.st_mtime_ns)
def regular(p,owner,mode,size=None):
    s=p.lstat()
    assert stat.S_ISREG(s.st_mode) and s.st_uid==owner and stat.S_IMODE(s.st_mode)==mode and s.st_nlink==1
    assert size is None or s.st_size==size
    return s
def digest(p):
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
quiescent()
guard.mkdir(mode=0o700)
mutated=False
try:
    verify_dir(root,uid,0o700)
    verify_dir(root/'input',uid,0o700)
    verify_dir(capacity,0,0o711)
    verify_dir(capacity/'locks',0,0o711)
    assert os.path.ismount(root/'input')
    assert (capacity/'revision').read_text().strip()=='7dad29ddd7864c6c4767f3f6da2e4a3c3740ebf2'
    lock=capacity/'locks/broker.lock'
    regular(lock,uid,0o600)
    fd=os.open(lock,os.O_RDWR|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        quiescent()
        source=root/'input/.incoming.mp4';marker=root/'video-intake-pending'
        assert list((root/'input').iterdir())==[source]
        initial=regular(source,uid,0o600,partial);m=regular(marker,uid,0o600,0)
        assert digest(source)==prefix
        jobs=root/'video-jobs.sqlite';admissions=root/'video-intake-admissions.sqlite'
        regular(jobs,uid,0o600);regular(admissions,uid,0o600)
        before=[digest(jobs),digest(admissions)]
        with sqlite3.connect(f'file:{jobs}?mode=ro',uri=True) as db:
            assert db.execute('PRAGMA quick_check').fetchall()==[('ok',)]
            assert db.execute('SELECT count(*) FROM video_job').fetchone()==(0,)
        with sqlite3.connect(f'file:{admissions}?mode=ro',uri=True) as db:
            assert db.execute('PRAGMA quick_check').fetchall()==[('ok',)]
            rows=db.execute('SELECT approval_id,issued_at,expires_at,consumed_at FROM intake_admission WHERE sha256=? AND byte_length=? ORDER BY consumed_at DESC LIMIT 1',(full,total)).fetchall()
            assert len(rows)==1
            approval,issued,expires,consumed=rows[0]
            assert re.fullmatch(r'[a-f0-9]{64}',approval) and issued<=consumed<expires
        print('VERIFIED_PARTIAL_BYTES='+str(partial),flush=True)
        print('Type ARCHIVE VERIFIED PARTIAL to preserve the fragment and clear only the interrupted slot.',flush=True)
        with open('/dev/tty') as tty:answer=tty.readline().strip()
        assert answer=='ARCHIVE VERIFIED PARTIAL'
        quiescent()
        assert ident(source.lstat())==ident(initial) and ident(marker.lstat())==ident(m)
        archive=capacity/'recovery'
        if not archive.exists():archive.mkdir(mode=0o700)
        verify_dir(archive,0,0o700)
        case=archive/('partial-'+approval)
        case.mkdir(mode=0o700)
        mutated=True
        target=case/'partial.mp4'
        src=os.open(source,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
        try:
            assert ident(os.fstat(src))==ident(initial)
            out=os.open(target,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
            try:
                with os.fdopen(src,'rb',closefd=False) as inp,os.fdopen(out,'wb',closefd=False) as dest:
                    for b in iter(lambda:inp.read(65536),b''):dest.write(b)
                    dest.flush();os.fsync(out)
            finally:os.close(out)
            assert ident(os.fstat(src))==ident(initial)
        finally:os.close(src)
        regular(target,0,0o600,partial)
        assert digest(target)==prefix
        receipt=case/'receipt.json'
        with receipt.open('x') as out:
            json.dump(dict(approvalId=approval,fullSha256=full,fullBytes=total,partialSha256=prefix,partialBytes=partial,issuedAt=issued,expiresAt=expires,consumedAt=consumed),out,separators=(',',':'))
            out.flush();os.fsync(out.fileno())
        fsync_dir(case);fsync_dir(archive);fsync_dir(capacity)
        quiescent()
        assert [digest(jobs),digest(admissions)]==before
        assert ident(source.lstat())==ident(initial) and ident(marker.lstat())==ident(m)
        source.unlink();fsync_dir(root/'input')
        marker.unlink();fsync_dir(root)
        assert not list((root/'input').iterdir()) and not os.path.lexists(marker)
        assert [digest(jobs),digest(admissions)]==before
        mutated=False
        print('VIDEO_PARTIAL_ARCHIVED_AND_VERIFIED')
        print('VIDEO_INTERRUPTED_SLOT_CLEARED')
        print('VIDEO_CONSUMED_ADMISSION_RETAINED')
        print('NO_PUBLICATION')
    finally:os.close(fd)
finally:
    if not mutated:guard.rmdir()
    else:print('VIDEO_ARCHIVE_MANUAL_REVIEW_REQUIRED',file=sys.stderr)
PY
