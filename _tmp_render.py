import pymupdf, glob, os
base = r"H:\dianzhan\_执行申请-2986"
for f in sorted(glob.glob(os.path.join(base,"*.pdf"))):
    d = pymupdf.open(f)
    name = os.path.splitext(os.path.basename(f))[0]
    print(name, "pages", d.page_count)
    for i,p in enumerate(d):
        pix = p.get_pixmap(dpi=130)
        out = os.path.join(base, f"_chk_{name}_p{i+1}.png")
        pix.save(out)
