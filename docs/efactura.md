# RO e-Factura and SPV in Nerva

What the law and ANAF's services require, how Nerva uses them, and what an owner does to
switch it on. Written December 2026.

## What the rules require

- Invoices between Romanian businesses go through RO e-Factura (OUG 120/2021, Law 296/2023).
  Invoices to private persons also go through it since 1 January 2025. A private person who
  gives no tax code is invoiced with 13 zeros in place of the CNP. Nerva never stores CNPs, so
  it always uses the 13 zeros.
- Deadline: 5 working days from the invoice date, since 1 January 2026 (OUG 89/2025). Before
  that the limit was 5 calendar days. Working days exclude weekends and the legal holidays of
  Codul muncii art. 139. Those include 6 and 7 January and the Orthodox Easter and Pentecost
  days. Late sending is fined under art. 13².
- Format: UBL 2.1 under CIUS-RO 1.0.1 (OMF 4092/2022), on top of EN 16931. The national rules
  (BR-RO) that matter for rent invoices:
  - CustomizationID (001).
  - A digit in the invoice number (010).
  - VAT in RON when the invoice is in another currency (030).
  - A seller identifier (065).
  - Street and city for both parties (080, 090).
  - "SECTOR1" to "SECTOR6" as the city in Bucharest (100).
  - ISO 3166-2:RO county codes (110).
  - A buyer identifier (120).
  - Field lengths (L-rules), at most 20 notes (A020) and 2 decimals (Z2).
- ANAF's guide on invoice codes (v2.9):
  - 380 for an invoice, 381 for a credit note.
  - A storno uses negative quantities and refers to the original invoice (BT-25, BT-26).
  - An invoice that ANAF accepted cannot be cancelled.
  - Category E (exempt) needs an exemption reason (BT-120) or a VATEX code (BT-121).
- VAT on rent:
  - Letting immovable property is exempt (Codul fiscal art. 292 alin. (2) lit. e)).
  - The landlord can opt to tax it at 21% by notifying ANAF (alin. (3)). The 21% rate applies
    since 1 August 2025 (Law 141/2025).
  - Nerva takes the rate from the lease, and VAT 0 becomes category E with the art. 292 reason.
- ANAF keeps the messages in SPV for 60 days. Nerva keeps the XML sent and ANAF's signed ZIP for good.

## ANAF's services

| Service | Host | Account | Used for |
| --- | --- | --- | --- |
| Taxpayer register v9 | webservicesp.anaf.ro/api/PlatitorTvaRest/v9/tva | none | Company name, structured address, trade register no., VAT, VAT on collection, split VAT, inactive, struck off, RO e-Factura register. 100 CUIs a call, 1 call a second |
| XML validation | webservicesp.anaf.ro/prod/FCTEL/rest/validare/FACT1 | none | "Validate at ANAF" before sending |
| XML to PDF | webservicesp.anaf.ro/prod/FCTEL/rest/transformare/FACT1 | none | PDF of any invoice |
| OAuth 2.0 | logincert.anaf.ro/anaf-oauth2/v1/authorize, /token | qualified certificate | Authorization code flow; Basic auth on /token; access token 90 days, refresh 365 days |
| upload, uploadb2c | api.anaf.ro/{test,prod}/FCTEL/rest | OAuth | Sending; the answer gives an upload index |
| stareMesaj | same | OAuth | ok, nok, in prelucrare, XML cu erori nepreluat de sistem |
| listaMesajeFactura | same | OAuth | Received (P), sent (T), errors (E), buyer messages (R); 1 to 60 days |
| descarcare | same | OAuth | ZIP with the invoice (or the error list) and the Ministry of Finance signature |

The limits:

- api.anaf.ro allows 1,000 calls a minute in total.
- Status checks are limited to 100 per message a day, and downloads to 10 per message a day.

Tokens identify the certificate holder, not the application. So Nerva registers one OAuth
application, and each organization connects with its own certificate. The certificate holder
needs an SPV role for every company that sends or receives invoices: legal representative,
designated representative or authorized agent.

## What Nerva does

### Before any SPV connection

- Companies:
  - The details that go on invoices: CUI (checked with the control digit), trade register
    number, structured address, IBAN, series and next number, days to pay.
  - "Fill in from ANAF" copies the official data from the public register.
- Tenants: "Check at ANAF" stores the register facts and warns when a tenant is inactive, struck
  off or in dissolution. Invoices to that tenant then use its official structured address.
- Every month, the nightly job re-checks tenants and companies in the public register.
- Invoice a month:
  - Each lease's open charges become one draft, in the lease's invoice currency.
  - EUR amounts are converted at the BNR rate of the invoice date, and the rate is stated in a note.
  - A draft has no number until it is issued.
- Checks: the BR-RO and EN 16931 rules that Nerva's data can break are shown in plain words
  before a number is given. "Validate at ANAF" runs ANAF's own validator as well.
- Issuing:
  - It takes the company's series and next number. A row lock means a number is never reused.
  - It fixes the deadline (5 working days) and stores the XML.

### With SPV connected

- Sending:
  - B2B invoices use upload; private tenants use uploadb2c.
  - A rejected invoice is rebuilt from the corrected data and sent again under the same number,
    since ANAF does not count a rejected invoice as sent.
- Status:
  - Nerva checks every hour (07:00-22:00) and nightly.
  - An accepted invoice stores ANAF's signed ZIP.
  - A rejected one shows ANAF's error messages.
- Storno: an issued invoice can be reversed with a negative invoice that refers to it.
- Supplier invoices:
  - Fetched every hour for each company, then downloaded, read and kept.
  - Each one arrives with a proposed property and cost type, and the reason for the proposal:
    - a saved rule for the supplier comes first;
    - otherwise a property whose street or name appears on the invoice;
    - the cost type comes from the words on the invoice.
  - Booking makes it a property cost (source "efactura"), and the supplier is created if needed.
  - "Remember for this supplier" saves the rule.
  - "Book its next invoices without asking" books that supplier's later invoices automatically.

### Security

- Tokens are encrypted with AES-256-GCM before storage. The key is ANAF_TOKEN_KEY, or one
  derived from BETTER_AUTH_SECRET with HKDF.
- Tokens live in their own table, with row-level security, and are never written to the audit log.
- On one's own computer Nerva listens on https port 3443 (this machine only) when ANAF is set up. It
  answers one path and only passes the browser on to Nerva; the certificate is made at each start.
- The OAuth state travels in a signed, short-lived cookie.
- Every ANAF call is logged with endpoint, time, status and duration. Payloads and tokens are
  never logged.
- Only owners and asset managers connect, disconnect or change the settings. Viewers do not see
  e-Factura.

## Switching it on

1. In Invoices > Setup, complete each company's details, or use "Fill in from ANAF".
2. Sign in to anaf.ro with the qualified certificate and open Servicii online > Înregistrare
   utilizatori > Editare profil Oauth.
3. Add an application with the E-Factura service and the callback
   shown on that Setup page. On your own computer it is `https://localhost:3443/api/anaf/callback`;
   on a server, `<BETTER_AUTH_URL>/api/anaf/callback`. ANAF refuses `http://` addresses. The callback
   must match character for character.
4. Put the Client ID and Client Secret in `.env` as ANAF_CLIENT_ID and ANAF_CLIENT_SECRET, then
   restart Nerva.
5. In Invoices > Setup, press "Connect to SPV". The browser asks for the certificate. On your own
   computer it then warns once about the address localhost:3443, because Nerva makes that certificate
   itself: choose Advanced, then continue. If the page still does not open, copy its whole address and
   paste it in Setup under "Stuck after the certificate?".
6. Send the first invoices in ANAF's test environment. Then switch to production in Setup.

The connection renews itself for a year; after that the certificate is needed again. Setup shows
the date.

## Tests

- `packages/domain/test/efactura.test.ts` covers:
  - deadlines and holidays, CUI control digits and counties;
  - UBL building, the totals rules and the BR-RO checks;
  - storno and invoices in EUR;
  - ANAF's answers and ZIPs;
  - booking proposals.
- The XML written by the tests passed:
  - the OASIS UBL 2.1 XSD;
  - the official EN 16931 UBL Schematron (CEN/TC 434 artefacts, validation-1.3.16).
- The CIUS-RO Schematron itself is published by the Ministry of Finance. Nerva covers those
  rules in code, and ANAF validates again on upload.
- `apps/web/e2e/fake-anaf.ts` is a stand-in for logincert, api and webservicesp, with the same
  paths and shapes. The end-to-end test uses it to run the whole flow:
  - register lookup, OAuth connection, drafts, issue, validate;
  - send, accept, signed copy and storno;
  - a supplier invoice booked by address, and a tenant check.

## Sources

- ANAF, *Procedura de înregistrare aplicații portal ANAF* (OAuth): static.anaf.ro/static/10/Anaf/Informatii_R/API/Oauth_procedura_inregistrare_aplicatii_portal_ANAF.pdf
- ANAF, RO e-Factura web services: static.anaf.ro/static/10/Anaf/Informatii_R/Servicii_web/url_eFactura.html; mfinante.gov.ro/static/10/eFactura/prezentare%20api%20efactura.pdf
- ANAF, public web services (register v9, RO e-Factura register): static.anaf.ro/static/10/Anaf/Informatii_R/Servicii_web/servicii_sincron.html
- OMF 4092/2022, CIUS-RO 1.0.1 and the BR-RO rules: static.anaf.ro/static/10/Anaf/legislatie/OMF_4092_2022.pdf
- ANAF, *Ghid de utilizare a codurilor dedicate tipurilor de facturi* v2.9: static.anaf.ro/static/10/Anaf/Informatii_R/Ghid cod facturi_final v2.9.pdf
- OUG 120/2021, as amended by Law 296/2023, OUG 138/2024 and OUG 89/2025 (deadline of 5 working days)
- European Commission, eInvoicing in Romania: ec.europa.eu/digital-building-blocks/sites/display/DIGITAL/eInvoicing+in+Romania
- CEN/TC 434 EN 16931 validation artefacts: github.com/ConnectingEurope/eInvoicing-EN16931
