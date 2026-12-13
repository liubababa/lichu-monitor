# -*- coding: utf-8 -*-
import os
from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

OUT = r"H:\dianzhan\_执行申请-2986"
os.makedirs(OUT, exist_ok=True)

FS = "仿宋_GB2312"   # 正文
HT = "黑体"
XBS = "方正小标宋简体"
ST = "宋体"


def set_run(run, name=FS, size=16, bold=False, underline=False):
    run.font.name = name
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.underline = underline
    rPr = run._element.get_or_add_rPr()
    rFonts = rPr.get_or_add_rFonts()
    rFonts.set(qn("w:eastAsia"), name)
    rFonts.set(qn("w:ascii"), name)
    rFonts.set(qn("w:hAnsi"), name)


def new_doc():
    doc = Document()
    sec = doc.sections[0]
    sec.page_width = Cm(21)
    sec.page_height = Cm(29.7)
    sec.top_margin = Cm(3.2)
    sec.bottom_margin = Cm(2.8)
    sec.left_margin = Cm(2.8)
    sec.right_margin = Cm(2.6)
    st = doc.styles["Normal"]
    st.font.name = FS
    st.font.size = Pt(16)
    st._element.rPr.rFonts.set(qn("w:eastAsia"), FS)
    return doc


def para(doc, text="", size=16, font=FS, bold=False, align="left",
         indent=True, line=30, before=0, after=0, underline=False):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.line_spacing = Pt(line)
    pf.space_before = Pt(before)
    pf.space_after = Pt(after)
    pf.first_line_indent = Pt(size * 2) if indent else Pt(0)
    if align == "center":
        pf.alignment = WD_ALIGN_PARAGRAPH.CENTER
        pf.first_line_indent = Pt(0)
    elif align == "right":
        pf.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        pf.first_line_indent = Pt(0)
    elif align == "justify":
        pf.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    if text:
        r = p.add_run(text)
        set_run(r, font, size, bold, underline)
    return p


def title(doc, text):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.alignment = WD_ALIGN_PARAGRAPH.CENTER
    pf.first_line_indent = Pt(0)
    pf.line_spacing = Pt(38)
    pf.space_before = Pt(6)
    pf.space_after = Pt(18)
    r = p.add_run(text)
    try:
        set_run(r, XBS, 26, True)
    except Exception:
        set_run(r, ST, 26, True)
    return p


def set_cell(cell, text, size=12, bold=False, align="left"):
    cell.text = ""
    p = cell.paragraphs[0]
    p.paragraph_format.line_spacing = Pt(size * 1.6)
    p.paragraph_format.space_before = Pt(2)
    p.paragraph_format.space_after = Pt(2)
    p.paragraph_format.first_line_indent = Pt(0)
    if align == "center":
        p.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run(text)
    set_run(r, FS, size, bold)


# ============ 01 强制执行申请书 ============
def doc_application():
    doc = new_doc()
    title(doc, "强制执行申请书")

    para(doc, "申请执行人：刘一锟，男，1996年1月6日出生，汉族，住临沂市兰山区成才路7号1号楼5单元502室，公民身份号码371302199601060418，联系电话：＿＿＿＿＿＿＿＿＿＿＿。")
    para(doc, "被执行人：陈晨，男，1996年6月3日出生，汉族，住临沂市平邑县铜石镇东公利村455号，公民身份号码371326199606035511，联系电话：＿＿＿＿＿＿＿＿＿＿＿。")
    para(doc, "执行依据：山东省平邑县人民法院（2026）鲁1326民初2986号民事调解书（2026年4月7日作出，已生效）。")

    para(doc, "执行请求：", bold=True)
    para(doc, "一、请求依法强制执行被执行人陈晨应向申请执行人支付的剩余租金及电脑作价人民币7000元。")
    para(doc, "二、请求依法强制执行一般债务利息：以8000元为基数，自2026年3月17日起至2026年＿＿月＿＿日（被执行人支付1000元之日）止；以7000元为基数，自2026年＿＿月＿＿日起至实际清偿之日止，均按全国银行间同业拆借中心公布的一年期贷款市场报价利率（LPR）计算。暂计至2026年11月8日为人民币147元，最终以法院核定为准。")
    para(doc, "三、请求依法强制执行加倍部分债务利息：以7000元为基数，自2026年7月1日起至实际清偿之日止，按日万分之一点七五计算。暂计至2026年11月8日为人民币159元，最终以法院核定为准。")
    para(doc, "四、请求依法强制执行被执行人应负担的案件受理费25元、保全费120元，共计145元（该款如系申请执行人预交，应由被执行人径付申请执行人）。")
    para(doc, "五、请求依法通过网络执行查控系统查询、冻结、划拨被执行人名下的银行存款，微信支付、支付宝等第三方支付账户资金，查封、扣押、拍卖其名下车辆、不动产、股权及其他财产。")
    para(doc, "六、请求依法责令被执行人报告财产状况，对其采取限制高消费措施，并将其纳入失信被执行人名单。")
    para(doc, "七、本案申请执行费由被执行人负担。")
    para(doc, "以上第一至第四项，暂计至2026年11月8日合计人民币7451元。")

    para(doc, "事实与理由：", bold=True)
    para(doc, "申请执行人与被执行人陈晨电脑租赁合同纠纷一案，经山东省平邑县人民法院主持调解，双方于2026年4月7日自愿达成调解协议，该院作出（2026）鲁1326民初2986号民事调解书，该调解书已发生法律效力。")
    para(doc, "上述调解书第二项确定：被告陈晨支付原告刘一锟剩余租金及电脑作价共计8000元，定于2026年5月31日前支付4000元，2026年6月30日前支付4000元；如任意一期逾期付不清，则原告刘一锟有权就全部剩余欠款数额及利息（以全部剩余欠款数额为基数，自2026年3月17日起至实际付清之日止按LPR计算）申请强制执行。第五项确定：案件受理费减半收取计25元、保全费120元，均由被告陈晨负担。")
    para(doc, "调解书生效后，被执行人未按调解书确定的期限履行给付义务。截至本申请提出之日，被执行人仅于2026年＿＿月＿＿日通过微信向申请执行人支付人民币1000元，其余款项至今未付，现尚欠本金7000元及相应利息。")
    para(doc, "因被执行人逾期未付清，依调解书第二项之约定，全部剩余欠款已届履行期，申请执行人有权就全部剩余欠款、利息及被执行人应负担的诉讼费用一并申请强制执行。且被执行人经多次催告仍不履行，存在转移、隐匿财产之可能，依法应对其财产及时采取查控措施。")
    para(doc, "为维护申请执行人的合法权益，依照《中华人民共和国民事诉讼法》第二百五十条、第二百六十四条之规定，特提出本申请，请人民法院依法立案执行。")

    para(doc, "此致", indent=False, before=12)
    para(doc, "山东省平邑县人民法院", indent=False)

    for _ in range(2):
        para(doc, "")
    para(doc, "申请执行人（签名并按手印）：＿＿＿＿＿＿＿＿＿＿＿", align="right", indent=False)
    para(doc, "")
    para(doc, "二〇二六年＿＿＿月＿＿＿日", align="right", indent=False)

    p = doc.add_page_break()

    para(doc, "附：证据及材料目录", bold=True, before=6)
    para(doc, "1.（2026）鲁1326民初2986号民事调解书（原件1份、复印件2份）；")
    para(doc, "2. 生效证明（原件1份、复印件1份）；")
    para(doc, "3. 申请执行人身份证（复印件2份）；")
    para(doc, "4. 被执行人财产线索表（1份）；")
    para(doc, "5. 申请执行人银行账户信息（复印件1份）。")

    path = os.path.join(OUT, "01-强制执行申请书.docx")
    doc.save(path)
    return path


# ============ 02 执行标的计算表 ============
def doc_calc():
    doc = new_doc()
    title(doc, "执行标的计算表")

    para(doc, "案号：（2026）鲁1326民初2986号　　申请执行人：刘一锟　　被执行人：陈晨", indent=False, size=14)
    para(doc, "")

    para(doc, "一、本金部分", bold=True, before=6, indent=False)
    rows = [
        ("项目", "金额（元）", "依据与说明"),
        ("调解书确定给付总额", "8000.00", "调解书第二项：剩余租金及电脑作价"),
        ("减：被执行人已付", "-1000.00", "2026年＿＿月＿＿日微信支付，如实申报"),
        ("本金小计", "7000.00", "尚欠本金"),
        ("案件受理费", "25.00", "调解书第五项，由被执行人负担"),
        ("保全费", "120.00", "调解书第五项，由被执行人负担"),
        ("本金及费用合计", "7145.00", ""),
    ]
    t = doc.add_table(rows=0, cols=3)
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    for i, r in enumerate(rows):
        cells = t.add_row().cells
        set_cell(cells[0], r[0], 12, i == 0, "center")
        set_cell(cells[1], r[1], 12, i == 0, "center")
        set_cell(cells[2], r[2], 11, i == 0, "left")
        set_cell(cells[0], r[0], 12, i == 0 or i == len(rows) - 1, "center")
        set_cell(cells[1], r[1], 12, i == 0 or i == len(rows) - 1, "center")

    para(doc, "")
    para(doc, "二、一般债务利息（按调解书第二项，一年期LPR计算）", bold=True, before=6, indent=False)
    rows2 = [
        ("计算基数", "起算日", "止算日", "天数", "利率", "金额（元）"),
        ("8000.00", "2026-03-17", "付款日", "136", "3.0%", "89.42"),
        ("7000.00", "付款日", "2026-11-08", "100", "3.0%", "57.53"),
        ("合计", "", "", "236", "", "146.95"),
    ]
    t2 = doc.add_table(rows=0, cols=6)
    t2.style = "Table Grid"
    t2.alignment = WD_TABLE_ALIGNMENT.CENTER
    for i, r in enumerate(rows2):
        cells = t2.add_row().cells
        for j, v in enumerate(r):
            set_cell(cells[j], v, 11, i == 0 or i == len(rows2) - 1, "center")
    para(doc, "注：1. 天数按自起算日至止算日实算，算头不算尾；“付款日”指被执行人支付1000元之日，请据实填写。", size=11, indent=False, line=22)
    para(doc, "　　2. 暂按2026年10月20日公布的一年期LPR 3.0%估算。调解书未约定按LPR的具体期限档次，执行实务中一般按一年期LPR计算；期间LPR调整的，应分段计算。", size=11, indent=False, line=22)
    para(doc, "　　3. 上表金额为便于立案的暂计数，最终以执行法院核定为准，申请书可写“以法院核定为准”。", size=11, indent=False, line=22)

    para(doc, "")
    para(doc, "三、加倍部分债务利息（《民诉法》第264条、法释〔2014〕8号）", bold=True, before=6, indent=False)
    para(doc, "计算公式：加倍部分债务利息 ＝ 尚未清偿的金钱债务 × 日万分之一点七五 × 迟延履行期间")
    rows3 = [
        ("计算基数", "起算日", "止算日", "天数", "日利率", "金额（元）"),
        ("7000.00", "2026-07-01", "2026-11-08", "130", "0.0175%", "159.25"),
    ]
    t3 = doc.add_table(rows=0, cols=6)
    t3.style = "Table Grid"
    t3.alignment = WD_TABLE_ALIGNMENT.CENTER
    for i, r in enumerate(rows3):
        cells = t3.add_row().cells
        for j, v in enumerate(r):
            set_cell(cells[j], v, 11, i == 0, "center")
    para(doc, "注：1. 基数为生效法律文书确定的除一般债务利息之外的金钱债务，故不含上表第二部分利息。", size=11, indent=False, line=22)
    para(doc, "　　2. 起算日自最后一期履行期限（2026年6月30日）届满之次日起算；分期履行的，自最后一期届满之日起算。", size=11, indent=False, line=22)

    para(doc, "")
    para(doc, "四、执行标的汇总（暂计至2026年11月8日）", bold=True, before=6, indent=False)
    rows4 = [
        ("序号", "项目", "金额（元）"),
        ("1", "尚欠本金", "7000.00"),
        ("2", "案件受理费、保全费", "145.00"),
        ("3", "一般债务利息（LPR）", "146.95"),
        ("4", "加倍部分债务利息", "159.25"),
        ("", "合计", "7451.20"),
    ]
    t4 = doc.add_table(rows=0, cols=3)
    t4.style = "Table Grid"
    t4.alignment = WD_TABLE_ALIGNMENT.CENTER
    for i, r in enumerate(rows4):
        cells = t4.add_row().cells
        for j, v in enumerate(r):
            set_cell(cells[j], v, 12, i == 0 or i == len(rows4) - 1, "center")
    para(doc, "")
    para(doc, "说明：第3、4项利息计算至实际清偿之日止，随时间增长，本表仅为立案时暂计数。", size=11, indent=False, line=22)

    path = os.path.join(OUT, "02-执行标的计算表.docx")
    doc.save(path)
    return path


# ============ 03 财产线索表 ============
def doc_clue():
    doc = new_doc()
    title(doc, "被执行人财产线索表")

    para(doc, "案号：（2026）鲁1326民初2986号　　被执行人：陈晨（身份证371326199606035511）", indent=False, size=14)
    para(doc, "")

    rows = [
        ("序号", "财产类型", "具体线索", "掌握情况", "请求措施"),
        ("1", "微信支付账户", "被执行人实名微信账户。2026年＿＿月＿＿日曾通过微信向申请执行人转账1000元，转账记录、收款凭证可查，账户真实、活跃且有实名信息。",
         "已掌握交易记录", "优先冻结、划拨"),
        ("2", "支付宝账户", "请求经“总对总”网络查控系统查询其支付宝余额、余额宝及绑定的银行卡。",
         "待查", "查询、冻结、划拨"),
        ("3", "银行存款", "请求经“总对总”系统查询全国范围内各商业银行存款、理财、定期及账户流水。",
         "待查", "查询、冻结、划拨"),
        ("4", "不动产", "户籍地：平邑县铜石镇东公利村455号；请求查询其名下不动产登记及宅基地、房屋情况。",
         "待核实", "查询、查封"),
        ("5", "机动车", "请求经车管所查询其名下机动车登记情况（含二手车过户记录）。",
         "待查", "查询、查封、扣押"),
        ("6", "收入与工作单位", "被执行人1996年生，可能在外务工。请求向其社保、公积金缴存单位核查工资收入。",
         "待查", "扣留、提取"),
        ("7", "工商与股权", "请求查询其是否担任个体工商户经营者、公司股东、法定代表人。",
         "待查", "查询、冻结股权"),
        ("8", "村集体收益", "铜石镇东公利村集体经济组织收益分配、土地流转、征地补偿款。",
         "待查", "查询、扣留"),
        ("9", "网络平台收入", "抖音、快手、美团、拼多多等平台店铺及直播打赏收入。",
         "待查", "查询、扣留"),
    ]
    t = doc.add_table(rows=0, cols=5)
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    widths = [Cm(1.1), Cm(2.6), Cm(6.6), Cm(2.4), Cm(2.4)]
    for i, r in enumerate(rows):
        cells = t.add_row().cells
        for j, v in enumerate(r):
            set_cell(cells[j], v, 10, i == 0, "center" if (i == 0 or j in (0, 1, 3, 4)) else "left")
        for j, w in enumerate(widths):
            cells[j].width = w

    para(doc, "")
    para(doc, "提示：", bold=True, indent=False, before=8)
    para(doc, "1. 第1项是最有价值的线索——能收到他的微信转账，说明该账户实名、在用，法院冻结后可直接扣划。", size=12, indent=False, line=24)
    para(doc, "2. 若知晓其工作单位、常去场所、名下车辆车牌、经营店铺，请补充在空白处，线索越具体执行越快。", size=12, indent=False, line=24)
    para(doc, "3. 申请执行人无法自行查询的财产，由法院通过网络执行查控系统查询，请在申请书中一并提出。", size=12, indent=False, line=24)

    para(doc, "")
    para(doc, "补充线索（手写）：", bold=True, indent=False, before=8)
    for _ in range(4):
        para(doc, "＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿", indent=False, line=30)
    para(doc, "")
    para(doc, "申请执行人（签名）：＿＿＿＿＿＿＿＿＿　　　　2026年＿＿月＿＿日", align="right", indent=False)

    path = os.path.join(OUT, "03-被执行人财产线索表.docx")
    doc.save(path)
    return path


# ============ 04 办理流程与材料清单 ============
def doc_guide():
    doc = new_doc()
    title(doc, "强制执行办理指引")

    para(doc, "案件：（2026）鲁1326民初2986号　刘一锟 诉 陈晨 租赁合同纠纷", indent=False, size=14)
    para(doc, "")

    def h(t):
        para(doc, t, bold=True, size=16, before=10, indent=False, line=30)

    def b(t):
        para(doc, t, size=14, line=26)

    h("一、去哪个法院")
    b("平邑县人民法院。调解书是它出的，执行由它管辖（第一审法院）。")
    b("地址：平邑县西环路中段。总机：0539-4292010。")
    b("去之前先打这个电话，问清楚“执行立案”在诉讼服务中心几号窗口——有的法院在执行局立案，别跑错楼。")

    h("二、要带的东西")
    b("□ 1. 强制执行申请书：原件1份＋副本1份（被执行人只有1人，共2份）。打印后本人签名并按手印。")
    b("□ 2. 民事调解书：原件1份＋复印件2份。")
    b("□ 3. 生效证明：原件1份＋复印件1份（你已有，务必带上，缺这个不立案）。")
    b("□ 4. 你的身份证：原件＋正反面复印件2份。")
    b("□ 5. 被执行人财产线索表：1份（已生成，填好带上）。")
    b("□ 6. 你的银行卡复印件1份，写清开户行全称和卡号——执行款打到这张卡。")
    b("□ 7. 送达地址确认书：法院现场给，现场填你的收件地址和手机号。")

    h("三、要交多少钱")
    b("申请执行费按执行金额计算：本案7000余元，属“不超过1万元”，每件50元。")
    b("依《诉讼费用交纳办法》，申请执行费由被执行人负担，申请执行人可以不预交。")
    b("如窗口要求先交，交50元并保留票据，执行时一并执行回来。")

    h("四、现场流程")
    b("取号 → 执行立案窗口递交材料 → 法官审查 → 立案并发执行案号（形如“（2026）鲁1326执XXXX号”） → 分配到具体执行法官 → 法官发起“总对总”网络查控 → 查到财产即冻结、扣划 → 查不到则发《报告财产令》、限制高消费、纳入失信名单 → 传唤、约谈被执行人。")

    h("五、申请里已经替你写进去的三件事（很重要）")
    b("1. 网络查控：这是最有效的手段，能查全国银行存款、微信、支付宝、车辆、证券、工商登记。尤其微信——他给你转过1000元，账户实名在用，冻结即可扣划。")
    b("2. 限制高消费：坐不了飞机高铁、住不了星级酒店、子女不能读高收费私立学校。")
    b("3. 纳入失信被执行人名单：俗称“老赖名单”，影响贷款、招投标、任职资格。")
    b("这三项对小额案件施压效果最好，务必在申请书里写明，不要只写“申请执行”。")

    h("六、时间期限（务必记住）")
    b("申请执行期间为二年：本案最后一期履行期限2026年6月30日届满，最迟应于2028年6月30日前申请立案。")
    b("建议现在就去，越早查控越可能查到钱；拖久了对方账户清空、财产转移，执行难度陡增。")
    b("立案后法院一般7日内决定是否立案；执行案件一般应在立案之日起6个月内执结（中止期间不计）。")

    h("七、后续跟进（别交完材料就等）")
    b("1. 立案后约一周，打电话问执行案号和承办法官姓名、联系方式，记下来。")
    b("2. 每隔两三周主动联系法官，问查控结果。法院案多人少，主动跟进的和不跟进的，进度差很多。")
    b("3. 查控无财产的，可书面申请：调取被执行人银行流水（查是否有转移）、查询其配偶名下财产（如属夫妻共同债务）、传唤被执行人接受询问。")
    b("4. 被执行人有履行能力而拒不履行的，可申请司法拘留（最长15日）。")
    b("5. 情节严重的（隐藏、转移财产，拒不报告或虚假报告财产），可向公安机关控告拒不执行判决、裁定罪（《刑法》第313条），或向法院提起自诉。")

    h("八、几个坑，别踩")
    b("1. 执行和解要谨慎。对方提出分期，务必让法院出具书面和解协议，并写明“逾期则恢复对原调解书的执行”。口头答应、私下签协议最容易吃哑巴亏。")
    b("2. 已收的1000元必须如实申报，不要隐瞒。隐瞒已收款项可能被认定为妨碍执行，反而害自己。")
    b("3. 执行款只走法院账户或法院转账，不要私下收现金后不告知法院。")
    b("4. 不得暴力催收、不得骚扰其家人、不得非法拘禁或威胁。有理的案子，别把自己弄成被告。")
    b("5. 调解书第二项的利息条款是你的权利，不要放弃——申请书里已经算进去了。")

    para(doc, "")
    para(doc, "本文书由AI辅助整理，供参考。个案细节以承办法院要求为准；金额较大或对方有转移财产迹象的，建议委托当地律师。", size=11, indent=False, line=22)

    path = os.path.join(OUT, "04-办理流程与材料清单.docx")
    doc.save(path)
    return path


paths = [doc_application(), doc_calc(), doc_clue(), doc_guide()]
for p in paths:
    print("OK", p)
