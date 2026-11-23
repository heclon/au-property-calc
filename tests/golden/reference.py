"""Independent reference calculation for the AU Tax module golden tests (dev-time only, not shipped).

Re-implements the draft's formulas with Decimal arithmetic and its OWN copy of the ATO figures, so a typo in the TypeScript engine or in the JSON tax tables
cannot hide. Run:  python3 tests/golden/reference.py > tests/golden/golden.json
Assumptions here must match engine/ (documented in every result's meta.assumptions).
"""
import json
from decimal import Decimal as D, getcontext, ROUND_HALF_UP

getcontext().prec = 50
C = D("0.01")


def q(x):
    return float(D(x).quantize(C, rounding=ROUND_HALF_UP))


# ---- ATO figures, typed independently of the JSON tables ----
RESIDENT = {
    "2025-26": [(0, 18200, 0, "0"), (18200, 45000, 0, "0.16"), (45000, 135000, 4288, "0.30"), (135000, 190000, 31288, "0.37"), (190000, None, 51638, "0.45")],
    "2026-27": [(0, 18200, 0, "0"), (18200, 45000, 0, "0.15"), (45000, 135000, 4020, "0.30"), (135000, 190000, 31020, "0.37"), (190000, None, 51370, "0.45")],
}
FOREIGN = [(0, 135000, 0, "0.30"), (135000, 190000, 40500, "0.37"), (190000, None, 60850, "0.45")]
MLS_SINGLE = {"2025-26": (101000, 118000, 158000), "2026-27": (105000, 123000, 164000)}
MLS_RATES = ("0.01", "0.0125", "0.015")

BUILDING_SHARE = {"house": D("0.40"), "townhouse": D("0.50"), "unit": D("0.60")}
DIV43_RATE = D("0.025")
DIV40_NEW_RATE = D("0.015")


def scale_tax(income, brackets):
    income = D(income)
    if income <= 0:
        return D(0)
    for lo, hi, base, rate in brackets:
        if income > lo and (hi is None or income <= hi):
            return D(base) + D(rate) * (income - D(lo))
    return D(0)


def mls(mls_income, tax_year, phi, foreign):
    if phi or foreign:
        return D(0)
    t1, t2, t3 = MLS_SINGLE[tax_year]
    mls_income = D(mls_income)
    rate = D(0)
    if mls_income > t3:
        rate = D(MLS_RATES[2])
    elif mls_income > t2:
        rate = D(MLS_RATES[1])
    elif mls_income > t1:
        rate = D(MLS_RATES[0])
    return rate * mls_income


def tax_total(taxable, tax_year, phi, foreign, mls_income):
    taxable = max(D(taxable), D(0))
    income_tax = scale_tax(taxable, FOREIGN if foreign else RESIDENT[tax_year])
    levy = D(0) if foreign else D("0.02") * taxable
    surcharge = mls(mls_income, tax_year, phi, foreign)
    return income_tax, levy, surcharge


def loan(amount, rate_pct, kind, years):
    amount, r = D(amount), D(rate_pct) / D(1200)
    if kind == "interest_only":
        i = amount * D(rate_pct) / D(100)
        return i, i
    n = years * 12
    pay = amount / n if r == 0 else amount * r / (1 - (1 + r) ** (-n))
    bal, interest = amount, D(0)
    for _ in range(12):
        m_int = bal * r
        interest += m_int
        bal -= pay - m_int
    return pay * 12, interest


def scenario(name, req):
    p, ln, ex, dep, owners, year = req["property"], req["loan"], req["expenses"], req["depreciation"], req["owners"], req["taxYear"]
    rent = D(p["weeklyRent"]) * D(p.get("occupancyWeeks", 50))
    fee = D(ex.get("propertyManagementFeePercent", 0)) / 100 * rent
    fixed = sum(D(ex.get(k, 0)) for k in ("councilRates", "waterRates", "strataFees", "landTax", "landlordInsurance", "repairsAndMaintenance"))
    opex = fee + fixed
    pay, interest = loan(ln["loanAmount"], ln["interestRate"], ln["loanType"], ln.get("loanTermYears", 30))
    if dep["useAutoEstimate"]:
        div43 = D(p["purchasePrice"]) * BUILDING_SHARE[p["propertyType"]] * DIV43_RATE if p["constructionYear"] >= 1988 else D(0)
        div40 = D(p["purchasePrice"]) * DIV40_NEW_RATE if p["isBrandNew"] else D(0)
    else:
        div40, div43 = D(dep["manualDiv40"]), D(dep["manualDiv43"])
    out = {"name": name, "request": req, "expected": {"owners": [], "property": {}, "combined": {}}}
    tot = dict(pre=D(0), pos=D(0), sav=D(0), atc=D(0))
    for o in owners:
        s = D(o["ownershipPercentage"]) / 100
        pre = (rent - opex - pay) * s
        pos = (rent - opex - interest - div40 - div43) * s
        income = D(o["annualTaxableIncome"])
        a = tax_total(income, year, o["hasPrivateHealthInsurance"], o["isForeignResident"], income)
        with_income = max(income + pos, D(0))
        addback = max(-pos, D(0))
        b = tax_total(with_income, year, o["hasPrivateHealthInsurance"], o["isForeignResident"], with_income + addback)
        saving = sum(a) - sum(b)
        atc = pre + saving
        out["expected"]["owners"].append({
            "ownerId": o["ownerId"], "preTaxCashFlow": q(pre), "netRentalPosition": q(pos),
            "taxWithout": {"incomeTax": q(a[0]), "medicareLevy": q(a[1]), "medicareLevySurcharge": q(a[2]), "total": q(sum(a))},
            "taxWith": {"incomeTax": q(b[0]), "medicareLevy": q(b[1]), "medicareLevySurcharge": q(b[2]), "total": q(sum(b))},
            "taxSaving": q(saving), "afterTaxCashFlowAnnual": q(atc), "afterTaxCashFlowWeekly": q(atc / 52),
        })
        tot["pre"] += pre; tot["pos"] += pos; tot["sav"] += saving; tot["atc"] += atc
    price = D(p["purchasePrice"])
    out["expected"]["property"] = {"grossAnnualRent": q(rent), "operatingExpenses": q(opex), "annualLoanPayments": q(pay), "annualLoanInterest": q(interest), "div40": q(div40), "div43": q(div43)}
    out["expected"]["combined"] = {
        "preTaxCashFlow": q(tot["pre"]), "netRentalPosition": q(tot["pos"]), "taxSaving": q(tot["sav"]),
        "afterTaxCashFlowAnnual": q(tot["atc"]), "afterTaxCashFlowWeekly": q(tot["atc"] / 52),
        "grossRentalYieldPercent": q(D(p["weeklyRent"]) * 52 / price * 100), "netRentalYieldPercent": q((rent - opex) / price * 100),
        "weeklyOutOfPocketCost": q(-tot["atc"] / 52),
    }
    return out


def owner(oid, name, pct, income, phi=False, foreign=False):
    return {"ownerId": oid, "name": name, "ownershipPercentage": pct, "annualTaxableIncome": income, "hasPrivateHealthInsurance": phi, "isForeignResident": foreign}


SYDNEY = {
    "property": {"purchasePrice": 850000, "propertyType": "unit", "isBrandNew": False, "constructionYear": 2005, "weeklyRent": 650},
    "loan": {"loanAmount": 680000, "interestRate": 6.2, "loanType": "principal_and_interest"},
    "expenses": {"propertyManagementFeePercent": 7.7, "councilRates": 1500, "waterRates": 900, "strataFees": 4800, "landlordInsurance": 700, "repairsAndMaintenance": 1200},
    "depreciation": {"useAutoEstimate": True},
}

scenarios = [
    scenario("sydney-couple-5050-2026-27", {**SYDNEY, "taxYear": "2026-27", "owners": [owner("a", "Alex", 50, 140000, phi=True), owner("b", "Sam", 50, 70000)]}),
    scenario("sydney-couple-5050-2025-26", {**SYDNEY, "taxYear": "2025-26", "owners": [owner("a", "Alex", 50, 140000, phi=True), owner("b", "Sam", 50, 70000)]}),
    scenario("new-townhouse-interest-only-tic-70-30", {
        "taxYear": "2026-27",
        "property": {"purchasePrice": 1200000, "propertyType": "townhouse", "isBrandNew": True, "constructionYear": 2025, "weeklyRent": 900, "occupancyWeeks": 51},
        "loan": {"loanAmount": 960000, "interestRate": 6.5, "loanType": "interest_only"},
        "expenses": {"propertyManagementFeePercent": 6.6, "councilRates": 2100, "waterRates": 1100, "landTax": 3200, "landlordInsurance": 900, "repairsAndMaintenance": 2000},
        "depreciation": {"useAutoEstimate": True},
        "owners": [owner("a", "Priya", 70, 200000, phi=True), owner("b", "Dev", 30, 50000)],
    }),
    scenario("foreign-resident-sole-owner-pi", {
        "taxYear": "2025-26",
        "property": {"purchasePrice": 700000, "propertyType": "house", "isBrandNew": False, "constructionYear": 1995, "weeklyRent": 560},
        "loan": {"loanAmount": 490000, "interestRate": 6.0, "loanType": "principal_and_interest", "loanTermYears": 25},
        "expenses": {"propertyManagementFeePercent": 7.7, "councilRates": 1800, "waterRates": 800, "landlordInsurance": 650, "repairsAndMaintenance": 1500},
        "depreciation": {"useAutoEstimate": True},
        "owners": [owner("a", "Chen", 100, 100000, foreign=True)],
    }),
    scenario("manual-depreciation-no-phi-mls-tier3", {
        "taxYear": "2026-27",
        "property": {"purchasePrice": 600000, "propertyType": "unit", "isBrandNew": False, "constructionYear": 1990, "weeklyRent": 480, "occupancyWeeks": 52},
        "loan": {"loanAmount": 480000, "interestRate": 6.8, "loanType": "principal_and_interest"},
        "expenses": {"propertyManagementFeePercent": 8.8, "strataFees": 3600, "councilRates": 1300, "landlordInsurance": 500},
        "depreciation": {"useAutoEstimate": False, "manualDiv40": 2500, "manualDiv43": 4000},
        "owners": [owner("a", "Lee", 100, 170000)],
    }),
]

print(json.dumps(scenarios, indent=2))
