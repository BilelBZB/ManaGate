"""Check the operating system's read-only volume flag for a pre-provisioned dependency tree."""
import ctypes
import os
import pathlib
import sys
p=pathlib.Path(sys.argv[1]).resolve(strict=True)
if os.name=="nt":
    k=ctypes.windll.kernel32
    root=ctypes.create_unicode_buffer(32768)
    flags=ctypes.c_ulong()
    if not k.GetVolumePathNameW(str(p),root,len(root)) or not k.GetVolumeInformationW(root.value,None,0,None,None,ctypes.byref(flags),None,0):
        sys.exit(2)
    readonly=bool(flags.value & 0x80000)
else:
    readonly=bool(os.statvfs(p).f_flag & os.ST_RDONLY)
sys.exit(0 if readonly else 1)
