import { z } from "zod";

const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
const dateSchema = z.iso.date();
const moneySchema = z.string().trim().min(1).max(24).regex(/^\d+(?:\.\d{1,3})?$/);
const paymentMethodSchema = z.enum(["cash", "bank_transfer", "card", "mobile_money", "cheque", "other"]);
const optionalText = (max) => z.string().trim().max(max).optional().default("");

export const listInvoicesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  studentId: objectIdSchema.optional(),
}).strict();

export const listFinanceTransactionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(200).regex(/^[A-Za-z0-9_-]+$/).optional(),
}).strict();

export const financeTransactionCursorSchema = z.object({
  createdAt: z.iso.datetime(),
  id: objectIdSchema,
}).strict();

export const createInvoiceSchema = z.object({
  studentMembershipId: objectIdSchema,
  dueDate: dateSchema,
  items: z.array(z.object({
    description: z.string().trim().min(1).max(160),
    quantity: z.number().int().min(1).max(10000),
    unitAmount: moneySchema,
  }).strict()).min(1).max(20),
  note: optionalText(1000),
}).strict();

export const createPaymentSchema = z.object({
  amount: moneySchema,
  paidOn: dateSchema,
  method: paymentMethodSchema,
  reference: optionalText(100),
  note: optionalText(500),
}).strict();

export const updatePaymentSchema = z.object({
  amount: moneySchema.optional(),
  paidOn: dateSchema.optional(),
  method: paymentMethodSchema.optional(),
  reference: z.string().trim().max(100).optional(),
  note: z.string().trim().max(500).optional(),
}).strict().refine((updates) => Object.keys(updates).length > 0, {
  message: "At least one payment field is required",
});

export const updateTeacherRateSchema = z.object({
  amountPerSession: moneySchema,
}).strict();

export const createSalaryPayoutSchema = z.object({
  amount: moneySchema,
  paidOn: dateSchema,
  method: paymentMethodSchema,
  reference: optionalText(100),
  note: optionalText(500),
}).strict();

export const financeIdParamsSchema = z.object({
  invoiceId: objectIdSchema.optional(),
  paymentId: objectIdSchema.optional(),
  teacherId: objectIdSchema.optional(),
}).strict();
