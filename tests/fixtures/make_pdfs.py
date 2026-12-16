"""Génère des relevés bancaires PDF fictifs pour les tests et les exemples.

Usage : python3 tests/fixtures/make_pdfs.py
Nécessite reportlab (pip install reportlab).
Chaque PDF est accompagné d'un fichier .expected.json listant les opérations attendues.
"""
import json
import os
import random
from datetime import date, timedelta

from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
W, H = A4


def fr(v):
    s = f"{abs(v):,.2f}".replace(",", " ").replace(".", ",")
    return s


def classic(path, start, end, old_balance, ops, seed_label="Compte courant"):
    """Relevé « banque traditionnelle » : Date | Valeur | Libellé | Débit | Crédit, dates sans année."""
    c = canvas.Canvas(path, pagesize=A4)
    expected = []
    page = [1]
    rows_per_page = 22

    def header():
        c.setFont("Helvetica-Bold", 14)
        c.drawString(40, H - 50, "RELEVÉ DE COMPTE")
        c.setFont("Helvetica", 9)
        c.drawString(40, H - 66, f"{seed_label} n° 00012345678 - Banque Exemple")
        c.drawString(40, H - 78, f"Relevé du {start:%d/%m/%Y} au {end:%d/%m/%Y}")
        c.drawString(400, H - 66, "IBAN FR76 0000 0000 0000 0000 0000 000")
        y = H - 110
        c.setFont("Helvetica-Bold", 9)
        c.drawString(40, y, "Date")
        c.drawString(80, y, "Valeur")
        c.drawString(125, y, "Libellé des opérations")
        c.drawRightString(470, y, "Débit")
        c.drawRightString(550, y, "Crédit")
        c.line(40, y - 4, 555, y - 4)
        c.setFont("Helvetica", 9)
        return y - 18

    def footer():
        c.setFont("Helvetica", 8)
        c.drawString(40, 30, f"Page {page[0]}")
        c.drawString(300, 30, "www.banque-exemple.fr")

    y = header()
    c.drawString(125, y, f"Ancien solde au {start - timedelta(days=1):%d/%m/%Y}")
    c.drawRightString(550 if old_balance >= 0 else 470, y, fr(old_balance))
    y -= 16
    n = 0
    tot_d = tot_c = 0
    for d, label, extra, amount in ops:
        if n and n % rows_per_page == 0:
            footer()
            c.showPage()
            page[0] += 1
            y = header()
        c.drawString(40, y, f"{d:%d.%m}")
        c.drawString(80, y, f"{(d + timedelta(days=1)):%d.%m}")
        c.drawString(125, y, label)
        if amount < 0:
            c.drawRightString(470, y, fr(amount))
            tot_d += -amount
        else:
            c.drawRightString(550, y, fr(amount))
            tot_c += amount
        y -= 12
        full = label
        if extra:
            c.setFont("Helvetica", 8)
            c.drawString(135, y, extra)
            c.setFont("Helvetica", 9)
            y -= 12
            full = f"{label} {extra}"
        y -= 4
        n += 1
        expected.append([d.isoformat(), full, round(amount, 2)])
    c.setFont("Helvetica-Bold", 9)
    c.drawString(125, y, "Total des opérations")
    c.drawRightString(470, y, fr(tot_d))
    c.drawRightString(550, y, fr(tot_c))
    y -= 14
    new_balance = round(old_balance + tot_c - tot_d, 2)
    c.drawString(125, y, f"Nouveau solde au {end:%d/%m/%Y}")
    c.drawRightString(550 if new_balance >= 0 else 470, y, fr(new_balance))
    footer()
    c.save()
    return expected, old_balance, new_balance


def neobank(path, start, end, old_balance, ops):
    """Relevé « néobanque » : Date (complète) | Description | Montant signé | Solde."""
    c = canvas.Canvas(path, pagesize=A4)
    c.setFont("Helvetica-Bold", 16)
    c.drawString(40, H - 50, "Relevé de compte en EUR")
    c.setFont("Helvetica", 9)
    c.drawString(40, H - 68, f"Généré le {end + timedelta(days=1):%d/%m/%Y}")
    c.drawString(40, H - 80, f"Période : du {start:%d/%m/%Y} au {end:%d/%m/%Y}")
    y = H - 115
    c.drawString(40, y, "Solde d'ouverture")
    c.drawRightString(550, y, f"{fr(old_balance)} €")
    y -= 24
    c.setFont("Helvetica-Bold", 9)
    c.drawString(40, y, "Date")
    c.drawString(110, y, "Description")
    c.drawRightString(470, y, "Montant")
    c.drawRightString(550, y, "Solde")
    c.setFont("Helvetica", 9)
    y -= 16
    bal = old_balance
    expected = []
    for d, label, extra, amount in ops:
        bal = round(bal + amount, 2)
        c.drawString(40, y, f"{d:%d/%m/%Y}")
        c.drawString(110, y, label)
        c.drawRightString(470, y, ("-" if amount < 0 else "+") + fr(amount) + " €")
        c.drawRightString(550, y, fr(bal) + " €")
        y -= 14
        expected.append([d.isoformat(), label, round(amount, 2)])
    y -= 10
    c.drawString(40, y, "Solde de clôture")
    c.drawRightString(550, y, f"{fr(bal)} €")
    c.save()
    return expected, old_balance, bal


def gen_ops(rnd, start, end, n):
    shops = [
        ("CB CARREFOUR MARKET", None, (-95, -12)), ("CB LIDL", None, (-80, -10)),
        ("CB BOULANGERIE DU MARCHE", None, (-12, -3)), ("CB TOTALENERGIES", "STATION 1234 PARIS", (-70, -30)),
        ("PRLV SEPA EDF CLIENTS PARTICULIERS", "REF 123456789 ECH 05", (-95, -55)),
        ("PRLV SEPA PAYPAL EUROPE S.A.R.L.", "1043227788/PAYPAL", (-60, -8)),
        ("CB PHARMACIE DE LA GARE", None, (-30, -6)), ("RETRAIT DAB", "PARIS 15", (-60, -20)),
        ("CB SNCF CONNECT", None, (-90, -20)),
    ]
    ops = [
        (start + timedelta(days=0), "VIR SEPA RECU /DE ACME SOLUTIONS SAS", "MOTIF SALAIRE", 2480.0),
        (start + timedelta(days=4), "PRLV SEPA FONCIA LOYER", None, -890.0),
        (start + timedelta(days=9), "VIR SEPA RECU /DE CPAM PARIS", "REMBOURSEMENT SOINS", 23.5),
        (start + timedelta(days=12), "CB DARTY 1 299,00", None, -1299.0),
    ]
    span = (end - start).days
    for _ in range(n):
        lab, extra, (lo, hi) = rnd.choice(shops)
        d = start + timedelta(days=rnd.randint(0, span))
        ops.append((d, lab, extra, round(rnd.uniform(lo, hi), 2)))
    ops.sort(key=lambda o: o[0])
    return ops


def write(name, folder, result):
    exp, old, new = result
    with open(os.path.join(folder, name + ".expected.json"), "w", encoding="utf-8") as f:
        json.dump({"oldBalance": old, "newBalance": new, "transactions": exp}, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    rnd = random.Random(7)
    fx = HERE
    samples = os.path.join(ROOT, "samples")

    s, e = date(2026, 10, 1), date(2026, 10, 31)
    ops = gen_ops(rnd, s, e, 30)  # > 22 lignes : 2 pages
    write("releve-classique", fx, classic(os.path.join(fx, "releve-classique.pdf"), s, e, 1250.40, ops))

    s, e = date(2026, 12, 15), date(2027, 1, 14)  # chevauche le changement d'année
    ops = gen_ops(rnd, s, e, 10)
    write("releve-janvier", fx, classic(os.path.join(fx, "releve-janvier.pdf"), s, e, -120.0, ops))

    s, e = date(2026, 11, 1), date(2026, 11, 30)
    ops = [(d, lab + (" " + extra if extra else ""), None, a) for d, lab, extra, a in gen_ops(rnd, s, e, 15)]
    write("releve-neobanque", fx, neobank(os.path.join(fx, "releve-neobanque.pdf"), s, e, 842.17, ops))

    # Exemples à essayer dans l'application
    import shutil
    shutil.copy(os.path.join(fx, "releve-classique.pdf"), os.path.join(samples, "releve-exemple.pdf"))
    print("ok")
