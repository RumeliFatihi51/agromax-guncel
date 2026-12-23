"""Windows DXGI dedicated video-memory budget and usage for this process."""
import ctypes as C
from ctypes import wintypes as W
import uuid


class Desc(C.Structure):
    _fields_ = [("name", C.c_wchar * 128), ("vendor", W.UINT), ("device", W.UINT),
                ("subsystem", W.UINT), ("revision", W.UINT), ("dedicated", C.c_size_t),
                ("system", C.c_size_t), ("shared", C.c_size_t), ("luid", C.c_int64), ("flags", W.UINT)]


class Budget(C.Structure):
    _fields_ = [(name,C.c_uint64) for name in ("budget","current","available","reservation")]


def com(instance, offset, args, output=W.LONG):
    method = C.cast(instance, C.POINTER(C.POINTER(C.c_void_p))).contents[offset]
    return C.WINFUNCTYPE(output, C.c_void_p, *args)(method)


def release(pointer):
    if pointer:
        com(pointer, 2, (), W.ULONG)(pointer)


def iid(value):
    return (C.c_ubyte * 16).from_buffer_copy(uuid.UUID(value).bytes_le)


class Meter:
    def __init__(self):
        self.pointer = C.c_void_p()
        factory = C.c_void_p()
        dxgi = C.WinDLL("dxgi.dll")
        dxgi.CreateDXGIFactory1.argtypes = [C.c_void_p,C.POINTER(C.c_void_p)]
        if dxgi.CreateDXGIFactory1(iid("770aae78-f26f-4dba-a829-253c83d1b387"),C.byref(factory)):
            raise RuntimeError("DXGI factory could not be opened")
        options = []
        for index in range(16):
            adapter = C.c_void_p()
            if com(factory,12,(W.UINT,C.POINTER(C.c_void_p)))(factory,index,C.byref(adapter)):
                break
            desc = Desc()
            if com(adapter,10,(C.POINTER(Desc),))(adapter,C.byref(desc)) == 0 and not desc.flags & 2:
                options.append((desc.dedicated,index,desc.name,adapter))
            else:
                release(adapter)
        release(factory)
        if not options:
            raise RuntimeError("No hardware DXGI adapter")
        self.dedicated,self.index,self.name,selected=max(options,key=lambda adapter: adapter[0])
        result=com(selected,0,(C.c_void_p,C.POINTER(C.c_void_p)))(
            selected,iid("645967a4-1392-4310-a798-8053ce3e93fd"),C.byref(self.pointer))
        for _,_,_,adapter in options:
            release(adapter)
        if result:
            raise RuntimeError("IDXGIAdapter3 is unavailable")

    def sample(self):
        budget=Budget()
        if com(self.pointer,14,(W.UINT,C.c_int,C.POINTER(Budget)))(self.pointer,0,0,C.byref(budget)):
            raise RuntimeError("DXGI QueryVideoMemoryInfo failed")
        return budget.current,budget.budget

    def close(self):
        release(self.pointer)
        self.pointer=C.c_void_p()
