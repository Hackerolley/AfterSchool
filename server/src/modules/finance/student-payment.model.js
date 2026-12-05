import mongoose from "mongoose";

const paymentMethodValues = ["cash", "bank_transfer", "card", "mobile_money", "cheque", "other"];

const studentPaymentSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true, index: true },
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: "StudentInvoice", required: true },
    student: { type: mongoose.Schema.Types.ObjectId, ref: "Membership", required: true },
    currency: { type: String, required: true, match: /^[A-Z]{3}$/ },
    amountMinor: { type: Number, required: true, min: 1, max: Number.MAX_SAFE_INTEGER },
    paidOn: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    method: { type: String, enum: paymentMethodValues, required: true },
    reference: { type: String, trim: true, maxlength: 100, default: "" },
    note: { type: String, trim: true, maxlength: 500, default: "" },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Membership", required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Membership", required: true },
  },
  { timestamps: true, strict: "throw" },
);

studentPaymentSchema.index({ organization: 1, invoice: 1, paidOn: -1 });
studentPaymentSchema.index({ organization: 1, createdAt: -1, _id: -1 });

export const StudentPayment = mongoose.model("StudentPayment", studentPaymentSchema);
export { paymentMethodValues };
