import { TeacherWallet, TeacherWalletTransaction } from "./teacher-wallet.model.js";
import { HttpError } from "../../utils/http-error.js";

export async function creditCompletedSession({
  organizationId,
  teacherId,
  attendance,
  schoolClass,
  recordedBy,
  session,
}) {
  const existing = await TeacherWalletTransaction.findOne({
    organization: organizationId,
    sourceAttendance: attendance._id,
  }).session(session);
  if (existing) return existing;

  const wallet = await TeacherWallet.findOne({
    organization: organizationId,
    teacher: teacherId,
  }).session(session);
  if (!wallet?.ratePerSessionMinor) {
    throw new HttpError(409, "The assigned teacher needs an admin-configured session rate before this class can be marked completed.");
  }
  if (wallet.balanceMinor + wallet.ratePerSessionMinor > Number.MAX_SAFE_INTEGER) {
    throw new HttpError(409, "The teacher wallet balance has reached the supported limit.");
  }

  const [transaction] = await TeacherWalletTransaction.create([{
    organization: organizationId,
    wallet: wallet._id,
    teacher: teacherId,
    type: "session_credit",
    amountMinor: wallet.ratePerSessionMinor,
    currency: "NGN",
    sourceAttendance: attendance._id,
    schoolClass: schoolClass._id,
    sessionDate: attendance.sessionDate,
    effectiveDate: attendance.sessionDate,
    note: schoolClass.name,
    recordedBy,
  }], { session });

  const result = await TeacherWallet.updateOne(
    {
      _id: wallet._id,
      balanceMinor: { $lte: Number.MAX_SAFE_INTEGER - wallet.ratePerSessionMinor },
    },
    { $inc: { balanceMinor: wallet.ratePerSessionMinor } },
    { session },
  );
  if (result.modifiedCount !== 1) {
    throw new HttpError(409, "The teacher wallet could not be credited. Try recording the session again.");
  }
  return transaction;
}

export async function recordSalaryPayout({
  organizationId,
  teacherId,
  amountMinor,
  effectiveDate,
  method,
  reference,
  note,
  recordedBy,
  session,
}) {
  const wallet = await TeacherWallet.findOne({
    organization: organizationId,
    teacher: teacherId,
  }).session(session);
  if (!wallet) {
    throw new HttpError(409, "Configure the teacher's session rate before paying a salary.");
  }
  if (amountMinor > wallet.balanceMinor) {
    throw new HttpError(409, "Payout amount exceeds the teacher's available wallet balance.");
  }

  const updatedWallet = await TeacherWallet.findOneAndUpdate(
    {
      _id: wallet._id,
      organization: organizationId,
      balanceMinor: { $gte: amountMinor },
    },
    { $inc: { balanceMinor: -amountMinor } },
    { new: true, session },
  );
  if (!updatedWallet) {
    throw new HttpError(409, "The teacher wallet balance changed. Refresh and try again.");
  }

  const [transaction] = await TeacherWalletTransaction.create([{
    organization: organizationId,
    wallet: wallet._id,
    teacher: teacherId,
    type: "salary_payout",
    amountMinor,
    currency: "NGN",
    effectiveDate,
    method,
    reference,
    note,
    recordedBy,
  }], { session });
  return transaction;
}
