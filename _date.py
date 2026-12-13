import pymupdf
d = pymupdf.open(r"H:\dianzhan\_case2986.pdf")
p = d[1]
r = p.rect
# 裁剪落款日期区域（页面下半部分中间）
clip = pymupdf.Rect(r.width*0.35, r.height*0.70, r.width*0.85, r.height*0.80)
pix = p.get_pixmap(dpi=400, clip=clip)
pix.save(r"H:\dianzhan\_case2986_date.png")
print(pix.width, pix.height)
