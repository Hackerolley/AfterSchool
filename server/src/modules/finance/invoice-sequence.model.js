import mongoose from "mongoose";

const invoiceSequenceSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    year: { type: Number, required: true, min: 2000, max: 9999 },
    sequence: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, strict: "throw" },
);

invoiceSequenceSchema.index({ organization: 1, year: 1 }, { unique: true });

export const InvoiceSequence = mongoose.model("InvoiceSequence", invoiceSequenceSchema);
