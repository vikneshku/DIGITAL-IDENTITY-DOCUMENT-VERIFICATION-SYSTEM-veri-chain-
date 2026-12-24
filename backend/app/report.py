import io, datetime as dt
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.pdfgen import canvas
from reportlab.graphics.shapes import Drawing
from reportlab.graphics.charts.barcharts import VerticalBarChart


def audit_report_pdf(stats, audit, last_blocks) -> bytes:
    buf = io.BytesIO()
    W, H = A4
    c = canvas.Canvas(buf, pagesize=A4)
    c.setTitle("VeriChain ID - Ledger Audit Report")
    c.setFillColor(colors.HexColor("#0b1328")); c.rect(0, H - 110, W, 110, fill=1, stroke=0)
    c.setFillColor(colors.HexColor("#2fd8e6")); c.setFont("Helvetica-Bold", 20); c.drawString(40, H - 55, "VeriChain ID")
    c.setFillColor(colors.white); c.setFont("Helvetica", 12); c.drawString(40, H - 75, "Ledger Integrity & Activity Audit Report")
    c.setFont("Helvetica", 9); c.drawString(40, H - 92, "Generated " + dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC"))
    y = H - 140
    ok = audit["ok"]
    c.setFillColor(colors.HexColor("#0f9d58" if ok else "#d93025")); c.roundRect(40, y - 8, 515, 30, 6, fill=1, stroke=0)
    c.setFillColor(colors.white); c.setFont("Helvetica-Bold", 12)
    c.drawString(52, y + 2, ("LEDGER INTEGRITY VERIFIED" if ok else "LEDGER INTEGRITY FAILURE") + f" - {audit['checks']} blocks checked, quorum {audit.get('quorum')}/{audit.get('validators')}")
    y -= 40
    c.setFillColor(colors.black); c.setFont("Helvetica-Bold", 11); c.drawString(40, y, "Summary"); y -= 16
    c.setFont("Helvetica", 10)
    rows = [("Chain height", stats["height"]), ("Total transactions", stats["txTotal"]), ("Registered DIDs", stats["dids"]),
            ("Active issuers", stats["issuers"]), ("Credentials issued", stats["credentials"]), ("Credentials revoked", stats["revoked"]),
            ("Biometric commitments anchored", stats["biometricAnchors"]), ("Verifications performed", stats["verificationTotal"]),
            ("Average verification latency (ms)", stats["avgVerifyMs"])]
    for k, v in rows:
        c.drawString(50, y, str(k)); c.drawRightString(330, y, str(v)); y -= 14
    d = Drawing(220, 120)
    types = list(stats["txTypes"].items()) or [("none", 0)]
    ch = VerticalBarChart(); ch.x, ch.y, ch.width, ch.height = 10, 20, 200, 90
    ch.data = [[v for _, v in types]]; ch.categoryAxis.categoryNames = [k.replace("_", " ")[:9] for k, _ in types]
    ch.categoryAxis.labels.fontSize = 5; ch.bars[0].fillColor = colors.HexColor("#2fd8e6")
    d.add(ch)
    from reportlab.graphics import renderPDF
    renderPDF.draw(d, c, 340, y + 40)
    y -= 20
    if audit["errors"]:
        c.setFillColor(colors.HexColor("#d93025")); c.setFont("Helvetica-Bold", 10); c.drawString(40, y, "Integrity findings"); y -= 14
        c.setFont("Helvetica", 8)
        for e in audit["errors"][:8]:
            c.drawString(50, y, e[:110]); y -= 11
        y -= 8
    c.setFillColor(colors.black); c.setFont("Helvetica-Bold", 11); c.drawString(40, y, "Latest blocks"); y -= 16
    c.setFont("Courier", 7.5)
    for b in last_blocks:
        c.drawString(40, y, f"#{b['height']:<5} {dt.datetime.fromtimestamp(b['ts']).strftime('%Y-%m-%d %H:%M:%S')}  {b['hash'][:40]}...  tx:{len(b['txs'])}  sigs:{len(b['sigs'])}")
        y -= 11
    c.showPage(); c.save()
    return buf.getvalue()
