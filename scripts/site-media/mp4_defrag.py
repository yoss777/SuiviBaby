"""MP4 fragmenté (sortie de MediaRecorder) -> MP4 classique, sans réencodage.

MediaRecorder écrit des fragments (moof/mdat) sans durée dans l'en-tête :
Safari peut alors mal boucler ou chercher. On regroupe les échantillons dans
un seul mdat, précédé d'un moov complet (stts, stss, stsz, stsc, stco) :
l'équivalent de « ffmpeg -c copy -movflags +faststart », pour une piste vidéo.
"""
import struct


def _boxes(b, o, e):
    while o < e:
        size, typ = struct.unpack(">I4s", b[o:o + 8])
        hdr = 8
        if size == 1:
            size = struct.unpack(">Q", b[o + 8:o + 16])[0]
            hdr = 16
        elif size == 0:
            size = e - o
        if size < hdr or o + size > e:
            raise ValueError(f"boîte {typ!r} tronquée ou mal formée")
        yield typ, o, o + hdr, o + size
        o += size


def _find(b, o, e, typ):
    for t, s, c, end in _boxes(b, o, e):
        if t == typ:
            return s, c, end
    return None


def _need(b, o, e, typ):
    found = _find(b, o, e, typ)
    if found is None:
        raise ValueError(f"boîte {typ.decode()} absente")
    return found


def _box(typ, payload):
    return struct.pack(">I4s", 8 + len(payload), typ) + payload


def _full(typ, payload, version=0, flags=0):
    return _box(typ, struct.pack(">I", (version << 24) | flags) + payload)


def defragment(data: bytes) -> bytes:
    """Renvoie le MP4 classique (une seule piste vidéo attendue)."""
    top = list(_boxes(data, 0, len(data)))
    ftyp_s, _, ftyp_e = _need(data, 0, len(data), b"ftyp")
    ftyp = data[ftyp_s:ftyp_e]
    _, mc, me = _need(data, 0, len(data), b"moov")
    traks = [x for x in _boxes(data, mc, me) if x[0] == b"trak"]
    if len(traks) != 1:
        raise ValueError("une seule piste attendue")
    _, ts, tc, te = traks[0]
    trex = _need(data, *_need(data, mc, me, b"mvex")[1:], b"trex")
    d_dur, d_size, d_flags = struct.unpack(">III", data[trex[1] + 12:trex[1] + 24])

    durs, sizes, flags, ctss, chunks = [], [], [], [], []
    for t, s, c, e in top:
        if t != b"moof":
            continue
        trafs = [x for x in _boxes(data, c, e) if x[0] == b"traf"]
        if len(trafs) != 1:
            raise ValueError("un seul traf par fragment attendu (une seule piste)")
        _, _, fc, fe = trafs[0]
        _, hc, he = _need(data, fc, fe, b"tfhd")
        tf = struct.unpack(">I", data[hc:hc + 4])[0] & 0xFFFFFF
        p = hc + 8
        base = s
        if tf & 0x1:
            base = struct.unpack(">Q", data[p:p + 8])[0]; p += 8
        if tf & 0x2:
            p += 4
        fd, fs, ff = d_dur, d_size, d_flags
        if tf & 0x8:
            fd = struct.unpack(">I", data[p:p + 4])[0]; p += 4
        if tf & 0x10:
            fs = struct.unpack(">I", data[p:p + 4])[0]; p += 4
        if tf & 0x20:
            ff = struct.unpack(">I", data[p:p + 4])[0]; p += 4
        for rt, rs, rc, re_ in _boxes(data, fc, fe):
            if rt != b"trun":
                continue
            vf = struct.unpack(">I", data[rc:rc + 4])[0]
            v, rf = vf >> 24, vf & 0xFFFFFF
            n = struct.unpack(">I", data[rc + 4:rc + 8])[0]
            q = rc + 8
            off = 0
            if rf & 0x1:
                off = struct.unpack(">i", data[q:q + 4])[0]; q += 4
            first_flags = None
            if rf & 0x4:
                first_flags = struct.unpack(">I", data[q:q + 4])[0]; q += 4
            pos = base + off
            for i in range(n):
                sd, ss, sf, sc = fd, fs, ff, 0
                if rf & 0x100:
                    sd = struct.unpack(">I", data[q:q + 4])[0]; q += 4
                if rf & 0x200:
                    ss = struct.unpack(">I", data[q:q + 4])[0]; q += 4
                if rf & 0x400:
                    sf = struct.unpack(">I", data[q:q + 4])[0]; q += 4
                if rf & 0x800:
                    sc = struct.unpack(">i" if v else ">I", data[q:q + 4])[0]; q += 4
                if i == 0 and first_flags is not None:
                    sf = first_flags
                durs.append(sd); sizes.append(ss); flags.append(sf); ctss.append(sc)
                chunk = data[pos:pos + ss]
                if len(chunk) != ss:
                    raise ValueError("échantillon tronqué : prise incomplète")
                chunks.append(chunk)
                pos += ss
    if not sizes:
        raise ValueError("aucun échantillon")

    # Old trak pieces kept as is.
    _, mdc, mde = _need(data, tc, te, b"mdia")
    mdhd = _need(data, mdc, mde, b"mdhd")
    v = data[mdhd[1]]
    timescale = struct.unpack(">I", data[mdhd[1] + (20 if v else 12):mdhd[1] + (24 if v else 16)])[0]
    hdlr = data[slice(*_need(data, mdc, mde, b"hdlr")[0::2])]
    _, mic, mie = _need(data, mdc, mde, b"minf")
    vmhd = data[slice(*_need(data, mic, mie, b"vmhd")[0::2])]
    dinf = data[slice(*_need(data, mic, mie, b"dinf")[0::2])]
    _, sbc, sbe = _need(data, mic, mie, b"stbl")
    stsd = data[slice(*_need(data, sbc, sbe, b"stsd")[0::2])]
    mvhd_s, mvhd_c, mvhd_e = _need(data, mc, me, b"mvhd")
    tkhd_s, tkhd_c, tkhd_e = _need(data, tc, te, b"tkhd")
    mvhd_v = data[mvhd_c]
    movie_ts = struct.unpack(">I", data[mvhd_c + (20 if mvhd_v else 12):mvhd_c + (24 if mvhd_v else 16)])[0]

    media_dur = sum(durs)
    movie_dur = media_dur * movie_ts // timescale


    mvhd = bytearray(data[mvhd_s:mvhd_e])
    h = mvhd_c - mvhd_s
    if mvhd_v:
        struct.pack_into(">Q", mvhd, h + 24, movie_dur)
    else:
        struct.pack_into(">I", mvhd, h + 16, movie_dur)
    tkhd = bytearray(data[tkhd_s:tkhd_e])
    h = tkhd_c - tkhd_s
    tv = data[tkhd_c]
    if tv:
        struct.pack_into(">Q", tkhd, h + 28, movie_dur)
    else:
        struct.pack_into(">I", tkhd, h + 20, movie_dur)
    mdhd_b = bytearray(data[mdhd[0]:mdhd[2]])
    h = mdhd[1] - mdhd[0]
    if v:
        struct.pack_into(">Q", mdhd_b, h + 24, media_dur)
    else:
        struct.pack_into(">I", mdhd_b, h + 16, media_dur)

    def runs(vals):
        out = []
        for x in vals:
            if out and out[-1][1] == x:
                out[-1][0] += 1
            else:
                out.append([1, x])
        return out

    stts_r = runs(durs)
    stts = _full(b"stts", struct.pack(">I", len(stts_r)) + b"".join(struct.pack(">II", n, d) for n, d in stts_r))
    sync = [i + 1 for i, f in enumerate(flags) if not (f >> 16) & 1]
    if not sync or sync[0] != 1:
        raise ValueError("la vidéo ne commence pas par une image clé")
    stss = _full(b"stss", struct.pack(">I", len(sync)) + b"".join(struct.pack(">I", i) for i in sync))
    ctts = b""
    if any(ctss):
        cr = runs(ctss)
        ctts = _full(b"ctts", struct.pack(">I", len(cr)) + b"".join(struct.pack(">Ii", n, c) for n, c in cr), version=1)
    stsz = _full(b"stsz", struct.pack(">II", 0, len(sizes)) + b"".join(struct.pack(">I", x) for x in sizes))
    stsc = _full(b"stsc", struct.pack(">I", 1) + struct.pack(">III", 1, len(sizes), 1))

    def build(chunk_offset):
        stco = _full(b"stco", struct.pack(">II", 1, chunk_offset))
        stbl = _box(b"stbl", stsd + stts + ctts + stss + stsz + stsc + stco)
        minf = _box(b"minf", vmhd + dinf + stbl)
        mdia = _box(b"mdia", bytes(mdhd_b) + hdlr + minf)
        trak = _box(b"trak", bytes(tkhd) + mdia)
        return _box(b"moov", bytes(mvhd) + trak)

    payload = b"".join(chunks)
    moov_len = len(build(0))
    mdat_hdr = 8 if len(payload) + 8 < 2**32 else 16
    moov = build(len(ftyp) + moov_len + mdat_hdr)
    mdat = (_box(b"mdat", payload) if mdat_hdr == 8
            else struct.pack(">I4sQ", 1, b"mdat", 16 + len(payload)) + payload)
    return ftyp + moov + mdat
