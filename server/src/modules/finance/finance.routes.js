import { Router } from "express";
import { authenticate, authorize, requireOrganization } from "../../middleware/authenticate.js";
import { validate } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  createInvoice,
  createInvoicePayment,
  createSalaryPayout,
  downloadInvoice,
  getFinanceDashboard,
  getInvoice,
  getTeacherWallet,
  listInvoices,
  listFinanceTransactions,
  listTeacherWalletTransactions,
  listTeacherWallets,
  updateInvoicePayment,
  updateTeacherRate,
} from "./finance.controller.js";
import {
  createInvoiceSchema,
  createPaymentSchema,
  createSalaryPayoutSchema,
  financeIdParamsSchema,
  listFinanceTransactionsQuerySchema,
  listInvoicesQuerySchema,
  updatePaymentSchema,
  updateTeacherRateSchema,
} from "./finance.validator.js";

const router = Router();
router.use(authenticate, requireOrganization);

router.get("/dashboard", authorize("admin"), asyncHandler(getFinanceDashboard));
router.get(
  "/transactions",
  authorize("admin"),
  validate(listFinanceTransactionsQuerySchema, "query"),
  asyncHandler(listFinanceTransactions),
);
router.get(
  "/invoices",
  authorize("admin", "student"),
  validate(listInvoicesQuerySchema, "query"),
  asyncHandler(listInvoices),
);
router.post(
  "/invoices",
  authorize("admin"),
  validate(createInvoiceSchema),
  asyncHandler(createInvoice),
);
router.get(
  "/invoices/:invoiceId.pdf",
  authorize("admin", "student"),
  validate(financeIdParamsSchema, "params"),
  asyncHandler(downloadInvoice),
);
router.get(
  "/invoices/:invoiceId",
  authorize("admin", "student"),
  validate(financeIdParamsSchema, "params"),
  asyncHandler(getInvoice),
);
router.post(
  "/invoices/:invoiceId/payments",
  authorize("admin"),
  validate(financeIdParamsSchema, "params"),
  validate(createPaymentSchema),
  asyncHandler(createInvoicePayment),
);
router.patch(
  "/payments/:paymentId",
  authorize("admin"),
  validate(financeIdParamsSchema, "params"),
  validate(updatePaymentSchema),
  asyncHandler(updateInvoicePayment),
);

router.get("/teacher-wallet", authorize("teacher"), asyncHandler(getTeacherWallet));
router.get("/teacher-wallets", authorize("admin"), asyncHandler(listTeacherWallets));
router.get(
  "/teacher-wallets/:teacherId/transactions",
  authorize("admin"),
  validate(financeIdParamsSchema, "params"),
  asyncHandler(listTeacherWalletTransactions),
);
router.patch(
  "/teacher-wallets/:teacherId/rate",
  authorize("admin"),
  validate(financeIdParamsSchema, "params"),
  validate(updateTeacherRateSchema),
  asyncHandler(updateTeacherRate),
);
router.post(
  "/teacher-wallets/:teacherId/payouts",
  authorize("admin"),
  validate(financeIdParamsSchema, "params"),
  validate(createSalaryPayoutSchema),
  asyncHandler(createSalaryPayout),
);

export default router;
