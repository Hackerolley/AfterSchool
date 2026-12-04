import mongoose from "mongoose";

const invoiceItemSchema = new mongoose.Schema(
  {
    description: { type: String, required: true, trim: true, maxlength: 160 },
    quantity: { type: Number, required: true, min: 1, max: 10000 },
    unitAmountMinor: { type: Number, required: true, min: 1, max: Number.MAX_SAFE_INTEGER },
    totalMinor: { type: Number, required: true, min: 1, max: Number.MAX_SAFE_INTEGER },
  },
  { _id: false, strict: "throw" },
);

const studentInvoiceSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true, index: true },
    invoiceNumber: { type: String, required: true, trim: true, maxlength: 32 },
    student: { type: mongoose.Schema.Types.ObjectId, ref: "Membership", required: true },
    countryCode: { type: String, required: true, match: /^[A-Z]{2}$/ },
    currency: { type: String, required: true, match: /^[A-Z]{3}$/ },
    issueDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    dueDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    items: { type: [invoiceItemSchema], required: true, validate: (items) => items.length > 0 },
    totalMinor: { type: Number, required: true, min: 1, max: Number.MAX_SAFE_INTEGER },
    paidMinor: { type: Number, default: 0, min: 0, max: Number.MAX_SAFE_INTEGER },
    note: { type: String, trim: true, maxlength: 1000, default: "" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "Membership", required: true },
  },
  { timestamps: true, strict: "throw" },
);

studentInvoiceSchema.index({ organization: 1, invoiceNumber: 1 }, { unique: true });
studentInvoiceSchema.index({ organization: 1, student: 1, createdAt: -1 });

export const StudentInvoice = mongoose.model("StudentInvoice", studentInvoiceSchema);
