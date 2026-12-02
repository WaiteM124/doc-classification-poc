import { NextResponse } from "next/server";
import { runPipeline } from "@/lib/pipeline";
import { getReviewQueue } from "@/lib/store";
import { CATEGORIES } from "@/lib/policy";
import type { ClassifyResponse } from "@/lib/api";

export const runtime = "nodejs";

/** Deterministic synthetic text generator for burst simulation. */
function syntheticText(cat: string, seed: number): string {
  const idx = seed % 3;
  const snippets: Record<string, string[]> = {
    Contract: [
      `This agreement is entered into between Meridian Solutions Ltd and Whitmore Enterprises Ltd on 12 January 2024. The parties agree to the following terms. Payment shall be made within 30 days. Either party may terminate with 30 days written notice. The agreement shall be governed by the laws of England and Wales.`,
      `SERVICES AGREEMENT Ref: ${seed}. Parties: Apex Consulting Group and Bastion Financial Ltd. Fees: £${seed * 1000} per annum. Intellectual property provisions apply. Confidentiality obligations survive termination.`,
      `ENGAGEMENT LETTER AND TERMS. This arrangement governs the provision of professional services. Limitation of liability: aggregate liability not to exceed fees paid. Force majeure provisions apply as set out in Clause ${seed % 20}.`,
    ],
    Invoice: [
      `Bill To: Whitmore Enterprises Ltd. From: Apex Consulting. Description: Professional services Q3 2024. Quantity: ${seed % 10 + 1}. Unit Price: £${seed * 100 + 50}.00. Subtotal: £${seed * 1000}. VAT (20%): £${seed * 200}. Total Due: £${seed * 1200}. Payment Terms: 30 days net.`,
      `Tax Invoice Ref: INV-${seed}. Supplier: Nexus Technology Services. Customer: Orion Industries. Services rendered: Software licensing. Net: £${seed * 500}. VAT: £${seed * 100}. Gross: £${seed * 600}. BACS preferred.`,
      `Sales Invoice ${seed}. Please find enclosed the relevant documentation. Kindly acknowledge receipt. Total outstanding: £${seed * 800}. Payment due by ${seed % 10 + 1} December 2024.`,
    ],
    "Employee Grievance": [
      `I am writing to formally raise a matter regarding workplace bullying and harassment. HR has been notified and a formal record has been opened. The relevant events occurred on 12 January 2024. I believe this constitutes a breach of the company's Dignity at Work policy. I am seeking clarification on how company policy applies to this situation. I am requesting a formal meeting at the earliest opportunity.`,
      `From: J. Blackwood. This matter has been raised under the company's Grievance and Disciplinary Procedure. The conduct of S. Nkemdirim has caused me significant distress. Supporting witnesses: P. Okonkwo. I would welcome guidance on the correct procedure to follow.`,
      `I am writing to follow up on the above matter. The situation involves an allegation that is under active investigation. I would also welcome clarification on the policy position. The employee has the right to be accompanied at any formal stage of this process.`,
    ],
    "Policy Query": [
      `Subject: Clarification on Dignity at Work policy. I would welcome guidance on the correct procedure to follow. Specifically, I would like to understand how the policy applies to remote working arrangements. This query relates to a planned activity. Note: a related matter has been raised internally.`,
      `Following the recent reorganisation, our team requires guidance on the application of the Equal Opportunities policy. The specific question is whether the policy applies to workers as well as employees. I am seeking clarification on how company policy applies to this situation.`,
      `HR CORRESPONDENCE — POLICY MATTER. The policy does not appear to address this specific scenario clearly. Could HR confirm the correct interpretation before the formal process continues? This question is prompted by recent events that may also be the subject of a separate HR discussion.`,
    ],
    "Compliance Report": [
      `INTERNAL REPORT Period: Q3 2024. During the period under review, 8 matters were recorded, of which 2 were classified as critical. A root cause analysis has been conducted and findings are set out below. KRI status: Amber. Regulatory submissions: 4 filed, all within deadline. Training completion: 85% of in-scope staff.`,
      `MANAGEMENT REPORT — REGULATORY. Framework: FCA SYSC. Findings: 12 issues identified across 5 control areas. Critical: 2. High: 3. Medium: 4. Low: 3. The incident has been recorded in accordance with regulatory requirements. Regulator notification: Yes — FCA ref TBC.`,
      `ASSURANCE REVIEW FINDINGS. Corrective actions have been identified and assigned to responsible parties. Reporting obligations under applicable legislation have been considered. The matter has been escalated to the relevant oversight function.`,
    ],
    "Health & Safety Incident": [
      `WORKPLACE NOTIFICATION Ref: IR-${seed}. Location: Warehouse A. Type: Slip/Trip/Fall. Description: employee sustained injury while performing routine task. A root cause analysis has been conducted. Injured parties: one employee. First aid administered: Yes. RIDDOR reportable: No.`,
      `Location: Production Floor. Potential consequence: serious injury. Likelihood without control: Medium. Control measures in place: PPE and supervisor oversight. Corrective actions have been identified. Recommended action: install additional guarding.`,
      `MANAGEMENT REPORT — SAFETY. The incident has been recorded in accordance with regulatory requirements. This incident has also been captured on the quarterly compliance dashboard. Root cause: inadequate training. Corrective actions: retrain all staff and update SOP.`,
    ],
    "Disciplinary / HR Case": [
      `WRITTEN NOTIFICATION TO EMPLOYEE Ref: EMP-${seed}. Employee: A. Patel. Department: HR. You are invited to attend a formal meeting regarding: alleged misconduct. This matter has been raised under the company's Grievance and Disciplinary Procedure. The employee has the right to be accompanied at any formal stage. Please confirm your attendance.`,
      `HR CORRESPONDENCE — FORMAL MATTER. Employee: C. Horton. Following the formal meeting, the outcome is: First written warning. The timeline of events is documented in the accompanying schedule. This sanction will remain on your record for 12 months. You have the right to appeal within 10 working days.`,
      `INTERNAL HR DOCUMENT — CONFIDENTIAL. HR has been notified and a formal record has been opened. The employee has also submitted a separate informal complaint regarding the conduct of their line manager. The legal representation has been considered by both parties.`,
    ],
    "Employment Tribunal Notice": [
      `LEGAL NOTICE Case: ET-${seed}. Claimant: M. Obasi. Respondent: Heathgate Services Ltd. Region: London. Claim type(s): unfair dismissal. The employee's right to appeal has been confirmed in writing. Remedy sought: compensation. Response must be submitted by 15 April 2024.`,
      `FORMAL NOTICE — LEGAL PROCEEDINGS. Parties: F. Osei v Ironwood Manufacturing. Having heard evidence from both parties, the finding is: the claimant was unfairly dismissed. Early conciliation was attempted prior to this stage. Award: compensatory award of £12,500.`,
      `CASE DOCUMENTATION. The claimant alleges: set out in the ET1 claim form attached hereto. The outcome of the formal process is set out in this document. Claim of unfair dismissal is upheld. Final award: £${seed * 500}.`,
    ],
    "Client Onboarding / KYC": [
      `CLIENT FILE Ref: KYC-${seed}. Relationship Manager: D. Ashford. Entity Type: UK Limited Company. Verification status: Complete. Documents received: Passport, utility bill, bank statement. AML risk rating: Low. PEP/Sanctions check: Clear. Source of funds confirmed: Yes — salary and investment income.`,
      `ONBOARDING RECORD. Prospect: Westbridge Consultancy. Identity verified: Yes. Address verified: Yes. Company registration: ${seed * 1000000}. Sanctions screening result: Clear. Adverse media: None found. Risk classification: Standard. Committee decision: Approved.`,
      `CLIENT DOCUMENTATION. Enhanced due diligence required: No. Next review date: 12 January 2024. Approved by: L. Beaumont. Ultimate beneficial owner confirmed. Source of funds: Yes — business revenue.`,
    ],
    "Insurance Certificate": [
      `CERTIFICATE OF COVER Policy: POL-${seed}. Policyholder: Stratford Advisory Ltd. Insurer: Aviva. Period: 12 January 2024 to 12 January 2025. Cover: Professional Indemnity. Limit: £2,000,000 per occurrence. Aggregate: £5,000,000. This document confirms cover only and does not alter the policy terms.`,
      `INSURANCE DOCUMENTATION Ref: POL-${seed}. Insured: Cairn Capital Management. Period: 03 March 2024 — 03 March 2025. Limit: £5,000,000 per occurrence as required by statute. Insurer: Zurich. Authorised and regulated by the FCA.`,
      `COVER NOTE Date: 08 June 2024. Cover: Employers Liability. Excess: £1,000. Extensions: Run-off cover. Territorial limits: UK and EU. Broker: Willis Towers Watson.`,
    ],
    "Supplier Agreement": [
      `COMMERCIAL AGREEMENT Ref: SA-${seed}. Supplier: Redwood Professional Services. Buyer: Vanguard Logistics Ltd. This arrangement governs the supply of facilities management. The parties agree to the following terms and conditions. Payment shall be made within 60 days. Quality standard: ISO 9001. Audit rights reserved by the buyer.`,
      `SERVICES AND SUPPLY TERMS Ref: SA-${seed}. Items: Annual maintenance contract. Total value: £${seed * 10000} excl. VAT. Either party may terminate this arrangement with 30 days written notice. The agreement shall be governed by the laws of England and Wales. Warranty: 24 months from delivery.`,
      `ENGAGEMENT LETTER AND TERMS. Intellectual property rights are set out in Schedule 3. Confidentiality obligations shall survive termination. Force majeure provisions apply. GDPR obligations are set out in Schedule B. Modern Slavery Act compliance required annually.`,
    ],
    "General Correspondence": [
      `Dear Whitmore Enterprises Ltd, I am writing regarding follow-up on outstanding action items. Further to our recent conversation, I would be grateful if you could provide an update at your earliest convenience. Please find enclosed the relevant documentation. Please could you confirm receipt and provide a response by 14 October 2024. Yours sincerely, R. Whitfield, Senior Manager.`,
      `To: Bastion Financial Ltd. From: J. Blackwood. I am writing to follow up on the above matter. As per our discussion on the above date, could you confirm whether the above has been actioned? Kindly acknowledge receipt at your earliest convenience. Kind regards, J. Blackwood.`,
      `MEMO Date: 19 July 2024. I look forward to your prompt response on this matter. This communication is sent on behalf of Pemberton Group PLC. Should you require any further information, please do not hesitate to contact us. Reference: REF-${seed}.`,
    ],
  };

  const pool = snippets[cat] ?? snippets["General Correspondence"];
  return pool[seed % pool.length];
}

export async function POST(req: Request): Promise<NextResponse> {
  const form = await req.formData();
  const burstParam = form.get("synthetic_burst");
  const files = form.getAll("files") as File[];

  let results: ClassifyResponse[] = [];

  if (burstParam && files.length === 0) {
    const n = Math.min(parseInt(String(burstParam), 10) || 25, 100);
    const CATS = [
      "Contract", "Invoice", "Employee Grievance", "Policy Query",
      "Compliance Report", "Health & Safety Incident", "Disciplinary / HR Case",
      "Employment Tribunal Notice", "Client Onboarding / KYC",
      "Insurance Certificate", "Supplier Agreement", "General Correspondence",
    ];
    for (let i = 0; i < n; i++) {
      const cat = CATS[i % CATS.length];
      const text = syntheticText(cat, i + 9999);
      const data = new TextEncoder().encode(text);
      const fname = `synthetic_${String(i).padStart(4, "0")}_${cat.replace(/[ /]/g, "_")}.txt`;
      results.push(await runPipeline(fname, data));
    }
  } else {
    if (files.length > 50) {
      return NextResponse.json({ error: "Maximum 50 files per batch" }, { status: 400 });
    }
    for (const f of files) {
      const data = new Uint8Array(await f.arrayBuffer());
      results.push(await runPipeline(f.name, data));
    }
  }

  const latencies = results.map((r) => r.latency_ms).sort((a, b) => a - b);
  const p95 = latencies.length
    ? latencies[Math.floor(latencies.length * 0.95)]
    : 0;

  return NextResponse.json({
    results,
    total: results.length,
    queue_depth: getReviewQueue().length,
    native_pdf_count: results.filter((r) => r.extraction_path === "native_pdf").length,
    ocr_count: results.filter((r) => r.extraction_path === "ocr").length,
    docx_count: results.filter((r) => r.extraction_path === "docx").length,
    failed_count: results.filter((r) => r.extraction_path === "failed").length,
    tier1_count: results.filter((r) => r.tier === 1).length,
    tier2_count: results.filter((r) => r.tier === 2).length,
    auto_route_count: results.filter((r) => r.route_decision === "auto_route").length,
    human_review_count: results.filter((r) => r.route_decision === "human_review").length,
    p95_latency_ms: p95,
  });
}
