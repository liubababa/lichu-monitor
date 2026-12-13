import pymupdf
d = pymupdf.open(r"H:\dianzhan\_case2986.pdf")
for i,p in enumerate(d):
    pix = p.get_pixmap(dpi=200)
    fn = rf"H:\dianzhan\_case2986_p{i+1}.png"
    pix.save(fn)
    print(fn, pix.width, pix.height)
