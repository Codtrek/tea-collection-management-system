# Bank payment files (Addendum)

Status: built (`feat/bank-payment-file`, migration `BankPaymentFiles1798278883513`) · 2026-12-26

Covers requirements.tex, "bank payment file". It adds to `Settlement-Addendum.md` and `Payroll-Month-History-Addendum.md`; how settlements and payroll are calculated and processed doesn't change.

---

## 1. What it is

A bank payment file lists final payments that the factory makes by bank transfer. The factory uploads it to its bank.
- **Creating a file pays nobody and marks nothing as paid.** Every screen says so.
- One file holds one kind of payee (estate owners **or** staff) and one month.

## 2. Who can do what

| Permission key | Administrator | Manager | Officer |
|---|---|---|---|
| `bankFiles` | Approve (pinned) | View | None |
| `bankFilesCancel` | View (separated duty, can't be raised) | Approve | None |

- **View** `bankFiles`: the list and each file, with account numbers masked to the last 4 digits.
- **Edit**: preview, create, download, leave out, put back, ask to cancel.
- **Approve**: set or move the start month, add a payment by hand and undo that (§5a).
- **Approve** `bankFilesCancel`: confirm or refuse a cancel, but never one's own request. The server compares user ids, and a database CHECK does too.

## 3. Which payments go in

All of these must be true:
- the settlement or payroll row is processed, in the chosen month and the caller's factory;
- it was recorded as paid by bank when it was processed, and the person is still paid by bank now;
- the amount is above 0;
- name, bank, branch and account number are all there, and the account number is digits only;
- it isn't in another file that isn't cancelled, and nobody left it out by hand.

Everything else is shown as **left out**, with the amount and the reason. The list as it was is kept with the file.

**Amounts** are the settlement's or payslip's own net, added up in whole cents.

**Name:** the owner's or employee's name. The account holder's name isn't stored, so a bank may refuse a transfer if they differ.

### The recorded payment method

- When a payslip is processed, `payroll_runs.payout_method` is set to `bank` or `cash`, from the employee as they are at that moment. Settlements already have the same column.
- Changing how someone is paid later never changes it. So a person who moves from cash to bank is not paid again for an old cash payslip.
- The Payroll list shows the recorded method for processed rows, and the current one for pending rows.
- Payslips and settlements processed before their method was recorded are empty. They are not guessed or filled in, and they are left out with the reason "Payment method was not recorded".

## 4. Start month

- Each factory has one. Until it is set, no file can be made, and the page says why and who can set it.
- No file can be made for an earlier month: those payments may already have been paid by hand.
- Every change is audited. Moving it earlier needs a reason and shows a warning. The first setting shows the same warning if it is before last month.

## 5. Leaving a payment out

- Reasons: already paid another way, bank details being checked, on hold, other (needs a note).
- It is saved at once and applies to every later file, until someone puts the payment back. Both are audited, and the history is kept.
- A payment in a file that isn't cancelled can't be left out. Cancel the file first.
- A note or reason that contains one of the account numbers concerned is refused, because it is shown in the audit log and the left-out list.

## 5a. Adding a payment by hand

- Only for a payment left out because its method was not recorded. The Administrator (`bankFiles` Approve) checks that it still has to be paid, and gives a reason. The screen warns that it may already have been made.
- It answers only that one question. A payment recorded as cash can never be added, and every other rule in §3 still applies.
- It can be undone until the payment is in a file. Adding and undoing are both audited, and the history is kept.
- The payslip or settlement itself doesn't change: its method stays empty.
- Left out and added are both rows in `bank_payment_choices`. A payment has at most one open choice, so it can't be both.

## 6. Nobody is paid twice

- **Database:** two partial unique indexes allow a settlement or payroll row on only one line whose file isn't cancelled. A line carries its file's status through a foreign key (`(file_id, file_status)` → `(id, status)`, `ON UPDATE CASCADE`), so cancelling a file frees its payments in the same statement.
- **Locks:** create, leave out, put back, add by hand and undo use the money actions' fixed order (`common/money-locks.ts`): people first, then the settlement or payroll rows by id. Then everything is read and checked again.
- **The screen's count and total** are sent with the create request. If they changed since, nothing is created (409).
- **The copy:** name, bank, branch, account number, amount and reference are copied into the file. Later changes to a person don't alter it.

## 7. Cancelling

1. Someone with Edit asks, with a reason. The file can't be downloaded while this waits, and its payments stay locked in it. People who can confirm get an inbox item.
2. A second person confirms or refuses (refusing needs a reason). The person who asked gets an inbox item.
3. Only after a confirm can the payments go into a new file.

- The page shows how often the file was downloaded and when, and says that cancelling here doesn't stop a transfer already sent to the bank.
- If nobody in the factory can confirm, the page says who is needed.

## 8. The file

All in `bank-files/bank-file-layout.ts`, so the columns can be changed in one place when the bank's own format is known: Payee name, Bank, Branch, Account number, Amount, Reference.
- **Built on every download** from the saved lines and never stored. It stops if the lines don't add up to the saved total.
- **Excel:** sheet "Payments", and sheet "Left out" with name, amount and reason only. Text is stored as text, so leading zeros stay and nothing runs as a formula. `xlsx-writer.ts` writes it; there is no library.
- **CSV:** payments only. Text that starts with `=`, `+`, `-`, `@`, a tab or a return gets a `'` in front.
- Opening the CSV in Excel and saving it again removes leading zeros. The page warns about it.

## 9. Security

- Full account numbers leave the server only inside a downloaded file: never in an API answer, an audit entry, an inbox item or a log. Database errors are logged with their code and constraint only.
- Audited in the same transaction (if the audit entry fails, nothing happens): create, download, ask, confirm, refuse, leave out, put back, add by hand, undo, start month.
- Every route has `@Scope('factory', 'bank-files')`. Another factory's file is a 404.

## 10. API

| Endpoint | Needs |
|---|---|
| `GET /bank-files`, `GET /bank-files/:id`, `GET /bank-files/settings` | `bankFiles` View |
| `GET /bank-files/preview?type&month`, `POST /bank-files` | Edit |
| `POST /bank-files/left-out`, `POST /bank-files/left-out/:id/put-back` | Edit |
| `POST /bank-files/added` `{type, id, reason}`, `POST /bank-files/added/:id/undo` | Approve |
| `POST /bank-files/:id/download` `{format: xlsx \| csv}` | Edit |
| `POST /bank-files/:id/cancel-request` `{reason}` | Edit |
| `POST /bank-files/:id/cancel-confirm`, `/cancel-refuse` `{reason}` | `bankFilesCancel` Approve |
| `PUT /bank-files/settings` `{startMonth, reason?}` | Approve |

## 11. Tests

- Unit: `src/bank-files/*.spec.ts`, and `features/bank-files/*.test.tsx` in the portal.
- Real database: `npm run test:e2e -- bank-files` on a local throwaway database (`migration:run`, `seed`, `seed:second-factory`). It isn't in CI.
- Factories: the cross-factory sweep (`test/cross-factory.e2e-spec.ts`).
- Browser: `e2e/bank-files.spec.ts`, after running `e2e/bank-files.setup.sql` on a throwaway database.

## 12. Not built

- Marking payments as paid, and recording transfers the bank sent back.
- The bank's own format, bank and branch codes, value dates, PDF.
