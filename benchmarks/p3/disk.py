"""Inventory registered worktrees without traversing reparse points or reading evidence contents."""
import collections
import ctypes
import json
import os
import pathlib
import subprocess
import sys

def git(root, *args):
    return subprocess.check_output(["git", "-c", "safe.directory=" + root.as_posix(), "-C", str(root), *args], encoding="utf-8").strip()

def allocated(p, st):
    if os.name != "nt":
        return st.st_blocks * 512
    high = ctypes.c_uint32()
    low = ctypes.windll.kernel32.GetCompressedFileSizeW(str(p), ctypes.byref(high))
    if low == -1 and ctypes.windll.kernel32.GetLastError():
        raise OSError("allocation unavailable")
    return (high.value << 32) + (low & 0xffffffff)

def inventory(base):
    trees = [pathlib.Path(l[9:]).resolve() for l in git(base,"worktree","list","--porcelain").splitlines() if l.startswith("worktree ")]
    shared = set()
    rows, links, errors, repos = {}, [], collections.Counter(), []
    def walk(p, group):
        row = rows.setdefault(str(group), dict(logical=0, exclusiveAllocated=0, hardlinkBytesExcluded=0, files=0, databases=0, archives=0))
        try:
            st=p.lstat()
            if p.is_symlink() or getattr(st,"st_file_attributes",0) & 1024:
                links.append({"path":str(p),"target":str(p.resolve())}); return
            if p.is_dir():
                for child in p.iterdir():
                    walk(child,group)
            elif p.is_file():
                row["logical"]+=st.st_size;row["files"]+=1
                row["databases"]+=int(p.suffix.lower() in (".sqlite",".sqlite3",".db"))
                row["archives"]+=int(p.suffix.lower() in (".zip",".tgz",".gz",".bundle"))
                if st.st_nlink>1:
                    if (st.st_dev,st.st_ino) not in shared:
                        row["hardlinkBytesExcluded"]+=allocated(p,st)
                        shared.add((st.st_dev,st.st_ino))
                else: row["exclusiveAllocated"]+=allocated(p,st)
        except (OSError,RecursionError): errors[str(group)]+=1
    for root in trees:
        repos.append(dict(path=str(root),branch=git(root,"branch","--show-current"),head=git(root,"rev-parse","HEAD"),
            unpublished=git(root,"rev-list","--count","HEAD","--not","--remotes=origin"),
            status=git(root,"status","--short","--untracked-files=normal").splitlines(),
            ignored=git(root,"ls-files","--others","--ignored","--exclude-standard","--directory").splitlines()))
        for child in root.iterdir():
            if child.name==".tmp-dist" and not child.is_symlink() and not getattr(child.lstat(),"st_file_attributes",0)&1024:
                for sub in child.iterdir():walk(sub,sub)
            else:walk(child,child)
    for extra in sys.argv[2:]:
        p=pathlib.Path(extra).resolve()
        if p.is_dir() and not any(p==t or t in p.parents for t in trees):walk(p,p)
    return dict(repositories=repos,stashes=git(base,"stash","list","--format=%gd %H").splitlines(),groups=rows,links=links,errors=errors,
        note="Logical paths exclude junction targets. Exclusive file allocation excludes multiply-linked files. Directory, resident NTFS data and open handles make actual reclaim uncertain.")
if __name__=="__main__":
    print(json.dumps(inventory(pathlib.Path(sys.argv[1]).resolve()),ensure_ascii=True))
