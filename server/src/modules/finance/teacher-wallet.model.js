import mongoose from "mongoose";

const teacherWalletSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    teacher: { type: mongoose.Schema.Types.ObjectId, ref: "Membership", required: true },
    currency: { type: String, enum: ["NGN"], default: "NGN", required: true },
    ratePerSessionMinor: { type: Number, default: null, min: 1, max: Number.MAX_SAFE_INTEGER },
    balanceMinor: { type: Number, default: 0, min: 0, max: Number.MAX_SAFE_INTEGER },
  },
  { timestamps: true, strict: "throw" },
);

teacherWalletSchema.index({ organization: 1, teacher: 1 }, { unique: true });

const teacherWalletTransactionSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    wallet: { type: mongoose.Schema.Types.ObjectId, ref: "TeacherWallet", required: true },
    teacher: { type: mongoose.Schema.Types.ObjectId, ref: "Membership", required: true },
    type: { type: String, enum: ["session_credit", "salary_payout"], required: true },
    amountMinor: { type: Number, required: true, min: 1, max: Number.MAX_SAFE_INTEGER },
    currency: { type: String, enum: ["NGN"], required: true },
    sourceAttendance: { type: mongoose.Schema.Types.ObjectId, ref: "ClassAttendance" },
    schoolClass: { type: mongoose.Schema.Types.ObjectId, ref: "SchoolClass" },
    sessionDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    effectiveDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    method: { type: String, enum: ["cash", "bank_transfer", "card", "mobile_money", "cheque", "other"] },
    reference: { type: String, trim: true, maxlength: 100, default: "" },
    note: { type: String, trim: true, maxlength: 500, default: "" },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Membership", required: true },
  },
  { timestamps: true, strict: "throw" },
);

teacherWalletTransactionSchema.index({ organization: 1, teacher: 1, createdAt: -1 });
teacherWalletTransactionSchema.index({ organization: 1, createdAt: -1, _id: -1 });
teacherWalletTransactionSchema.index(
  { organization: 1, sourceAttendance: 1 },
  { unique: true, partialFilterExpression: { sourceAttendance: { $type: "objectId" } } },
);

export const TeacherWallet = mongoose.model("TeacherWallet", teacherWalletSchema);
export const TeacherWalletTransaction = mongoose.model("TeacherWalletTransaction", teacherWalletTransactionSchema);
