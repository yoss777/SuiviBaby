#!/usr/bin/env python3
"""Lit les <uses-feature> du manifeste d'un .aab (format protobuf d'aapt2), sans
dépendance. Usage : aab-features.py <fichier.aab>
Sortie : une ligne « <nom> required=<valeur> » par uses-feature."""
import sys, zipfile

def varint(b, i):
    r = s = 0
    while True:
        c = b[i]; i += 1
        r |= (c & 0x7F) << s; s += 7
        if c < 0x80: return r, i

def fields(b):
    i, out = 0, []
    while i < len(b):
        key, i = varint(b, i)
        f, t = key >> 3, key & 7
        if t == 0: v, i = varint(b, i)
        elif t == 2:
            n, i = varint(b, i); v = b[i:i + n]; i += n
        elif t == 5: v = b[i:i + 4]; i += 4
        elif t == 1: v = b[i:i + 8]; i += 8
        else: raise ValueError("type protobuf inattendu")
        out.append((f, v))
    return out

def walk(node, found):
    # XmlNode : 1 = element ; XmlElement : 3 = name, 4 = attribute, 5 = child (XmlNode)
    for f, v in fields(node):
        if f != 1 or not isinstance(v, bytes): continue
        el = fields(v)
        name = next((x.decode() for g, x in el if g == 3), "")
        if name == "uses-feature":
            attrs = {}
            for g, a in el:
                if g != 4: continue
                af = fields(a)  # XmlAttribute : 2 = name, 3 = value (texte d'origine)
                an = next((x.decode() for h, x in af if h == 2), "")
                av = next((x.decode() for h, x in af if h == 3), "")
                attrs[an] = av
            found.append((attrs.get("name", "?"), attrs.get("required", "")))
        for g, c in el:
            if g == 5: walk(c, found)

with zipfile.ZipFile(sys.argv[1]) as z:
    data = z.read("base/manifest/AndroidManifest.xml")
found = []
walk(data, found)
for n, r in found:
    print(f"{n} required={r or '(défaut true)'}")
