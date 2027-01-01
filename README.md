# LineCheck — Xero Multi-Line Invoice Extractor & Math Validator (V1 Prototype)

A zero-dependency local web prototype (Node.js ESM + vanilla HTML/CSS/JS) that extracts multi-line supplier invoices into a clean, deterministically audited table and exports RFC-4180 CSVs matching Xero's exact 27-column Bills Import template.

## Features
- **Zero-Data-Retention in-memory processing:** Uploaded PDFs and photos are never written to disk; API keys entered in the UI are stored in `sessionStorage` only.
- **Built-in Demo Mode:** Click **Load Demo Invoice** to preview the locally generated `sample-invoice.pdf` alongside a simulated 6-line extraction containing 2 intentional catches (a Line 3 OCR math mismatch `18.50` vs `15.50` and a Line 5 missing `AccountCode`) plus low-confidence warnings.
- **Deterministic math & format validation:** Live checks for `Quantity × UnitAmount × (1 - Discount/100) = LineTotal`, subtotal/tax/grand-total reconciliation (both tax-exclusive and tax-inclusive), `DD/MM/YYYY` date validation, missing Xero required fields, and Xero's 500-line CSV batch guideline.
- **1-Click Fixes & Supplier Memory:** Inline fix buttons recalculate mismatched fields; **Remember Supplier Defaults** persists `AccountCode` and `TaxType` per supplier in `localStorage`.
- **Official Xero Bills CSV + Excel Audit CSV:** Exact 27-column Xero header row with bill headers repeated on every line item.

## Quick Start

```powershell
# 1. Generate the demo sample PDF (already included)
node lib/sample-pdf.mjs

# 2. Run unit tests
npm test

# 3. Start the local server
npm start
```

Open `http://localhost:3456` in your browser.

## Live PDF / Photo Extraction
1. Open **API Settings** in the top bar.
2. Select **Google Gemini** (`gemini-3.5-flash-lite`, supports native PDFs and images) or **OpenAI-Compatible** (`gpt-4o-mini`, images only).
3. Paste your API key (or set `GEMINI_API_KEY` in the environment before starting `node server.mjs`).
4. Drop a PDF/PNG/JPG/WEBP invoice on the left pane and click **Extract with AI**.

## Importing into Xero
1. Fix all red audit errors until the status pill shows **Xero Ready** (or **Review** for amber low-confidence notes).
2. Click **Download Xero Bills CSV**.
3. In Xero, go to **Business → Bills to pay → Import** and upload the CSV. Bills land safely as **Drafts** for final approval.
