"""Enumerate DXGI adapters in the same order used by ONNX DirectML."""
import ctypes as C
import uuid

def adapters():
    class GUID(C.Structure):
        _fields_=[('data',C.c_ubyte*16)]
    class DESC(C.Structure):
        _fields_=[('Description',C.c_wchar*128),('VendorId',C.c_uint),('DeviceId',C.c_uint),
            ('SubSysId',C.c_uint),('Revision',C.c_uint),('DedicatedVideoMemory',C.c_size_t),
            ('DedicatedSystemMemory',C.c_size_t),('SharedSystemMemory',C.c_size_t),('AdapterLuid',C.c_longlong)]
    def method(obj,index,result,*args):
        table=C.cast(obj,C.POINTER(C.POINTER(C.c_void_p))).contents
        return C.WINFUNCTYPE(result,C.c_void_p,*args)(table[index])
    dll=C.WinDLL('dxgi'); factory=C.c_void_p()
    guid=GUID((C.c_ubyte*16).from_buffer_copy(uuid.UUID('7b7166ec-21c7-44ae-b21a-c9ae321ae369').bytes_le))
    if dll.CreateDXGIFactory1(C.byref(guid),C.byref(factory))!=0: raise RuntimeError('DXGI factory failed')
    result=[]
    try:
        for i in range(16):
            adapter=C.c_void_p()
            if method(factory,7,C.c_long,C.c_uint,C.POINTER(C.c_void_p))(factory,i,C.byref(adapter))!=0: break
            try:
                desc=DESC()
                hr=method(adapter,8,C.c_long,C.POINTER(DESC))(adapter,C.byref(desc))
                if hr==0: result.append({'id':i,'name':desc.Description,'vendor':desc.VendorId,'vram':desc.DedicatedVideoMemory})
            finally: method(adapter,2,C.c_ulong)(adapter)
    finally: method(factory,2,C.c_ulong)(factory)
    return result

def best_adapter():
    available=[a for a in adapters() if a['vendor']!=0x1414]
    if not available: raise RuntimeError('No hardware DXGI GPU found')
    return max(available,key=lambda a:a['vram'])
