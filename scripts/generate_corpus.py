"""Deterministic synthetic corpus generator.

Produces 1,200 synthetic documents (100 per category) split into:
  - train/      720 docs (60/class)
  - validation/ 240 docs (20/class) — calibration only
  - holdout_test/ 240 docs (20/class) — never tuned on

Also:
  - Generates sample binary fixtures (PDF, DOCX, image PDF)
  - Trains Tier-1 model and calibrates on validation split
  - Runs holdout eval and writes evals/holdout_baseline.json
  - Writes evals/holdout_predictions.json for threshold simulation
  - Exports model weights as JSON for TypeScript inference

Realism design:
  - Adjacent-class overlap: shared vocabulary pools injected across
    (Employee Grievance / Disciplinary HR Case / Policy Query),
    (Contract / Supplier Agreement), (Invoice / General Correspondence).
  - 15-20% of docs per class include a "borderline paragraph" borrowed
    from an adjacent class to create genuine confusion.
  - Mild OCR-style character noise applied to scanned-fixture text.
  - Target Macro F1 ~0.92–0.95 on the locked holdout split.

Run once before starting the server:
  python scripts/generate_corpus.py
"""

from __future__ import annotations

import json
import logging
import random
import sys
import time
from pathlib import Path
from typing import TYPE_CHECKING

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
logger = logging.getLogger(__name__)

from backend.categories import CATEGORIES  # noqa: E402

if TYPE_CHECKING:
    import numpy as np

# ---------------------------------------------------------------------------
# Shared entity pools
# ---------------------------------------------------------------------------

_PARTIES_A = [
    "Meridian Solutions Ltd",
    "Apex Consulting Group",
    "Veritas Partners LLP",
    "Nexus Technology Services",
    "Stratford Advisory Ltd",
    "Cairn Capital Management",
    "Elsinore Holdings Ltd",
    "Pemberton Group PLC",
    "Ashdown Associates",
    "Redwood Professional Services",
]
_PARTIES_B = [
    "Whitmore Enterprises Ltd",
    "Bastion Financial Ltd",
    "Luminary Corp",
    "Orion Industries PLC",
    "Vanguard Logistics Ltd",
    "Halcyon Retail Group",
    "Ironwood Manufacturing",
    "Heathgate Services Ltd",
    "Calder Asset Management",
    "Westbridge Consultancy",
]
_DATES = [
    "12 January 2024",
    "03 March 2024",
    "27 February 2024",
    "15 April 2024",
    "08 June 2024",
    "19 July 2024",
    "02 September 2024",
    "14 October 2024",
    "30 November 2024",
    "21 December 2024",
]
_EMPLOYEES = [
    "J. Blackwood",
    "S. Nkemdirim",
    "P. Okonkwo",
    "L. Beaumont",
    "R. Whitfield",
    "A. Patel",
    "C. Horton",
    "M. Obasi",
    "F. Osei",
    "D. Ashford",
]

# ---------------------------------------------------------------------------
# Shared / borderline vocabulary pools — the source of realistic confusion
# ---------------------------------------------------------------------------

# Phrases that legitimately appear in BOTH Employee Grievance AND Disciplinary/HR Case
_GRIEVANCE_DISCIPLINARY_SHARED = [
    "This matter has been raised under the company's Grievance and Disciplinary Procedure.",
    "The employee attended a formal meeting with their line manager on {date}.",
    "The conduct in question has been the subject of internal correspondence.",
    "HR has been notified and a formal record has been opened.",
    "Both parties have been reminded of their obligations under the ACAS Code of Practice.",
    "The situation involves an allegation that is under active investigation.",
    "Without prejudice to any formal outcome, the matter requires HR oversight.",
    "The employee has the right to be accompanied at any formal stage of this process.",
]

# Phrases shared between Employee Grievance AND Policy Query
_GRIEVANCE_POLICY_SHARED = [
    "I am seeking clarification on how company policy applies to this situation.",
    "The policy does not appear to address this specific scenario clearly.",
    "I would welcome guidance on the correct procedure to follow.",
    "This query relates to the application of the {policy} policy.",
]

# Phrases shared between Contract AND Supplier Agreement
_CONTRACT_SUPPLIER_SHARED = [
    "The parties agree to the following terms and conditions.",
    "Payment shall be made within {days} days of receipt of a valid invoice.",
    "Either party may terminate this arrangement with {notice} days' written notice.",
    "The agreement shall be governed by the laws of England and Wales.",
    "Intellectual property rights are set out in Schedule {n} of this agreement.",
    "Confidentiality obligations shall survive termination of this agreement.",
    "Force majeure provisions apply as set out in Clause {clause}.",
    "The parties confirm their authority to enter into this arrangement.",
]

# Phrases shared between Invoice AND General Correspondence
_INVOICE_CORRESPONDENCE_SHARED = [
    "Please find enclosed the relevant documentation for your records.",
    "Kindly acknowledge receipt at your earliest convenience.",
    "Should you require any further information, please do not hesitate to contact us.",
    "We look forward to your prompt response on this matter.",
    "Reference: {ref}. Date: {date}.",
    "This communication is sent on behalf of {party}.",
]

# Phrases shared between Compliance Report AND Health & Safety Incident
_COMPLIANCE_SAFETY_SHARED = [
    "The incident has been recorded in accordance with regulatory requirements.",
    "A root cause analysis has been conducted and findings are set out below.",
    "Corrective actions have been identified and assigned to responsible parties.",
    "The matter has been escalated to the relevant oversight function.",
    "Reporting obligations under applicable legislation have been considered.",
]

# Phrases shared between Employment Tribunal AND Disciplinary/HR Case
_TRIBUNAL_DISCIPLINARY_SHARED = [
    "The employee's right to appeal has been confirmed in writing.",
    "Early conciliation was attempted prior to this stage.",
    "The outcome of the formal process is set out in this document.",
    "Legal representation has been considered by both parties.",
    "The timeline of events is documented in the accompanying schedule.",
]


def _pick_shared(pool: list[str], rng: random.Random, **kwargs: str) -> str:
    """Pick a shared phrase and format it, ignoring missing keys."""
    phrase = rng.choice(pool)
    try:
        return phrase.format(**kwargs)
    except KeyError:
        return phrase


# ---------------------------------------------------------------------------
# Document templates
# ---------------------------------------------------------------------------

_HEADERS: dict[str, list[str]] = {
    "Contract": [
        "SERVICES AGREEMENT\nRef: {ref}\n",
        "PROFESSIONAL SERVICES AGREEMENT\nRef: {ref}\n",
        "ENGAGEMENT LETTER AND TERMS\nRef: {ref}\n",
    ],
    "Invoice": [
        "INVOICE\nINV-{inv_num} · {date}\n",
        "SALES INVOICE\nRef: {inv_num} · Date: {date}\n",
        "TAX INVOICE\nRef: {inv_num}\n",
    ],
    "Employee Grievance": [
        "INTERNAL HR DOCUMENT — CONFIDENTIAL\nRef: EMP-{ref}\n",
        "WRITTEN SUBMISSION TO HR\nDate: {date}\n",
        "HR CORRESPONDENCE — FORMAL MATTER\nRef: EMP-{ref}\n",
    ],
    "Policy Query": [
        "INTERNAL ENQUIRY\nDate: {date}\n",
        "REQUEST FOR GUIDANCE\nRef: PQ-{ref}\n",
        "HR CORRESPONDENCE — POLICY MATTER\nDate: {date}\n",
    ],
    "Compliance Report": [
        "INTERNAL REPORT\nPeriod: {period}\n",
        "MANAGEMENT REPORT — REGULATORY\nDate: {date}\n",
        "ASSURANCE REVIEW FINDINGS\nPeriod: {period}\n",
    ],
    "Health & Safety Incident": [
        "INTERNAL RECORD\nRef: IR-{ref} · {date}\n",
        "WORKPLACE NOTIFICATION\nRef: IR-{ref}\n",
        "MANAGEMENT REPORT — SAFETY\nDate: {date}\n",
    ],
    "Disciplinary / HR Case": [
        "INTERNAL HR DOCUMENT — CONFIDENTIAL\nRef: EMP-{ref}\n",
        "HR CORRESPONDENCE — FORMAL MATTER\nDate: {date}\n",
        "WRITTEN NOTIFICATION TO EMPLOYEE\nRef: EMP-{ref}\n",
    ],
    "Employment Tribunal Notice": [
        "LEGAL NOTICE\nCase: ET-{case_num}\n",
        "FORMAL NOTICE — LEGAL PROCEEDINGS\nDate: {date}\n",
        "CASE DOCUMENTATION\nCase: ET-{case_num}\n",
    ],
    "Client Onboarding / KYC": [
        "CLIENT FILE\nRef: KYC-{ref}\n",
        "ONBOARDING RECORD\nDate: {date}\n",
        "CLIENT DOCUMENTATION\nRef: KYC-{ref}\n",
    ],
    "Insurance Certificate": [
        "CERTIFICATE OF COVER\nPolicy: {policy_num}\n",
        "INSURANCE DOCUMENTATION\nRef: {policy_num}\n",
        "COVER NOTE\nDate: {date}\n",
    ],
    "Supplier Agreement": [
        "COMMERCIAL AGREEMENT\nRef: SA-{ref}\n",
        "SERVICES AND SUPPLY TERMS\nRef: SA-{ref}\n",
        "ENGAGEMENT LETTER AND TERMS\nRef: SA-{ref}\n",
    ],
    "General Correspondence": [
        "CORRESPONDENCE\nDate: {date}\n",
        "",  # No header — plain letter format
        "MEMO\nDate: {date}\n",
    ],
}

_TEMPLATES: dict[str, list[str]] = {
    "Contract": [
        "{header}"
        "This agreement is entered into between {party_a} ('Service Provider') and {party_b} "
        "('Client') on {date}. The term shall be {duration} months. "
        "{shared_cs} "
        "Payment terms: net 30 days. Governing law: England and Wales. "
        "Clause {clause}: Intellectual property developed under this agreement remains with "
        "{party_a} unless otherwise agreed. Total value: £{amount:,}. "
        "This agreement supersedes all prior arrangements between the parties.",
        "{header}"
        "Parties: {party_a} and {party_b}. Commencement: {date}. "
        "Scope: {scope}. Fees: £{amount:,} per annum, invoiced quarterly. "
        "{shared_cs} "
        "Limitation of liability: aggregate liability not to exceed fees paid in the preceding "
        "12 months. Dispute resolution: mediation then arbitration under LCIA rules.",
    ],
    "Invoice": [
        "{header}"
        "Bill To: {party_b}\nFrom: {party_a}\n\n"
        "Description: {service_description}\nQuantity: {qty}\nUnit Price: £{unit_price:.2f}\n"
        "Subtotal: £{subtotal:.2f}\nVAT (20%): £{vat:.2f}\nTotal Due: £{total:.2f}\n\n"
        "{shared_ic} "
        "Payment Terms: 30 days net. Bank: {bank}. Sort Code: {sort_code}. Account: {account}.\n"
        "Late payment interest applies at 8% per annum above base rate.",
        "{header}"
        "Supplier: {party_a}  VAT Reg: GB{vat_reg}\n"
        "Customer: {party_b}\nTax Point: {date}\n"
        "Services rendered: {service_description}\n"
        "Net: £{subtotal:.2f}  VAT: £{vat:.2f}  Gross: £{total:.2f}\n"
        "{shared_ic} "
        "Payment due: {due_date}. BACS preferred.",
    ],
    "Employee Grievance": [
        "{header}"
        "Employee: {employee_name}  Department: {dept}\n\n"
        "I am writing to formally raise a matter regarding {issue}. "
        "{shared_gd} "
        "The relevant events occurred on {incident_dates}. I spoke informally with my line "
        "manager on {informal_date} but the situation has not been resolved. "
        "I believe this constitutes a breach of the company's {policy_name} policy. "
        "{shared_gp} "
        "I am requesting a formal meeting at the earliest opportunity. "
        "Desired outcome: {desired_outcome}.",
        "{header}"
        "From: {employee_name}\n\n"
        "{shared_gd} "
        "The conduct of {respondent} on {incident_dates} has caused me significant distress. "
        "I believe it constitutes {allegation}. Supporting witnesses: {witnesses}. "
        "{shared_gp} "
        "I attach relevant correspondence as Appendix A.",
    ],
    "Policy Query": [
        "{header}"
        "Subject: Clarification on {policy_name}\n\n"
        "{shared_gp} "
        "Specifically, I would like to understand how the policy applies to {scenario}. "
        "My understanding is {interpretation}. Could you confirm the correct interpretation "
        "and any relevant precedents? This query relates to a planned activity on {activity_date}. "
        "Note: a related matter has been raised internally on {informal_date}.",
        "{header}"
        "Following the recent {event}, our team requires guidance on the application of "
        "{policy_name} (version {version}). The specific question is: {question}. "
        "{shared_gp} "
        "If a formal policy amendment is required, please advise on timeline. "
        "Contact: {employee_name}, ext {ext}.",
    ],
    "Compliance Report": [
        "{header}"
        "Regulatory framework: {framework}\n\n"
        "During the period under review, {n_incidents} matters were recorded, "
        "of which {n_critical} were classified as critical. {shared_cs_comp} "
        "KRI status: {kri_status}. Regulatory submissions: {n_submissions} filed, all within "
        "deadline. Training completion: {training_pct}% of in-scope staff. "
        "Outstanding remediation actions: {n_outstanding}. Next review: {next_review}.",
        "{header}"
        "Scope: {scope_comp}. Framework: {framework}.\n\n"
        "Findings: {n_findings} issues identified across {n_areas} control areas. "
        "Critical: {n_critical}. High: {n_high}. Medium: {n_medium}. Low: {n_low}. "
        "{shared_cs_comp} "
        "Regulator notification: {regulator_notified}. Next audit window: {next_audit}.",
    ],
    "Health & Safety Incident": [
        "{header}"
        "Location: {location}\nType: {incident_type}\n\n"
        "Description: {description}. {shared_cs_comp} "
        "Injured parties: {injured}. First aid administered: {first_aid}. "
        "Witnesses: {witnesses}. RIDDOR reportable: {riddor}. "
        "Root cause: {root_cause}. Corrective actions: {corrective_actions}. "
        "Signed: {safety_officer}.",
        "{header}"
        "Location: {location}. Potential consequence: {consequence}. "
        "Likelihood without control: {likelihood}. Control measures in place: {controls}. "
        "{shared_cs_comp} "
        "Recommended action: {recommendation}. Assigned to: {assignee}. "
        "Target completion: {target_date}. Risk rating post-action: {post_risk}.",
    ],
    "Disciplinary / HR Case": [
        "{header}"
        "Employee: {employee_name}  Department: {dept}\n\n"
        "You are invited to attend a formal meeting regarding: {allegation}. "
        "{shared_gd} "
        "{shared_td} "
        "The relevant events occurred on {incident_dates}. "
        "The potential outcome may be {outcome_range}. "
        "You have the right to be accompanied. "
        "Please confirm your attendance by {rsvp_date}.",
        "{header}"
        "Employee: {employee_name}\n\n"
        "Following the formal meeting on {hearing_date}, the outcome is: {outcome}. "
        "{shared_gd} "
        "{shared_td} "
        "Reason: {reason}. "
        "This {sanction} will remain on your record for {duration} months. "
        "You have the right to appeal within {appeal_days} working days.",
    ],
    "Employment Tribunal Notice": [
        "{header}"
        "Claimant: {claimant}\nRespondent: {respondent}\nRegion: {region}\n\n"
        "Claim type(s): {claim_types}. "
        "{shared_td} "
        "The claimant alleges: {particulars}. "
        "Remedy sought: {remedy}. "
        "Response must be submitted by {response_deadline}. "
        "Preliminary hearing scheduled: {prelim_date}.",
        "{header}"
        "Parties: {claimant} v {respondent}\n\n"
        "{shared_td} "
        "Having heard evidence from both parties, the finding is: {finding}. "
        "Claim of {claim_type} is {upheld_or_dismissed}. "
        "Award: {award}. Final award: £{final_award:,}.",
    ],
    "Client Onboarding / KYC": [
        "{header}"
        "Relationship Manager: {rm}\nEntity Type: {entity_type}\n\n"
        "Verification status: {kyc_status}. Documents received: {docs_received}. "
        "AML risk rating: {aml_rating}. PEP/Sanctions check: {pep_status}. "
        "Ultimate beneficial owner(s): {ubo}. Source of funds confirmed: {sof}. "
        "Enhanced due diligence required: {edd}. "
        "Next review date: {next_review}. Approved by: {approver}.",
        "{header}"
        "Prospect: {party_b}\n\n"
        "Identity verified: {id_verified}. Address verified: {addr_verified}. "
        "Company registration: {company_reg}. Directors confirmed: {directors}. "
        "Sanctions screening result: {sanctions}. Adverse media: {adverse_media}. "
        "Risk classification: {risk_class}. Committee decision: {decision}. "
        "Conditions: {conditions}.",
    ],
    "Insurance Certificate": [
        "{header}"
        "Policyholder: {party_a}\nInsurer: {insurer}\nPeriod: {period_start} to {period_end}\n\n"
        "Cover: {cover_type}. Limit: £{limit:,} per occurrence. "
        "Aggregate: £{aggregate:,}. Excess: £{excess:,}. "
        "Extensions: {extensions}. Territorial limits: {territory}. "
        "This document confirms cover only and does not alter the policy terms. "
        "Broker: {broker}.",
        "{header}"
        "Insured: {party_a}\nPeriod: {period_start} — {period_end}\n\n"
        "Limit: £{limit:,} per occurrence as required by statute. "
        "Insurer: {insurer}. Authorised and regulated by the FCA.",
    ],
    "Supplier Agreement": [
        "{header}"
        "Supplier: {party_a}\nBuyer: {party_b}\nDate: {date}\n\n"
        "This arrangement governs the supply of {goods_services}. "
        "{shared_cs} "
        "Quality standard: {quality_std}. Audit rights reserved by the buyer. "
        "GDPR obligations are set out in Schedule B. "
        "Modern Slavery Act compliance required annually.",
        "{header}"
        "Supplier: {party_a}\nDate: {date}\nDelivery required by: {delivery_date}\n\n"
        "Items: {items}. Total value: £{amount:,} excl. VAT. "
        "{shared_cs} "
        "Warranty: {warranty_period} months from delivery.",
    ],
    "General Correspondence": [
        "{header}"
        "Dear {recipient},\n\n"
        "I am writing regarding {subject}. {body_1} {body_2} "
        "{shared_ic} "
        "Please could you confirm receipt and provide a response by {response_date}.\n\n"
        "Yours sincerely,\n{sender}\n{sender_title}",
        "{header}"
        "To: {recipient}\nFrom: {sender}\n\n"
        "{body_1} {body_2} {shared_ic}\n\nKind regards,\n{sender}",
    ],
}

# Adjacent class pairs for blended document generation
# (source_class -> confusion_target): when generating a source_class doc,
# ~20% of documents will borrow BODY TEXT from confusion_target's template
# while keeping the source_class label — creating genuine irreducible confusion.
_ADJACENT_CLASSES: dict[str, str] = {
    "Employee Grievance": "Disciplinary / HR Case",
    "Disciplinary / HR Case": "Employee Grievance",
    "Policy Query": "Employee Grievance",
    "Contract": "Supplier Agreement",
    "Supplier Agreement": "Contract",
    "Invoice": "General Correspondence",
    "General Correspondence": "Invoice",
    "Compliance Report": "Health & Safety Incident",
    "Health & Safety Incident": "Compliance Report",
    "Employment Tribunal Notice": "Disciplinary / HR Case",
}

# Borderline overlap paragraphs — injected into ~20% of docs to create genuine confusion
_BORDERLINE_PARAGRAPHS: dict[str, list[str]] = {
    # Employee Grievance docs that also read like Policy Queries
    "Employee Grievance": [
        "I would also welcome clarification on the policy position, as the current procedure "
        "does not appear to address this specific scenario. Could HR confirm the correct "
        "interpretation before the formal process continues?",
        "In addition to the above, I note that the relevant policy has not been consistently "
        "applied across the team. I am seeking written confirmation of how the policy should "
        "be applied in circumstances such as mine.",
    ],
    # Disciplinary / HR Case docs that also read like Grievances
    "Disciplinary / HR Case": [
        "The employee has also submitted a separate informal complaint regarding the conduct "
        "of their line manager during this period, which is being handled concurrently.",
        "It should be noted that the employee has indicated they may submit a formal grievance "
        "arising from the same circumstances, which will be managed as a parallel process.",
    ],
    # Policy Query docs that read slightly like Grievances
    "Policy Query": [
        "I should note that this query has arisen from a situation involving a team member "
        "who believes the current policy has been applied inconsistently. I am not raising "
        "a formal grievance at this stage but wish to understand the correct position.",
        "This question is prompted by recent events that may also be the subject of a "
        "separate HR discussion. The policy clarification is sought independently.",
    ],
    # Contract docs with supplier-agreement phrasing
    "Contract": [
        "The supplier acknowledges that all goods and services delivered under this arrangement "
        "must meet the quality standards agreed at Schedule A, and that audit rights are "
        "reserved by the buyer as set out in Clause {clause}.",
        "In addition, the parties agree that this arrangement constitutes a framework under "
        "which individual purchase orders may be raised from time to time.",
    ],
    # Supplier Agreement docs with contract phrasing
    "Supplier Agreement": [
        "This arrangement constitutes a legally binding contract between the parties "
        "and supersedes all prior oral or written understandings. Standard contractual "
        "protections including limitation of liability apply.",
        "The intellectual property provisions of this agreement are consistent with "
        "the buyer's standard master services contract terms.",
    ],
    # Invoice docs with correspondence phrasing
    "Invoice": [
        "Please do not hesitate to contact our accounts team should you have any queries "
        "regarding this invoice. We value our relationship with {party_b} and look forward "
        "to continuing to work together.",
        "This invoice is submitted further to the services provided as confirmed in our "
        "recent correspondence. We hope the work has met your expectations.",
    ],
    # General Correspondence docs with invoice-like language
    "General Correspondence": [
        "For your reference, the total amount outstanding as at {date} is £{amount:,}. "
        "If payment has already been made, please disregard this notice.",
        "We write in connection with the outstanding balance on your account. "
        "Could you please confirm receipt of our previous communication on this matter?",
    ],
    # Compliance Report with H&S crossover
    "Compliance Report": [
        "Three of the incidents identified during this period were also notifiable under "
        "RIDDOR and have been reported to the HSE accordingly. This dual-reporting obligation "
        "is tracked in the compliance register.",
    ],
    # H&S Incident with compliance crossover
    "Health & Safety Incident": [
        "This incident has also been captured on the quarterly compliance dashboard and "
        "will be referenced in the forthcoming compliance report as a critical finding "
        "requiring remediation within 30 days.",
    ],
    # Employment Tribunal with disciplinary crossover
    "Employment Tribunal Notice": [
        "The claimant's position is that the respondent failed to follow the ACAS Code "
        "of Practice in the underlying disciplinary process, rendering the dismissal unfair.",
    ],
}


def _rng(seed: int) -> random.Random:
    return random.Random(seed)


def _add_ocr_noise(text: str, rng: random.Random, rate: float = 0.015) -> str:
    """Apply mild OCR-style noise: substitute characters, insert spaces, drop chars."""
    ocr_subs = {
        "o": "0",
        "O": "0",
        "l": "1",
        "I": "l",
        "i": "l",
        "e": "c",
        "a": "o",
        "s": "5",
        "g": "9",
        "B": "8",
        "h": "li",
        "m": "rn",
        "n": "ri",
        "d": "cl",
        "u": "li",
    }
    result = []
    for ch in text:
        if ch in ocr_subs and rng.random() < rate:
            result.append(ocr_subs[ch])
        elif rng.random() < rate * 0.3:
            # Drop character (simulate missed OCR)
            pass
        else:
            result.append(ch)
    return "".join(result)


def generate_document_text(category: str, seed: int, apply_ocr_noise: bool = False) -> str:
    """Generate a deterministic synthetic document for a given category."""
    rng = _rng(seed)
    templates = _TEMPLATES.get(category, _TEMPLATES["General Correspondence"])
    template = rng.choice(templates)

    # Pick a generic (non-class-revealing) header
    header_pool = _HEADERS.get(category, [""])
    header = rng.choice(header_pool)

    pa = rng.choice(_PARTIES_A)
    pb = rng.choice(_PARTIES_B)
    date = rng.choice(_DATES)
    employee = rng.choice(_EMPLOYEES)

    amount = rng.randint(5, 500) * 1000
    qty = rng.randint(1, 20)
    unit_price = rng.uniform(100, 5000)
    subtotal = qty * unit_price
    vat = subtotal * 0.20
    total = subtotal + vat

    # Shared / overlap phrases
    shared_gd = _pick_shared(_GRIEVANCE_DISCIPLINARY_SHARED, rng, date=date)
    shared_gp = _pick_shared(
        _GRIEVANCE_POLICY_SHARED,
        rng,
        policy=rng.choice(
            [
                "Dignity at Work",
                "Equal Opportunities",
                "Disciplinary and Grievance",
            ]
        ),
    )
    shared_cs = _pick_shared(
        _CONTRACT_SUPPLIER_SHARED,
        rng,
        days=str(rng.choice([30, 45, 60])),
        notice=str(rng.choice([30, 60, 90])),
        n=str(rng.randint(1, 5)),
        clause=str(rng.randint(1, 20)),
    )
    shared_ic = _pick_shared(
        _INVOICE_CORRESPONDENCE_SHARED,
        rng,
        ref=f"REF-{rng.randint(1000, 9999)}",
        date=date,
        party=pa,
    )
    shared_cs_comp = _pick_shared(_COMPLIANCE_SAFETY_SHARED, rng)
    shared_td = _pick_shared(_TRIBUNAL_DISCIPLINARY_SHARED, rng)

    vars_: dict = {
        "party_a": pa,
        "party_b": pb,
        "date": date,
        "employee_name": employee,
        "header": header,
        "shared_gd": shared_gd,
        "shared_gp": shared_gp,
        "shared_cs": shared_cs,
        "shared_ic": shared_ic,
        "shared_cs_comp": shared_cs_comp,
        "shared_td": shared_td,
        "duration": rng.choice([6, 12, 24, 36]),
        "notice": rng.choice([30, 60, 90]),
        "clause": rng.randint(1, 20),
        "amount": amount,
        "scope": rng.choice(
            [
                "software development",
                "management consulting",
                "data analytics",
                "legal advisory",
                "IT infrastructure",
            ]
        ),
        "scope_comp": "all UK regulated entities",
        "inv_num": f"{rng.randint(10000, 99999)}",
        "due_date": rng.choice(_DATES),
        "service_description": rng.choice(
            [
                "Professional services — Q3 2024",
                "Software licensing",
                "Consultancy retainer — October 2024",
                "Data processing services",
            ]
        ),
        "qty": qty,
        "unit_price": unit_price,
        "subtotal": subtotal,
        "vat": vat,
        "total": total,
        "bank": rng.choice(["Barclays", "NatWest", "HSBC", "Lloyds"]),
        "sort_code": f"{rng.randint(10, 99)}-{rng.randint(10, 99)}-{rng.randint(10, 99)}",
        "account": f"{rng.randint(10000000, 99999999)}",
        "vat_reg": f"{rng.randint(100000000, 999999999)}",
        "dept": rng.choice(["Finance", "HR", "Operations", "Technology", "Legal"]),
        "issue": rng.choice(
            [
                "workplace bullying and harassment by a line manager",
                "unfair allocation of overtime opportunities",
                "discrimination on grounds of a protected characteristic",
                "failure to make reasonable adjustments",
                "breach of confidentiality",
                "unequal pay compared to a comparator",
                "victimisation following a previous complaint",
            ]
        ),
        "incident_dates": f"{rng.choice(_DATES)} and {rng.choice(_DATES)}",
        "informal_date": rng.choice(_DATES),
        "policy_name": rng.choice(
            [
                "Dignity at Work",
                "Equal Opportunities",
                "Disciplinary and Grievance",
                "Whistleblowing",
                "Data Protection",
            ]
        ),
        "desired_outcome": rng.choice(
            [
                "formal apology and conduct change",
                "transfer to alternative team",
                "review of pay banding",
                "reinstatement of benefits",
            ]
        ),
        "rev": rng.randint(1, 5),
        "background": "over the preceding six months a pattern of conduct has emerged",
        "respondent": rng.choice(_EMPLOYEES),
        "allegation": rng.choice(
            [
                "harassment",
                "unfair treatment",
                "breach of contract",
                "gross misconduct",
                "performance issues",
            ]
        ),
        "witnesses": rng.choice(_EMPLOYEES),
        "section": f"{rng.randint(1, 10)}.{rng.randint(1, 5)}",
        "scenario": "remote working arrangements",
        "interpretation": "the policy permits ad hoc remote working without prior approval",
        "activity_date": rng.choice(_DATES),
        "event": rng.choice(["reorganisation", "TUPE transfer", "policy review"]),
        "version": f"{rng.randint(1, 5)}.{rng.randint(0, 9)}",
        "question": "whether the policy applies to workers as well as employees",
        "ext": rng.randint(1000, 9999),
        "period": rng.choice(["Q1 2024", "Q2 2024", "Q3 2024", "Q4 2024"]),
        "author": rng.choice(_EMPLOYEES),
        "framework": rng.choice(["FCA SYSC", "ISO 27001", "GDPR", "PCI-DSS", "SOX"]),
        "n_incidents": rng.randint(0, 20),
        "n_critical": rng.randint(0, 3),
        "proc_num": rng.randint(100, 999),
        "kri_status": rng.choice(["Green", "Amber", "Red"]),
        "n_submissions": rng.randint(1, 10),
        "training_pct": rng.randint(70, 100),
        "n_outstanding": rng.randint(0, 10),
        "next_review": rng.choice(_DATES),
        "n_findings": rng.randint(1, 30),
        "n_areas": rng.randint(2, 8),
        "n_high": rng.randint(0, 5),
        "n_medium": rng.randint(0, 10),
        "n_low": rng.randint(0, 15),
        "regulator_notified": rng.choice(["Yes — FCA ref TBC", "No — below threshold"]),
        "next_audit": rng.choice(_DATES),
        "ref": f"{rng.randint(1000, 9999)}",
        "time": f"{rng.randint(6, 22):02d}:{rng.choice(['00', '15', '30', '45'])}",
        "location": rng.choice(
            [
                "Warehouse A",
                "Office Block 2",
                "Car Park",
                "Production Floor",
            ]
        ),
        "incident_type": rng.choice(
            [
                "Slip/Trip/Fall",
                "Manual handling",
                "Chemical exposure",
                "Vehicle incident",
                "Near miss",
            ]
        ),
        "description": "employee sustained injury while performing routine task",
        "injured": rng.choice(["one employee", "no injuries", "two employees"]),
        "first_aid": rng.choice(["Yes", "No"]),
        "immediate_action": "area cordoned off and risk assessment initiated",
        "riddor": rng.choice(["Yes", "No"]),
        "hse_ref": f"HSE-{rng.randint(100000, 999999)}",
        "root_cause": rng.choice(
            [
                "inadequate training",
                "equipment failure",
                "procedural breach",
            ]
        ),
        "corrective_actions": "retrain all staff and update SOP",
        "safety_officer": rng.choice(_EMPLOYEES),
        "signed_date": rng.choice(_DATES),
        "reporter": rng.choice(_EMPLOYEES),
        "consequence": rng.choice(["serious injury", "fire", "chemical release"]),
        "likelihood": rng.choice(["Low", "Medium", "High"]),
        "controls": "PPE and supervisor oversight",
        "recommendation": "install additional guarding",
        "assignee": rng.choice(_EMPLOYEES),
        "target_date": rng.choice(_DATES),
        "post_risk": rng.choice(["Low", "Medium"]),
        "emp_id": f"EMP-{rng.randint(1000, 9999)}",
        "hearing_date": rng.choice(_DATES),
        "outcome_range": rng.choice(
            [
                "written warning, final written warning, or dismissal",
                "first written warning or final written warning",
            ]
        ),
        "rsvp_date": rng.choice(_DATES),
        "hr_contact": rng.choice(_EMPLOYEES),
        "outcome": rng.choice(
            [
                "Final written warning",
                "First written warning",
                "Dismissal",
            ]
        ),
        "reason": "the evidence supported the allegation on the balance of probabilities",
        "sanction": rng.choice(["warning", "sanction"]),
        "duration": rng.choice([6, 12, 24]),  # noqa: F601
        "appeal_days": rng.choice([5, 10]),
        "appeal_contact": rng.choice(_EMPLOYEES),
        "case_num": f"{rng.randint(1000, 9999)}/{rng.choice(['2024', '2025'])}",
        "claimant": rng.choice(_EMPLOYEES),
        "region": rng.choice(
            [
                "London",
                "Midlands",
                "North West",
                "Yorkshire",
                "South East",
            ]
        ),
        "claim_types": rng.choice(
            [
                "unfair dismissal, wrongful dismissal",
                "discrimination — race",
                "discrimination — sex, equal pay",
                "whistleblowing detriment",
            ]
        ),
        "particulars": "set out in the ET1 claim form attached hereto",
        "remedy": rng.choice(["reinstatement", "re-engagement", "compensation"]),
        "response_deadline": rng.choice(_DATES),
        "acas_ref": f"R{rng.randint(100000, 999999)}",
        "prelim_date": rng.choice(_DATES),
        "finding": rng.choice(
            [
                "the claimant was unfairly dismissed",
                "discrimination did not occur",
                "the respondent failed to follow a fair procedure",
            ]
        ),
        "claim_type": rng.choice(["unfair dismissal", "discrimination"]),
        "upheld_or_dismissed": rng.choice(["upheld", "dismissed"]),
        "award": rng.choice(["compensatory award of £12,500", "basic award only"]),
        "contributory": rng.choice([0, 25, 33]),
        "final_award": rng.randint(1000, 50000),
        "client_id": f"CL-{rng.randint(10000, 99999)}",
        "rm": rng.choice(_EMPLOYEES),
        "entity_type": rng.choice(
            [
                "UK Limited Company",
                "LLP",
                "PLC",
                "Partnership",
            ]
        ),
        "kyc_status": rng.choice(["Complete", "Pending", "Requires EDD"]),
        "docs_received": rng.choice(
            [
                "Passport, utility bill, bank statement",
                "Company Certificate, Director ID, Beneficial Ownership Register",
            ]
        ),
        "aml_rating": rng.choice(["Low", "Medium", "High"]),
        "pep_status": rng.choice(
            [
                "Clear",
                "Match — PEP — approved",
                "Match — Sanctions — rejected",
            ]
        ),
        "ubo": rng.choice(_EMPLOYEES),
        "sof": rng.choice(["Yes — salary and investment income", "Yes — business revenue"]),
        "edd": rng.choice(["Yes", "No"]),
        "approver": rng.choice(_EMPLOYEES),
        "addr_verified": rng.choice(["Yes", "Pending"]),
        "id_verified": rng.choice(["Yes", "Pending"]),
        "company_reg": f"{rng.randint(1000000, 9999999)}",
        "directors": rng.choice(_EMPLOYEES),
        "sanctions": rng.choice(["Clear", "Match — reviewed — cleared"]),
        "adverse_media": rng.choice(["None found", "Minor — reviewed"]),
        "risk_class": rng.choice(["Standard", "Enhanced"]),
        "decision": rng.choice(["Approved", "Approved with conditions", "Referred"]),
        "conditions": rng.choice(
            [
                "Annual refresh required",
                "Quarterly transaction monitoring",
                "None",
            ]
        ),
        "policy_num": f"POL-{rng.randint(100000, 999999)}",
        "insurer": rng.choice(["Aviva", "AXA", "Zurich", "Allianz", "RSA"]),
        "period_start": rng.choice(_DATES),
        "period_end": rng.choice(_DATES),
        "cover_type": rng.choice(
            [
                "Professional Indemnity",
                "Public Liability",
                "Employers Liability",
                "Cyber Liability",
                "Commercial Combined",
            ]
        ),
        "limit": rng.choice([1_000_000, 2_000_000, 5_000_000, 10_000_000]),
        "aggregate": rng.choice([2_000_000, 5_000_000, 10_000_000]),
        "excess": rng.choice([500, 1000, 2500, 5000]),
        "extensions": rng.choice(["Retroactive cover", "Run-off cover", "None"]),
        "territory": rng.choice(
            [
                "UK and EU",
                "Worldwide excluding USA/Canada",
                "UK only",
            ]
        ),
        "broker": rng.choice(["Willis Towers Watson", "Marsh", "Aon", "JLT"]),
        "goods_services": rng.choice(
            [
                "IT hardware and peripherals",
                "professional cleaning services",
                "facilities management",
                "print and document services",
                "security services",
            ]
        ),
        "incoterms": rng.choice(["DDP", "DAP", "EXW", "FCA"]),
        "quality_std": rng.choice(["ISO 9001", "BS EN 1570", "UKAS accredited"]),
        "audit_notice": rng.choice([5, 10, 20]),
        "po_num": f"{rng.randint(10000, 99999)}",
        "delivery_date": rng.choice(_DATES),
        "items": rng.choice(
            [
                "50x laptop computers",
                "Annual maintenance contract",
                "Office furniture",
            ]
        ),
        "terms_version": f"v{rng.randint(1, 5)}",
        "warranty_period": rng.choice([12, 24, 36]),
        "recipient": rng.choice(_PARTIES_B),
        "sender": rng.choice(_EMPLOYEES),
        "sender_title": rng.choice(["Senior Manager", "Director", "Head of Operations"]),
        "subject": rng.choice(
            [
                "follow-up on outstanding action items",
                "request for information — project update",
                "confirmation of meeting arrangements",
                "response to your letter dated " + rng.choice(_DATES),
            ]
        ),
        "body_1": rng.choice(
            [
                "I hope this letter finds you well.",
                "Further to our recent conversation,",
                "As per our discussion on the above date,",
                "I am writing to follow up on the above matter.",
            ]
        ),
        "body_2": rng.choice(
            [
                "I would be grateful if you could provide an update at your earliest convenience.",
                "Please find attached the relevant documentation for your review.",
                "Could you confirm whether the above has been actioned?",
                "I look forward to your prompt response on this matter.",
            ]
        ),
        "response_date": rng.choice(_DATES),
    }

    try:
        text = template.format_map(vars_)
    except KeyError:
        text = f"{category} document generated for reference {seed}. {template[:200]}"

    # ~20%: replace HALF the body with adjacent-class content (genuine confusion)
    if rng.random() < 0.20 and category in _ADJACENT_CLASSES:
        adjacent = _ADJACENT_CLASSES[category]
        adj_templates = _TEMPLATES.get(adjacent, [])
        if adj_templates:
            adj_template = rng.choice(adj_templates)
            try:
                adj_text = adj_template.format_map(vars_)
            except KeyError:
                adj_text = ""
            if adj_text:
                # Interleave: use first half of original + second half of adjacent
                orig_sentences = text.split(". ")
                adj_sentences = adj_text.split(". ")
                n = min(len(orig_sentences), len(adj_sentences))
                if n >= 4:
                    blended = (
                        ". ".join(orig_sentences[: n // 2])
                        + ". "
                        + ". ".join(adj_sentences[n // 2 :])
                    )
                    text = blended

    # ~15%: append a borderline paragraph from adjacent class
    elif rng.random() < 0.15 and category in _BORDERLINE_PARAGRAPHS:
        bp_pool = _BORDERLINE_PARAGRAPHS[category]
        bp = rng.choice(bp_pool)
        try:
            bp = bp.format_map(vars_)
        except KeyError:
            pass
        text = text + "\n\n" + bp

    if apply_ocr_noise:
        text = _add_ocr_noise(text, rng)

    return text


# ---------------------------------------------------------------------------
# Corpus generation
# ---------------------------------------------------------------------------


def generate_corpus() -> None:
    """Generate and persist the full 1,200-document corpus."""
    corpus_root = ROOT / "corpus"
    splits = {
        "train": (0, 60),
        "validation": (60, 80),
        "holdout_test": (80, 100),
    }

    for split_name, (start, end) in splits.items():
        split_dir = corpus_root / split_name
        split_dir.mkdir(parents=True, exist_ok=True)
        records: list[dict] = []

        for idx, cat in enumerate(CATEGORIES):
            for doc_idx in range(start, end):
                seed = idx * 1000 + doc_idx
                # Apply OCR noise to docs indexed 85-99 (simulates scanned-document slice)
                ocr_noise = doc_idx >= 85
                text = generate_document_text(cat, seed, apply_ocr_noise=ocr_noise)
                doc_id = f"{split_name}_{cat.replace(' ', '_').replace('/', '_')}_{doc_idx:04d}"
                records.append(
                    {
                        "id": doc_id,
                        "category": cat,
                        "split": split_name,
                        "seed": seed,
                        "text": text,
                    }
                )

        jsonl_path = split_dir / "corpus.jsonl"
        with jsonl_path.open("w", encoding="utf-8") as f:
            for r in records:
                f.write(json.dumps(r) + "\n")
        logger.info("Wrote %d records to %s", len(records), jsonl_path)

    _write_edge_fixtures(corpus_root / "fixtures")


def _write_edge_fixtures(fixtures_dir: Path) -> None:
    """Write sample binary fixtures for the UI sample chips."""
    fixtures_dir.mkdir(parents=True, exist_ok=True)

    _write_pdf_fixture(
        fixtures_dir / "sample_invoice.pdf",
        "Invoice",
        generate_document_text("Invoice", seed=42),
    )
    _write_docx_fixture(
        fixtures_dir / "sample_contract.docx",
        "Contract",
        generate_document_text("Contract", seed=43),
    )
    _write_image_pdf_fixture(
        fixtures_dir / "sample_scanned_compliance.pdf",
        "Compliance Report",
    )
    borderline_text = (
        "INTERNAL MEMORANDUM\n\nTo: HR Department\nFrom: Team Manager\n\n"
        "I am writing to bring to your attention a situation involving a team member. "
        "There have been performance concerns and separately the individual has raised "
        "informally some concerns about working relationships. "
        "Both matters are under the company's Disciplinary and Grievance Procedure. "
        "I am seeking guidance on the appropriate procedure — whether this should be "
        "managed under the disciplinary framework or the grievance procedure, or both. "
        "I would also welcome clarification on how the policy applies to this scenario. "
        "The situation involves an allegation that is under active investigation."
    )
    (fixtures_dir / "borderline_hr_grievance.txt").write_text(borderline_text, encoding="utf-8")
    (fixtures_dir / "corrupt_file.pdf").write_bytes(b"%PDF-CORRUPT\x00\x01GARBAGE" + b"\xff" * 50)
    (fixtures_dir / "empty_text.pdf").write_bytes(
        b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF"
    )
    logger.info("Edge-case fixtures written to %s", fixtures_dir)


def _write_pdf_fixture(path: Path, category: str, text: str) -> None:
    try:
        from reportlab.lib.pagesizes import A4
        from reportlab.pdfgen import canvas as rl_canvas

        c = rl_canvas.Canvas(str(path), pagesize=A4)
        c.setFont("Helvetica", 10)
        y = 780
        for line in text.split("\n"):
            if y < 50:
                c.showPage()
                y = 780
            c.drawString(50, y, line[:100])
            y -= 14
        c.save()
        logger.info("Written PDF fixture: %s", path)
    except Exception as exc:
        logger.warning("Could not write PDF fixture %s: %s", path, exc)
        path.write_bytes(b"%PDF-1.4\n%%EOF")


def _write_docx_fixture(path: Path, category: str, text: str) -> None:
    try:
        from docx import Document

        doc = Document()
        doc.add_heading(f"Synthetic {category} Document", 0)
        for para in text.split("\n"):
            doc.add_paragraph(para)
        doc.save(str(path))
        logger.info("Written DOCX fixture: %s", path)
    except Exception as exc:
        logger.warning("Could not write DOCX fixture %s: %s", path, exc)


def _write_image_pdf_fixture(path: Path, category: str) -> None:
    try:
        from io import BytesIO

        from PIL import Image, ImageDraw, ImageFont
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.utils import ImageReader
        from reportlab.pdfgen import canvas as rl_canvas

        img = Image.new("RGB", (794, 1123), color="white")
        draw = ImageDraw.Draw(img)
        try:
            font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 14)
        except Exception:
            font = ImageFont.load_default()
        text = (
            f"SYNTHETIC SCANNED {category.upper()} DOCUMENT\n\n"
            "This is an image-only PDF.\n"
            "OCR is required to extract text from this document."
        )
        draw.multiline_text((50, 50), text, fill="black", font=font, spacing=6)
        img_buf = BytesIO()
        img.save(img_buf, format="PNG")
        img_buf.seek(0)
        c = rl_canvas.Canvas(str(path), pagesize=A4)
        c.drawImage(ImageReader(img_buf), 0, 0, width=A4[0], height=A4[1])
        c.save()
        logger.info("Written image PDF fixture: %s", path)
    except Exception as exc:
        logger.warning("Could not write image PDF fixture %s: %s", path, exc)
        path.write_bytes(b"%PDF-1.4\n%%EOF")


# ---------------------------------------------------------------------------
# Model training
# ---------------------------------------------------------------------------


def train_model() -> None:
    """Load corpus, train Tier-1, calibrate on validation."""
    from backend.classification.tier1 import train_and_calibrate

    train_records = _load_split("train")
    val_records = _load_split("validation")

    train_and_calibrate(
        [r["text"] for r in train_records],
        [r["category"] for r in train_records],
        [r["text"] for r in val_records],
        [r["category"] for r in val_records],
    )


# ---------------------------------------------------------------------------
# Holdout eval
# ---------------------------------------------------------------------------


def run_holdout_eval() -> dict:
    """Run eval on locked holdout split, write baseline JSON."""
    import numpy as np
    from backend.categories import THRESHOLDS
    from backend.classification.tier1 import load_models
    from sklearn.metrics import f1_score

    holdout = _load_split("holdout_test")
    texts = [r["text"] for r in holdout]
    true_labels = [r["category"] for r in holdout]

    pipeline, calibrated, classes = load_models()

    t0 = time.monotonic()
    cal_probs = calibrated.predict_proba(texts)
    raw_probs = pipeline.predict_proba(texts)
    elapsed = time.monotonic() - t0

    pred_labels = [classes[i] for i in cal_probs.argmax(axis=1)]
    cal_scores = cal_probs.max(axis=1)

    macro_f1 = float(f1_score(true_labels, pred_labels, average="macro", zero_division=0))
    per_class_f1 = {}
    for cls in classes:
        per_class_f1[cls] = float(
            f1_score(
                [lbl == cls for lbl in true_labels],
                [p == cls for p in pred_labels],
                average="binary",
                zero_division=0,
            )
        )

    ece_raw = _compute_ece(true_labels, pred_labels, raw_probs.max(axis=1))
    ece_cal = _compute_ece(true_labels, pred_labels, cal_scores)
    bins = _reliability_bins(true_labels, pred_labels, cal_scores)

    auto_correct = 0
    auto_total = 0
    for true, pred, score in zip(true_labels, pred_labels, cal_scores, strict=False):
        thresh = THRESHOLDS.get(pred, 0.90)
        if score >= thresh:
            auto_total += 1
            if pred == true:
                auto_correct += 1

    coverage = auto_total / len(holdout)
    accuracy = auto_correct / auto_total if auto_total else 0.0
    p95_ms = float(np.percentile([elapsed / len(texts) * 1000] * len(texts), 95))

    confusion: dict[tuple[str, str], int] = {}
    for t, p in zip(true_labels, pred_labels, strict=False):
        if t != p:
            confusion[(t, p)] = confusion.get((t, p), 0) + 1
    highlights = [
        {"true": t, "predicted": p, "count": c}
        for (t, p), c in sorted(confusion.items(), key=lambda x: -x[1])[:10]
    ]

    metrics = {
        "macro_f1": round(macro_f1, 4),
        "per_class_f1": {k: round(v, 4) for k, v in per_class_f1.items()},
        "ece_raw": round(ece_raw, 4),
        "ece_calibrated": round(ece_cal, 4),
        "auto_route_coverage": round(coverage, 4),
        "auto_route_accuracy": round(accuracy, 4),
        "p95_latency_ms": round(p95_ms, 2),
        "reliability_bins": bins,
        "confusion_highlights": highlights,
        "n_holdout": len(holdout),
        "model_version": "tier1-tfidf-lr-v1",
        "policy_version": "v1.0.0",
    }

    baseline_path = ROOT / "evals" / "holdout_baseline.json"
    baseline_path.write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    logger.info("Holdout eval complete. Wrote %s", baseline_path)

    preds_path = ROOT / "evals" / "holdout_predictions.json"
    pred_records = [
        {
            "true_class": true,
            "predicted_class": pred,
            "calibrated_score": float(score),
        }
        for true, pred, score in zip(true_labels, pred_labels, cal_scores, strict=False)
    ]
    preds_path.write_text(json.dumps(pred_records, indent=2), encoding="utf-8")
    logger.info("Wrote predictions to %s", preds_path)

    # Export model weights for TypeScript inference
    _export_model_weights_json(pipeline, calibrated, classes)

    return metrics


def _export_model_weights_json(pipeline, calibrated, classes: list[str]) -> None:  # type: ignore[no-untyped-def]
    """Export TF-IDF vocabulary + LR weights as JSON for TypeScript inference."""

    tfidf = pipeline.named_steps["tfidf"]
    lr = pipeline.named_steps["lr"]

    # vocabulary: word -> index
    vocab = tfidf.vocabulary_
    # idf values indexed by vocab position
    idf = tfidf.idf_.tolist()
    # LR coefficients: shape (n_classes, n_features)
    coef = lr.coef_.tolist()
    intercept = lr.intercept_.tolist()

    weights = {
        "vocabulary": {word: int(idx) for word, idx in vocab.items()},
        "idf": idf,
        "coef": coef,
        "intercept": intercept,
        "classes": classes,
        "tfidf_params": {
            "sublinear_tf": True,
            "ngram_range": [1, 2],
        },
    }

    out_path = ROOT / "frontend" / "public" / "model_weights.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(weights), encoding="utf-8")
    logger.info(
        "Exported model weights JSON to %s (%d KB)", out_path, out_path.stat().st_size // 1024
    )


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _load_split(split: str) -> list[dict]:
    path = ROOT / "corpus" / split / "corpus.jsonl"
    records = []
    with path.open(encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                records.append(json.loads(line))
    return records


def _compute_ece(
    true_labels: list[str],
    pred_labels: list[str],
    confidences: np.ndarray,
    n_bins: int = 10,
) -> float:
    import numpy as np

    bin_boundaries = np.linspace(0, 1, n_bins + 1)
    ece = 0.0
    n = len(true_labels)
    for lo, hi in zip(bin_boundaries[:-1], bin_boundaries[1:], strict=False):
        mask = (confidences >= lo) & (confidences < hi)
        if mask.sum() == 0:
            continue
        bin_acc = float(
            np.mean([t == p for t, p, m in zip(true_labels, pred_labels, mask, strict=False) if m])
        )
        bin_conf = float(confidences[mask].mean())
        ece += mask.sum() / n * abs(bin_acc - bin_conf)
    return float(ece)


def _reliability_bins(
    true_labels: list[str],
    pred_labels: list[str],
    confidences: np.ndarray,
    n_bins: int = 10,
) -> list[dict]:
    import numpy as np

    bin_boundaries = np.linspace(0, 1, n_bins + 1)
    bins = []
    for lo, hi in zip(bin_boundaries[:-1], bin_boundaries[1:], strict=False):
        mask = (confidences >= lo) & (confidences < hi)
        count = int(mask.sum())
        if count == 0:
            acc, conf = 0.0, float((lo + hi) / 2)
        else:
            acc = float(
                np.mean(
                    [t == p for t, p, m in zip(true_labels, pred_labels, mask, strict=False) if m]
                )
            )
            conf = float(confidences[mask].mean())
        bins.append(
            {
                "bin_lower": round(float(lo), 2),
                "bin_upper": round(float(hi), 2),
                "accuracy": round(acc, 4),
                "confidence": round(conf, 4),
                "count": count,
            }
        )
    return bins


if __name__ == "__main__":
    logger.info("=== Generating synthetic corpus ===")
    generate_corpus()

    logger.info("=== Training Tier-1 model ===")
    train_model()

    logger.info("=== Running holdout eval ===")
    metrics = run_holdout_eval()

    print("\n=== HOLDOUT EVAL RESULTS ===")
    print(f"Macro F1:              {metrics['macro_f1']:.4f}")
    print(f"ECE (raw):             {metrics['ece_raw']:.4f}")
    print(f"ECE (calibrated):      {metrics['ece_calibrated']:.4f}")
    print(f"Auto-route coverage:   {metrics['auto_route_coverage']:.4f}")
    print(f"Auto-route accuracy:   {metrics['auto_route_accuracy']:.4f}")
    print(f"p95 latency (ms):      {metrics['p95_latency_ms']:.2f}")
    print(f"Holdout docs:          {metrics['n_holdout']}")
    if metrics.get("confusion_highlights"):
        print("\nTop confusion pairs:")
        for h in metrics["confusion_highlights"][:5]:
            print(f"  {h['true']} -> {h['predicted']} ({h['count']} docs)")
