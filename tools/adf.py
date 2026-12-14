import struct, zlib, sys, json

PRIM = {
    0x0ca2821d: ('uint8', 'B'), 0x580d0a62: ('int8', 'b'),
    0x86d152bd: ('uint16', 'H'), 0xd13fcf93: ('int16', 'h'),
    0x075e4e4f: ('uint32', 'I'), 0x192fe633: ('int32', 'i'),
    0xa139e01f: ('uint64', 'Q'), 0xaf41354f: ('int64', 'q'),
    0x7515a207: ('float', 'f'), 0xc609f663: ('double', 'd'),
}

def load(path):
    d = open(path, 'rb').read()
    if d[:4] == b'SAVE':
        d = zlib.decompress(d[32:])
    i = d.find(b' FDA')
    return d[i:]

class ADF:
    def __init__(self, b):
        self.b = b
        (magic, ver, self.ninst, self.oinst, self.ntype, self.otype,
         self.nhash, self.ohash, self.nname, self.oname, self.total) = struct.unpack_from('<11I', b, 0)
        assert ver == 4, ver
        # names
        lens = b[self.oname:self.oname + self.nname]
        p = self.oname + self.nname
        self.names = []
        for L in lens:
            self.names.append(b[p:p + L].decode('latin1'))
            p += L + 1
        self.types = {}
        p = self.otype
        for _ in range(self.ntype):
            meta, size, align, th, name, flags, eth, elen = struct.unpack_from('<4IQ3I', b, p)
            p += 36
            t = dict(meta=meta, size=size, align=align, hash=th, name=self.names[name], eth=eth, elen=elen)
            cnt, = struct.unpack_from('<I', b, p); p += 4
            if meta == 1:
                mem = []
                for _ in range(cnt):
                    mn, mth, mal, moff, dflags, dval = struct.unpack_from('<Q4IQ', b, p)
                    p += 32
                    mem.append(dict(name=self.names[mn], th=mth, off=moff & 0xffffff, bit=moff >> 24))
                t['members'] = mem
            elif meta == 8:
                ent = []
                for _ in range(cnt):
                    en, ev = struct.unpack_from('<QI', b, p); p += 12
                    ent.append((self.names[en], ev))
                t['enum'] = ent
            else:
                p += cnt * 0  # unknown extra
            self.types[th] = t
        self.inst = []
        p = self.oinst
        for _ in range(self.ninst):
            nh, th, off, size, name = struct.unpack_from('<4IQ', b, p); p += 24
            self.inst.append(dict(th=th, off=off, size=size, name=self.names[name]))

    def tname(self, th):
        if th in PRIM: return PRIM[th][0]
        t = self.types.get(th)
        return t['name'] if t else hex(th)

    def read(self, th, base, off):
        b = self.b
        if th in PRIM:
            return struct.unpack_from('<' + PRIM[th][1], b, base + off)[0]
        t = self.types[th]
        m = t['meta']
        if m == 1:
            o = {}
            for mm in t['members']:
                if mm['th'] in self.types and self.types[mm['th']]['meta'] == 7:
                    o[mm['name']] = None
                    continue
                o[mm['name']] = self.read(mm['th'], base, off + mm['off'])
            return o
        if m == 3:  # array: offset u32, flags u32, count u64
            aoff, _f, cnt = struct.unpack_from('<IIQ', b, base + off)
            eth = t['eth']
            esz = PRIM[eth] and struct.calcsize(PRIM[eth][1]) if eth in PRIM else self.types[eth]['size']
            if eth in PRIM and cnt > 64:
                return {'_prim': PRIM[eth][0], 'count': cnt, 'off': base + aoff}
            return [self.read(eth, base, aoff + i * esz) for i in range(cnt)]
        if m == 4:  # inline array
            eth = t['eth']; esz = struct.calcsize(PRIM[eth][1]) if eth in PRIM else self.types[eth]['size']
            return [self.read(eth, base, off + i * esz) for i in range(t['elen'])]
        if m == 5:
            so, = struct.unpack_from('<I', b, base + off)
            e = b.index(b'\0', base + so)
            return b[base + so:e].decode('latin1')
        if m == 9:
            return struct.unpack_from('<I', b, base + off)[0]
        if m == 8:
            v = struct.unpack_from('<I', b, base + off)[0]
            return v
        return f'<meta{m}>'

if __name__ == '__main__':
    a = ADF(load(sys.argv[1]))
    for th, t in a.types.items():
        print(hex(th), t['meta'], t['name'], t['size'], a.tname(t['eth']) if t['eth'] else '', t['elen'])
        for mm in t.get('members', []):
            print('    ', mm['off'], mm['bit'], mm['name'], a.tname(mm['th']))
        if 'enum' in t: print('    enum', t['enum'])
    print(a.inst)
