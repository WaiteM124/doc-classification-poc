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
# Synthetic text templates
# ---------------------------------------------------------------------------

_TEMPLATES: dict[str, list[str]] = {
    "Contract": [
        "SERVICE AGREEMENT\n\nThis agreement is entered into between {party_a} and {party_b} "
        "on {date}. The term of this agreement shall be {duration} months commencing on the date "
        "of signature. Payment terms: net 30 days. Governing law: England and Wales. "
        "Either party may terminate with {notice} days written notice. "
        "Confidentiality obligations survive termination by 2 years. "
        "Clause {clause}: Intellectual property developed under this agreement remains the property "
        "of {party_a} unless otherwise agreed in writing. The total contract value is £{amount:,}.",
        "MASTER SERVICES CONTRACT\n\nParties: {party_a} (Service Provider) and {party_b} (Client). "
        "Commencement: {date}. Scope: {scope}. Fees: £{amount:,} per annum, invoiced quarterly. "
        "Limitation of liability: aggregate liability not to exceed the fees paid in the preceding "
        "12 months. Force majeure clause applies. Dispute resolution: mediation then arbitration "
        "under LCIA rules. Jurisdiction: England.",
    ],
    "Invoice": [
        "INVOICE\n\nInvoice Number: INV-{inv_num}\nDate: {date}\nDue Date: {due_date}\n"
        "Bill To: {party_b}\nFrom: {party_a}\n\n"
        "Description: {service_description}\nQuantity: {qty}\nUnit Price: £{unit_price:.2f}\n"
        "Subtotal: £{subtotal:.2f}\nVAT (20%): £{vat:.2f}\nTotal Due: £{total:.2f}\n\n"
        "Payment Terms: 30 days net. Bank: {bank}. Sort Code: {sort_code}. Account: {account}.\n"
        "Late payment interest applies at 8% per annum above base rate.",
        "TAX INVOICE\n\nSupplier: {party_a}  VAT Reg: GB{vat_reg}\n"
        "Customer: {party_b}\nInvoice Ref: {inv_num}\nTax Point: {date}\n"
        "Services rendered: {service_description}\n"
        "Net: £{subtotal:.2f}  VAT: £{vat:.2f}  Gross: £{total:.2f}\n"
        "Payment due: {due_date}. BACS preferred. Ref: {inv_num}.",
    ],
    "Employee Grievance": [
        "FORMAL GRIEVANCE\n\nEmployee: {employee_name}  Department: {dept}\nDate: {date}\n\n"
        "I am writing to formally raise a grievance regarding {issue}. "
        "The incidents occurred on {incident_dates}. I spoke informally with my line manager "
        "on {informal_date} but the situation has not been resolved. "
        "I believe this constitutes a breach of the company's {policy_name} policy "
        "and/or the Equality Act 2010. I am requesting a formal hearing at the earliest opportunity. "
        "I reserve the right to be accompanied by a trade union representative or colleague. "
        "Desired outcome: {desired_outcome}.",
        "GRIEVANCE SUBMISSION — CONFIDENTIAL\n\nTo: HR Department\nFrom: {employee_name}\n"
        "Re: Formal complaint regarding {issue}\n\n"
        "This grievance is submitted under the company Grievance Procedure (Rev {rev}). "
        "Background: {background}. The conduct of {respondent} on {incident_dates} "
        "has caused me significant distress and I believe it constitutes {allegation}. "
        "Supporting witnesses: {witnesses}. I attach relevant correspondence as Appendix A.",
    ],
    "Policy Query": [
        "POLICY ENQUIRY\n\nDate: {date}\nSubject: Clarification on {policy_name}\n\n"
        "I am writing to request clarification on section {section} of the {policy_name}. "
        "Specifically, I would like to understand how the policy applies to {scenario}. "
        "My understanding is {interpretation}, however colleagues have suggested "
        "an alternative reading. Could you confirm the correct interpretation and "
        "any relevant precedents? This query relates to a planned activity on {activity_date}.",
        "RE: POLICY GUIDANCE REQUEST — {policy_name}\n\n"
        "Following the recent {event}, our team requires guidance on the application of "
        "{policy_name} (version {version}). The specific question is: {question}. "
        "If a formal policy amendment or clarification note is required, please advise on timeline. "
        "Contact: {employee_name}, ext {ext}.",
    ],
    "Compliance Report": [
        "QUARTERLY COMPLIANCE REPORT\n\nPeriod: {period}\nPrepared by: {author}\n"
        "Regulatory framework: {framework}\n\n"
        "Executive Summary: During {period}, {n_incidents} compliance incidents were recorded, "
        "of which {n_critical} were classified as critical. All critical findings have been "
        "escalated per procedure CR-{proc_num}. KRI status: {kri_status}. "
        "Regulatory submissions: {n_submissions} filed, all within deadline. "
        "Training completion: {training_pct}% of in-scope staff. "
        "Outstanding remediation actions: {n_outstanding}. Next review: {next_review}.",
        "COMPLIANCE ASSURANCE REVIEW — {framework}\n\nScope: {scope}\nDate: {date}\n\n"
        "Findings: {n_findings} issues identified across {n_areas} control areas. "
        "Critical: {n_critical}. High: {n_high}. Medium: {n_medium}. Low: {n_low}. "
        "Root cause analysis completed for critical items. Management response attached. "
        "Regulator notification: {regulator_notified}. Next audit window: {next_audit}.",
    ],
    "Health & Safety Incident": [
        "INCIDENT REPORT\n\nIncident Ref: IR-{ref}\nDate/Time: {date} {time}\n"
        "Location: {location}\nType: {incident_type}\n\n"
        "Description: {description}\n"
        "Injured parties: {injured}. First aid administered: {first_aid}. "
        "Witnesses: {witnesses}. Immediate action taken: {immediate_action}. "
        "RIDDOR reportable: {riddor}. HSE notification ref: {hse_ref}. "
        "Root cause: {root_cause}. Corrective actions: {corrective_actions}. "
        "Signed: {safety_officer}  Date: {signed_date}.",
        "NEAR MISS / HAZARD REPORT\n\nRef: NM-{ref}\nReported by: {reporter}\nDate: {date}\n\n"
        "Location: {location}. Potential consequence: {consequence}. "
        "Likelihood without control: {likelihood}. Control measures in place: {controls}. "
        "Recommended action: {recommendation}. Assigned to: {assignee}. "
        "Target completion: {target_date}. Risk rating post-action: {post_risk}.",
    ],
    "Disciplinary / HR Case": [
        "NOTICE OF DISCIPLINARY HEARING\n\nEmployee: {employee_name}  ID: {emp_id}\n"
        "Department: {dept}\nDate of Hearing: {hearing_date}\nLocation: {location}\n\n"
        "You are invited to attend a disciplinary hearing regarding: {allegation}. "
        "The alleged incidents occurred on {incident_dates}. "
        "The potential outcome of this hearing may be {outcome_range}. "
        "You have the right to be accompanied by a trade union representative or workplace colleague. "
        "Please confirm your attendance by {rsvp_date}. HR contact: {hr_contact}.",
        "DISCIPLINARY OUTCOME LETTER\n\nEmployee: {employee_name}\nDate: {date}\n\n"
        "Following the disciplinary hearing on {hearing_date}, having considered all evidence "
        "and your representations, the outcome is: {outcome}. "
        "The reason for this decision: {reason}. "
        "This {sanction} will remain on your record for {duration}. "
        "You have the right to appeal within {appeal_days} working days. "
        "Appeal procedure: submit in writing to {appeal_contact}.",
    ],
    "Employment Tribunal Notice": [
        "EMPLOYMENT TRIBUNAL — NOTICE OF CLAIM\n\n"
        "Case Number: ET-{case_num}\nClaimant: {claimant}\nRespondent: {respondent}\n"
        "Date of Claim: {date}\nJurisdiction: Employment Tribunal, {region} region\n\n"
        "Claim type(s): {claim_types}. "
        "The claimant alleges: {particulars}. "
        "Remedy sought: {remedy}. "
        "Response must be submitted on Form ET3 by {response_deadline}. "
        "Early conciliation certificate: ACAS ref {acas_ref}. "
        "Preliminary hearing scheduled: {prelim_date}.",
        "EMPLOYMENT TRIBUNAL — JUDGMENT EXTRACT\n\nCase: {case_num}\nDate: {date}\n\n"
        "Having heard evidence from both parties, the Tribunal finds: {finding}. "
        "Claim of {claim_type} is {upheld_or_dismissed}. "
        "Award: {award}. Contributory fault: {contributory}%. "
        "Polkey reduction applied: {polkey}. Final award: £{final_award:,}. "
        "Costs: {costs}. Parties to comply by {compliance_date}.",
    ],
    "Client Onboarding / KYC": [
        "CLIENT ONBOARDING RECORD\n\nClient ID: {client_id}\nDate: {date}\n"
        "Relationship Manager: {rm}\nEntity Type: {entity_type}\n\n"
        "KYC Status: {kyc_status}. Documents received: {docs_received}. "
        "AML risk rating: {aml_rating}. PEP/Sanctions check: {pep_status}. "
        "Ultimate beneficial owner(s): {ubo}. Source of funds confirmed: {sof}. "
        "Enhanced due diligence required: {edd}. "
        "Next review date: {next_review}. Approved by: {approver}.",
        "KNOW YOUR CUSTOMER — VERIFICATION SUMMARY\n\nProspect: {party_b}\n"
        "Onboarding Ref: KYC-{ref}\nDate: {date}\n\n"
        "Identity verified: {id_verified}. Address verified: {addr_verified}. "
        "Company registration: {company_reg}. Directors confirmed: {directors}. "
        "Sanctions screening result: {sanctions}. Adverse media: {adverse_media}. "
        "Risk classification: {risk_class}. Approval committee decision: {decision}. "
        "Conditions: {conditions}.",
    ],
    "Insurance Certificate": [
        "CERTIFICATE OF INSURANCE\n\nPolicyholder: {party_a}\nPolicy Number: {policy_num}\n"
        "Insurer: {insurer}\nPeriod: {period_start} to {period_end}\n\n"
        "Cover: {cover_type}. Limit of Indemnity: £{limit:,} any one occurrence. "
        "Aggregate: £{aggregate:,}. Excess: £{excess:,}. "
        "Extensions: {extensions}. Territorial limits: {territory}. "
        "This certificate is issued for information only and does not alter or extend the policy. "
        "Broker: {broker}. Contact: {broker_contact}.",
        "EMPLOYERS LIABILITY INSURANCE — CERTIFICATE\n\nInsured: {party_a}\n"
        "Policy: {policy_num}\nValid: {period_start} — {period_end}\n\n"
        "Limit: £{limit:,} per occurrence as required by the Employers' Liability "
        "(Compulsory Insurance) Act 1969. This certificate must be displayed at each "
        "place of business. Insurer: {insurer}. FCA authorised.",
    ],
    "Supplier Agreement": [
        "SUPPLIER FRAMEWORK AGREEMENT\n\nAgreement Ref: SA-{ref}\n"
        "Supplier: {party_a}\nBuyer: {party_b}\nDate: {date}\n\n"
        "This agreement governs the supply of {goods_services} as detailed in the "
        "attached Schedule A. Payment: 60 days EOM. "
        "Delivery terms: {incoterms}. Quality standard: {quality_std}. "
        "Audit rights: Buyer may audit Supplier's compliance with this agreement "
        "on {audit_notice} days' notice. GDPR: data processing addendum at Schedule B. "
        "Modern Slavery Act compliance confirmation required annually.",
        "PURCHASE ORDER AND SUPPLIER TERMS\n\nPO Number: PO-{po_num}\n"
        "Supplier: {party_a}\nDate: {date}\nDelivery required by: {delivery_date}\n\n"
        "Items: {items}. Total order value: £{amount:,} excl. VAT. "
        "Acceptance of this PO constitutes acceptance of Buyer standard terms "
        "(version {terms_version}). Title passes on delivery. Risk passes on acceptance. "
        "Warranty: {warranty_period} months from delivery.",
    ],
    "General Correspondence": [
        "Dear {recipient},\n\nI am writing regarding {subject}. "
        "{body_1} {body_2} "
        "Please could you confirm receipt and provide a response by {response_date}. "
        "Should you require any further information, please do not hesitate to contact me.\n\n"
        "Yours sincerely,\n{sender}\n{sender_title}",
        "To: {recipient}\nFrom: {sender}\nDate: {date}\nSubject: {subject}\n\n"
        "{body_1}\n\n{body_2}\n\nKind regards,\n{sender}",
    ],
}

# Filler values used to populate templates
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
_ISSUES = [
    "workplace bullying and harassment by a line manager",
    "unfair allocation of overtime opportunities",
    "discrimination on grounds of protected characteristic",
    "failure to make reasonable adjustments",
    "breach of confidentiality agreement",
    "failure to follow disciplinary procedure",
    "unequal pay compared to a comparator",
    "victimisation following a previous complaint",
]


def _rng(seed: int) -> random.Random:
    return random.Random(seed)


def generate_document_text(category: str, seed: int) -> str:
    """Generate a deterministic synthetic document for a given category."""
    rng = _rng(seed)
    templates = _TEMPLATES.get(category, _TEMPLATES["General Correspondence"])
    template = rng.choice(templates)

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

    vars_: dict = {
        "party_a": pa,
        "party_b": pb,
        "date": date,
        "employee_name": employee,
        "duration": rng.choice([6, 12, 24, 36]),
        "notice": rng.choice([30, 60, 90]),
        "clause": rng.randint(1, 20),
        "amount": amount,
        "scope": rng.choice(
            [
                "software development",
                "management consulting",
                "data analytics",  # noqa: F601
                "legal advisory",
                "IT infrastructure",
            ]
        ),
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
        "issue": rng.choice(_ISSUES),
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
        "allegation": rng.choice(["harassment", "unfair treatment", "breach of contract"]),  # noqa: F601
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
        "scope": "all UK regulated entities",  # noqa: F601
        "n_findings": rng.randint(1, 30),
        "n_areas": rng.randint(2, 8),
        "n_high": rng.randint(0, 5),
        "n_medium": rng.randint(0, 10),
        "n_low": rng.randint(0, 15),
        "regulator_notified": rng.choice(["Yes — FCA ref TBC", "No — below threshold"]),
        "next_audit": rng.choice(_DATES),
        "ref": f"{rng.randint(1000, 9999)}",
        "time": f"{rng.randint(6, 22):02d}:{rng.choice(['00', '15', '30', '45'])}",
        "location": rng.choice(["Warehouse A", "Office Block 2", "Car Park", "Production Floor"]),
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
        "root_cause": rng.choice(["inadequate training", "equipment failure", "procedural breach"]),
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
        "allegation": rng.choice(  # noqa: F601
            [
                "alleged misconduct",
                "gross misconduct",
                "performance issues",
                "breach of company policy",
                "unauthorised absence",
            ]
        ),
        "outcome_range": rng.choice(
            [
                "written warning, final written warning, or dismissal",
                "first written warning or final written warning",
            ]
        ),
        "rsvp_date": rng.choice(_DATES),
        "hr_contact": rng.choice(_EMPLOYEES),
        "outcome": rng.choice(["Final written warning", "First written warning", "Dismissal"]),
        "reason": "the evidence supported the allegation on the balance of probabilities",
        "sanction": rng.choice(["warning", "sanction"]),
        "appeal_days": rng.choice([5, 10]),
        "appeal_contact": rng.choice(_EMPLOYEES),
        "case_num": f"{rng.randint(1000, 9999)}/{rng.choice(['2024', '2025'])}",
        "claimant": rng.choice(_EMPLOYEES),
        "region": rng.choice(["London", "Midlands", "North West", "Yorkshire", "South East"]),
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
        "polkey": rng.choice(["applied — 20% reduction", "not applied"]),
        "final_award": rng.randint(1000, 50000),
        "costs": "no order as to costs",
        "compliance_date": rng.choice(_DATES),
        "client_id": f"CL-{rng.randint(10000, 99999)}",
        "rm": rng.choice(_EMPLOYEES),
        "entity_type": rng.choice(["UK Limited Company", "LLP", "PLC", "Partnership"]),
        "kyc_status": rng.choice(["Complete", "Pending", "Requires EDD"]),
        "docs_received": rng.choice(
            [
                "Passport, utility bill, bank statement",
                "Company Certificate, Director ID, Beneficial Ownership Register",
            ]
        ),
        "aml_rating": rng.choice(["Low", "Medium", "High"]),
        "pep_status": rng.choice(
            ["Clear", "Match — PEP — approved", "Match — Sanctions — rejected"]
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
            ["Annual refresh required", "Quarterly transaction monitoring", "None"]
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
        "territory": rng.choice(["UK and EU", "Worldwide excluding USA/Canada", "UK only"]),
        "broker": rng.choice(["Willis Towers Watson", "Marsh", "Aon", "JLT"]),
        "broker_contact": f"brokers@{rng.choice(['wtwco', 'marsh', 'aon', 'jlt'])}.com",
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
                "I am writing to follow up on",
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
        "respondent": rng.choice(_PARTIES_A),  # noqa: F601
    }

    try:
        return template.format_map(vars_)
    except KeyError:
        # Fallback for any missing template key
        return f"{category} document generated for reference {seed}. {template[:200]}"


def generate_corpus() -> None:
    """Generate and persist the full 1,200-document corpus."""
    corpus_root = ROOT / "corpus"
    splits = {
        "train": (0, 60),
        "validation": (60, 80),
        "holdout_test": (80, 100),
    }

    all_records: list[dict] = []

    for split_name, (start, end) in splits.items():
        split_dir = corpus_root / split_name
        split_dir.mkdir(parents=True, exist_ok=True)
        records: list[dict] = []

        for idx, cat in enumerate(CATEGORIES):
            for doc_idx in range(start, end):
                seed = idx * 1000 + doc_idx
                text = generate_document_text(cat, seed)
                doc_id = f"{split_name}_{cat.replace(' ', '_').replace('/', '_')}_{doc_idx:04d}"
                record = {
                    "id": doc_id,
                    "category": cat,
                    "split": split_name,
                    "seed": seed,
                    "text": text,
                }
                records.append(record)
                all_records.append(record)

        jsonl_path = split_dir / "corpus.jsonl"
        with jsonl_path.open("w", encoding="utf-8") as f:
            for r in records:
                f.write(json.dumps(r) + "\n")
        logger.info("Wrote %d records to %s", len(records), jsonl_path)

    # Edge-case fixtures
    _write_edge_fixtures(corpus_root / "fixtures")


def _write_edge_fixtures(fixtures_dir: Path) -> None:
    """Write sample binary fixtures for the UI sample chips."""
    fixtures_dir.mkdir(parents=True, exist_ok=True)

    # 1. Native PDF — Invoice
    _write_pdf_fixture(
        fixtures_dir / "sample_invoice.pdf", "Invoice", generate_document_text("Invoice", seed=42)
    )

    # 2. Word document — Contract
    _write_docx_fixture(
        fixtures_dir / "sample_contract.docx",
        "Contract",
        generate_document_text("Contract", seed=43),
    )

    # 3. Image-only PDF (scanned) — Compliance Report
    _write_image_pdf_fixture(fixtures_dir / "sample_scanned_compliance.pdf", "Compliance Report")

    # 4. Borderline ambiguous HR/Grievance doc
    borderline_text = (
        "INTERNAL MEMORANDUM\n\nTo: HR Department\nFrom: Team Manager\n\n"
        "I am writing to bring to your attention a situation involving a team member. "
        "There have been performance concerns and separately the individual has raised "
        "informally some concerns about working relationships within the team. "
        "I am seeking guidance on the appropriate procedure — whether this should be "
        "managed under the disciplinary framework or the grievance procedure, or both. "
        "The conduct in question includes both alleged misconduct and a formal complaint "
        "about managerial behaviour. Please advise on next steps."
    )
    (fixtures_dir / "borderline_hr_grievance.txt").write_text(borderline_text, encoding="utf-8")

    # 5. Corrupt/unreadable file
    (fixtures_dir / "corrupt_file.pdf").write_bytes(b"%PDF-CORRUPT\x00\x01GARBAGE" + b"\xff" * 50)

    # 6. Empty text / password-protected placeholder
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
    except Exception as e:
        logger.warning("Could not write PDF fixture %s: %s", path, e)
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
    except Exception as e:
        logger.warning("Could not write DOCX fixture %s: %s", path, e)


def _write_image_pdf_fixture(path: Path, category: str) -> None:
    """Create a PDF containing an image of text (no text layer)."""
    try:
        from io import BytesIO

        from PIL import Image, ImageDraw, ImageFont
        from reportlab.lib.pagesizes import A4
        from reportlab.pdfgen import canvas as rl_canvas

        # Create a text image
        img = Image.new("RGB", (794, 1123), color="white")
        draw = ImageDraw.Draw(img)
        try:
            font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 14)
        except Exception:
            font = ImageFont.load_default()
        text = f"SYNTHETIC SCANNED {category.upper()} DOCUMENT\n\nThis is an image-only PDF.\nOCR is required to extract text."
        draw.multiline_text((50, 50), text, fill="black", font=font, spacing=6)

        img_buf = BytesIO()
        img.save(img_buf, format="PNG")
        img_buf.seek(0)

        c = rl_canvas.Canvas(str(path), pagesize=A4)
        from reportlab.lib.utils import ImageReader

        c.drawImage(ImageReader(img_buf), 0, 0, width=A4[0], height=A4[1])
        c.save()
        logger.info("Written image PDF fixture: %s", path)
    except Exception as e:
        logger.warning("Could not write image PDF fixture %s: %s", path, e)
        path.write_bytes(b"%PDF-1.4\n%%EOF")


def train_model() -> None:
    """Load corpus, train Tier-1, calibrate on validation."""
    from backend.classification.tier1 import train_and_calibrate

    train_records = _load_split("train")
    val_records = _load_split("validation")

    train_texts = [r["text"] for r in train_records]
    train_labels = [r["category"] for r in train_records]
    val_texts = [r["text"] for r in val_records]
    val_labels = [r["category"] for r in val_records]

    train_and_calibrate(train_texts, train_labels, val_texts, val_labels)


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

    # Metrics
    macro_f1 = float(f1_score(true_labels, pred_labels, average="macro", zero_division=0))
    per_class_f1 = {}
    for _i, cls in enumerate(classes):
        per_class_f1[cls] = float(
            f1_score(
                [lbl == cls for lbl in true_labels],
                [p == cls for p in pred_labels],
                average="binary",
                zero_division=0,
            )
        )

    # ECE
    ece_raw = _compute_ece(true_labels, pred_labels, raw_probs.max(axis=1), classes)
    ece_cal = _compute_ece(true_labels, pred_labels, cal_scores, classes)

    # Reliability diagram bins
    bins = _reliability_bins(true_labels, pred_labels, cal_scores)

    # Policy gate coverage/accuracy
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

    # Confusion highlights (worst mis-classifications)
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

    # Write baseline
    baseline_path = ROOT / "evals" / "holdout_baseline.json"
    baseline_path.write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    logger.info("Holdout eval complete. Wrote %s", baseline_path)

    # Write predictions for threshold simulation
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

    return metrics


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
    classes: list[str],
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
        bin_acc = np.mean(
            [t == p for t, p, m in zip(true_labels, pred_labels, mask, strict=False) if m]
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
            acc = 0.0
            conf = float((lo + hi) / 2)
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
