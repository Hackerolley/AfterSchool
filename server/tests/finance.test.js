import assert from "node:assert/strict";
import test from "node:test";
import session from "express-session";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createStudentInvoicePdf } from "../src/modules/finance/invoice.pdf.js";
import {
  formatMoney,
  getStudentCurrency,
  moneyToMinorUnits,
} from "../src/modules/finance/finance-money.js";
import {
  creditCompletedSession,
  recordSalaryPayout,
} from "../src/modules/finance/finance.service.js";
import { TeacherWallet, TeacherWalletTransaction } from "../src/modules/finance/teacher-wallet.model.js";
import {
  createInvoiceSchema,
  financeIdParamsSchema,
  financeTransactionCursorSchema,
  listFinanceTransactionsQuerySchema,
  updatePaymentSchema,
} from "../src/modules/finance/finance.validator.js";

function makeApp() {
  return createApp({
    config: {
      NODE_ENV: "test",
      SESSION_SECRET: "test-session-secret-at-least-32-characters",
      SESSION_MAX_AGE_MS: 60_000,
      COOKIE_SAME_SITE: "lax",
      clientOrigins: ["http://localhost:5173"],
      trustProxy: 0,
    },
    sessionStore: new session.MemoryStore(),
    getDatabaseState: () => "connected",
  });
}

test("finance endpoints require an authenticated school member", async () => {
  const app = makeApp();
  await request(app).get("/api/v1/finance/invoices").expect(401);
  await request(app).get("/api/v1/finance/dashboard").expect(401);
  await request(app).get("/api/v1/finance/transactions").expect(401);
});

test("invoice currency follows student residence and money uses currency minor units", () => {
  assert.deepEqual(getStudentCurrency("NG"), { countryCode: "NG", currency: "NGN" });
  assert.deepEqual(getStudentCurrency("United States"), { countryCode: "US", currency: "USD" });
  assert.equal(moneyToMinorUnits("42.50", "USD"), 4250);
  assert.equal(moneyToMinorUnits("500", "JPY"), 500);
  assert.equal(formatMoney(4250, "USD", "en-US"), "$42.50");
  assert.throws(() => getStudentCurrency("Atlantis"), (error) => error.status === 422);
  assert.throws(() => moneyToMinorUnits("42.501", "USD"), (error) => error.status === 400);
  assert.throws(() => moneyToMinorUnits("0", "NGN"), (error) => error.status === 400);
});

test("finance request schemas reject malformed identifiers and extra invoice fields", () => {
  const validInvoice = {
    studentMembershipId: "507f1f77bcf86cd799439011",
    dueDate: "2026-12-15",
    items: [{ description: "Tuition", quantity: 1, unitAmount: "125.00" }],
    note: "",
  };
  assert.equal(createInvoiceSchema.safeParse(validInvoice).success, true);
  assert.equal(createInvoiceSchema.safeParse({ ...validInvoice, currency: "USD" }).success, false);
  assert.equal(financeIdParamsSchema.safeParse({ invoiceId: "not-an-id" }).success, false);
  assert.equal(listFinanceTransactionsQuerySchema.safeParse({ limit: "50", cursor: "abc_DEF-123" }).success, true);
  assert.equal(listFinanceTransactionsQuerySchema.safeParse({ cursor: "invalid cursor" }).success, false);
  assert.equal(financeTransactionCursorSchema.safeParse({
    createdAt: "2026-12-01T10:00:00.000Z",
    id: "507f1f77bcf86cd799439011",
  }).success, true);
  assert.equal(updatePaymentSchema.safeParse({ note: "Corrected reference" }).success, true);
  assert.equal(updatePaymentSchema.safeParse({}).success, false);
});

test("completed sessions credit the teacher once and require a configured rate", async (context) => {
  const originalTransactionFindOne = TeacherWalletTransaction.findOne;
  const originalTransactionCreate = TeacherWalletTransaction.create;
  const originalWalletFindOne = TeacherWallet.findOne;
  const originalWalletUpdateOne = TeacherWallet.updateOne;
  let ledgerTransaction = null;
  let balanceMinor = 2_500;
  let configuredRate = 1_000;
  let createdCount = 0;
  const wallet = { _id: "wallet-id", ratePerSessionMinor: configuredRate };

  TeacherWalletTransaction.findOne = () => ({ session: async () => ledgerTransaction });
  TeacherWalletTransaction.create = async ([record]) => {
    createdCount += 1;
    ledgerTransaction = { _id: "transaction-id", ...record };
    return [ledgerTransaction];
  };
  TeacherWallet.findOne = () => ({
    session: async () => ({ ...wallet, ratePerSessionMinor: configuredRate, balanceMinor }),
  });
  TeacherWallet.updateOne = async (filter, update) => {
    balanceMinor += update.$inc.balanceMinor;
    return { modifiedCount: 1 };
  };
  context.after(() => {
    TeacherWalletTransaction.findOne = originalTransactionFindOne;
    TeacherWalletTransaction.create = originalTransactionCreate;
    TeacherWallet.findOne = originalWalletFindOne;
    TeacherWallet.updateOne = originalWalletUpdateOne;
  });

  const input = {
    organizationId: "organization-id",
    teacherId: "teacher-id",
    attendance: { _id: "attendance-id", sessionDate: "2026-12-01" },
    schoolClass: { _id: "class-id", name: "Math" },
    recordedBy: "admin-id",
    session: {},
  };
  const firstCredit = await creditCompletedSession(input);
  const duplicateCredit = await creditCompletedSession(input);
  assert.equal(firstCredit, duplicateCredit);
  assert.equal(balanceMinor, 3_500);
  assert.equal(createdCount, 1);
  assert.equal(firstCredit.amountMinor, 1_000);

  ledgerTransaction = null;
  configuredRate = null;
  await assert.rejects(creditCompletedSession(input), (error) => error.status === 409);
  assert.equal(balanceMinor, 3_500);
  assert.equal(createdCount, 1);
});

test("salary payouts reduce the wallet and cannot exceed its available balance", async (context) => {
  const originalTransactionCreate = TeacherWalletTransaction.create;
  const originalWalletFindOne = TeacherWallet.findOne;
  const originalWalletFindOneAndUpdate = TeacherWallet.findOneAndUpdate;
  let balanceMinor = 10_000;
  const transactions = [];

  TeacherWallet.findOne = () => ({
    session: async () => ({ _id: "wallet-id", balanceMinor }),
  });
  TeacherWallet.findOneAndUpdate = async (filter, update) => {
    if (balanceMinor < filter.balanceMinor.$gte) return null;
    balanceMinor += update.$inc.balanceMinor;
    return { _id: "wallet-id", balanceMinor };
  };
  TeacherWalletTransaction.create = async ([record]) => {
    transactions.push(record);
    return [{ _id: "payout-id", ...record }];
  };
  context.after(() => {
    TeacherWalletTransaction.create = originalTransactionCreate;
    TeacherWallet.findOne = originalWalletFindOne;
    TeacherWallet.findOneAndUpdate = originalWalletFindOneAndUpdate;
  });

  const input = {
    organizationId: "organization-id",
    teacherId: "teacher-id",
    amountMinor: 3_000,
    effectiveDate: "2026-12-01",
    method: "bank_transfer",
    reference: "PAY-001",
    note: "",
    recordedBy: "admin-id",
    session: {},
  };
  const payout = await recordSalaryPayout(input);
  assert.equal(payout.type, "salary_payout");
  assert.equal(balanceMinor, 7_000);
  assert.equal(transactions.length, 1);
  await assert.rejects(
    recordSalaryPayout({ ...input, amountMinor: 8_000 }),
    (error) => error.status === 409,
  );
  assert.equal(balanceMinor, 7_000);
  assert.equal(transactions.length, 1);
});

test("invoice PDF generation includes report branding and paginates long item lists", async () => {
  const invoiceNumber = "INV-2026-000001";
  const pdf = await createStudentInvoicePdf({
    invoice: {
      invoiceNumber,
      issueDate: "2026-12-01",
      dueDate: "2026-12-15",
      currency: "USD",
      totalMinor: 36_000,
      paidMinor: 5_000,
      balanceMinor: 31_000,
      note: "Please include the invoice number with the payment.",
      items: Array.from({ length: 18 }, (_, index) => ({
        description: `Tuition and learning materials - term item ${index + 1}`,
        quantity: 1,
        unitAmountMinor: 2_000,
        totalMinor: 2_000,
      })),
    },
    student: { name: "Student Example", email: "student@example.test", studentNumber: "ST-0001" },
    school: { name: "Example School", logoUrl: "" },
    payments: [
      { paidOn: "2026-12-03", method: "bank_transfer", reference: "TRX-001", amountMinor: 5_000 },
    ],
    generatedAt: "2026-12-01",
  });
  const pdfText = pdf.toString("latin1");
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(pdfText.includes(invoiceNumber));
  assert.ok((pdfText.match(/\/Type \/Page\b/g) || []).length >= 2);
});
