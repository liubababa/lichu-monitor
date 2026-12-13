import pymupdf
d = pymupdf.open(r"H:\dianzhan\_case2986.pdf")
out = []
for p in d:
    t = p.get_text()
    try:
        b = t.encode("latin-1", "ignore")
        t2 = b.decode("gbk", "ignore")
    except Exception as e:
        t2 = t
    out.append(t2)
txt = "\n".join(out)
open(r"H:\dianzhan\_case2986.txt","w",encoding="utf-8").write(txt)
print(txt)
