"""Credential templates, certificate PDF generation (with QR), exports."""
import io, datetime as dt
import qrcode
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib import colors
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

TYPES = {
    "education": {"label": "Education Certificate", "fields": [
        ("holderName", "Holder full name", True), ("program", "Program / degree", True), ("grade", "Grade / result", False),
        ("graduationDate", "Completion date", True), ("dob", "Date of birth", False)]},
    "employment": {"label": "Employment Record", "fields": [
        ("holderName", "Employee full name", True), ("role", "Job title", True), ("department", "Department", False),
        ("startDate", "Start date", True), ("endDate", "End date", False), ("dob", "Date of birth", False)]},
    "license": {"label": "Professional License", "fields": [
        ("holderName", "Licensee full name", True), ("licenseNumber", "License number", True), ("category", "Category", True),
        ("validUntil", "Valid until", False), ("dob", "Date of birth", False)]},
    "national_id": {"label": "National Identity Card", "fields": [
        ("holderName", "Full name", True), ("nationalId", "National ID number", True), ("dob", "Date of birth", True),
        ("address", "Address", False), ("nationality", "Nationality", False)]},
    "passport": {"label": "Digital Passport", "fields": [
        ("holderName", "Full name", True), ("passportNumber", "Passport number", True), ("dob", "Date of birth", True),
        ("nationality", "Nationality", True), ("expiryDate", "Expiry date", False)]},
    "driving_license": {"label": "Driving License", "fields": [
        ("holderName", "Full name", True), ("licenseNumber", "License number", True), ("vehicleClasses", "Vehicle classes", True),
        ("dob", "Date of birth", True), ("address", "Address", False), ("validUntil", "Valid until", False)]},
}
DOB_KEYS = ("dob",)


def age_predicates(dob: str):
    try:
        d = dt.date.fromisoformat(dob)
    except (ValueError, TypeError):
        return {}
    today = dt.date.today()
    age = today.year - d.year - ((today.month, today.day) < (d.month, d.day))
    return {"age_over_18": age >= 18, "age_over_21": age >= 21}


def qr_png(url: str) -> bytes:
    img = qrcode.make(url, box_size=8, border=2)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def certificate_pdf(*, title, issuer_name, credential_id, verify_url, claims: dict, type_label) -> bytes:
    buf = io.BytesIO()
    W, H = landscape(A4)
    c = canvas.Canvas(buf, pagesize=(W, H))
    c.setTitle(f"{title} - {claims.get('holderName', '')}")
    c.setAuthor(issuer_name)
    c.setFillColor(colors.HexColor("#0b1328")); c.rect(0, 0, W, H, fill=1, stroke=0)
    c.setFillColor(colors.HexColor("#101a38")); c.roundRect(24, 24, W - 48, H - 48, 14, fill=1, stroke=0)
    c.setStrokeColor(colors.HexColor("#2fd8e6")); c.setLineWidth(1.4); c.roundRect(24, 24, W - 48, H - 48, 14, fill=0, stroke=1)
    c.setFillColor(colors.HexColor("#2fd8e6")); c.setFont("Helvetica-Bold", 13); c.drawString(54, H - 62, "VeriChain ID")
    c.setFillColor(colors.HexColor("#8fa0c8")); c.setFont("Helvetica", 9)
    c.drawString(54, H - 76, "Blockchain-anchored verifiable credential")
    c.setFillColor(colors.white); c.setFont("Helvetica-Bold", 30); c.drawString(54, H - 135, title[:48])
    c.setFillColor(colors.HexColor("#a78bfa")); c.setFont("Helvetica", 11); c.drawString(54, H - 155, type_label)
    c.setFillColor(colors.HexColor("#8fa0c8")); c.setFont("Helvetica", 11); c.drawString(54, H - 195, "This credential is issued to")
    c.setFillColor(colors.white); c.setFont("Helvetica-Bold", 24); c.drawString(54, H - 225, str(claims.get("holderName", ""))[:44])
    y = H - 265
    for k, v in claims.items():
        if k in ("holderName",) or k.startswith("age_over"):
            continue
        label = next((f[1] for t in TYPES.values() for f in t["fields"] if f[0] == k), k)
        c.setFillColor(colors.HexColor("#8fa0c8")); c.setFont("Helvetica", 10); c.drawString(54, y, label)
        c.setFillColor(colors.white); c.setFont("Helvetica-Bold", 11); c.drawString(210, y, str(v)[:60])
        y -= 20
        if y < 110:
            break
    c.setFillColor(colors.HexColor("#8fa0c8")); c.setFont("Helvetica", 10)
    c.drawString(54, 74, "Issued by"); c.setFillColor(colors.white); c.setFont("Helvetica-Bold", 12); c.drawString(54, 58, issuer_name[:60])
    qr = ImageReader(io.BytesIO(qr_png(verify_url)))
    c.setFillColor(colors.white); c.roundRect(W - 218, 52, 150, 150, 8, fill=1, stroke=0)
    c.drawImage(qr, W - 213, 57, 140, 140)
    c.setFillColor(colors.HexColor("#8fa0c8")); c.setFont("Helvetica", 7.5)
    c.drawRightString(W - 54, 40, "Scan to verify. Credential ID " + credential_id[:16] + "..." + credential_id[-6:])
    c.setFont("Helvetica", 7.5)
    c.drawString(54, 40, "The QR code points to a verification page; authenticity is proven by the file hash recorded on the ledger.")
    c.showPage(); c.save()
    return buf.getvalue()
