import mongoose from "mongoose";
import { Membership } from "../memberships/membership.model.js";
import { StudentProfile } from "../students/student-profile.model.js";
import { HttpError } from "../../utils/http-error.js";
import { localDateTimeInZone } from "../../utils/time-zone.js";
import { paginationResult } from "../../utils/pagination.js";
import { recordSalaryPayout } from "./finance.service.js";
import { createStudentInvoicePdf } from "./invoice.pdf.js";
import { InvoiceSequence } from "./invoice-sequence.model.js";
import { getStudentCurrency, moneyToMinorUnits } from "./finance-money.js";
import { StudentInvoice } from "./student-invoice.model.js";
import { StudentPayment } from "./student-payment.model.js";
import { TeacherWallet, TeacherWalletTransaction } from "./teacher-wallet.model.js";

function fullName(user) {
  return [user?.firstName, user?.lastName].filter(Boolean).join(" ") || "Student";
}

function todayInSchoolTimeZone(organization) {
  return localDateTimeInZone(new Date(), organization.timeZone || "UTC").date;
}

function invoiceStatus(invoice, today) {
  const balanceMinor = Math.max(0, invoice.totalMinor - invoice.paidMinor);
  if (balanceMinor === 0) return "paid";
  if (invoice.dueDate < today) return "overdue";
  if (invoice.paidMinor > 0) return "partially_paid";
  return "unpaid";
}

function invoiceSummary(invoice, today) {
  return {
    ...invoice,
    balanceMinor: Math.max(0, invoice.totalMinor - invoice.paidMinor),
    status: invoiceStatus(invoice, today),
  };
}

async function findInvoice(req, invoiceId, { populateStudent = false } = {}) {
  let query = StudentInvoice.findOne({
    _id: invoiceId,
    organization: req.organization._id,
  });
  if (populateStudent) {
    query = query.populate({
      path: "student",
      select: "user",
      populate: { path: "user", select: "firstName lastName email" },
    });
  }
  const invoice = await query.lean();
  if (!invoice) throw new HttpError(404, "Invoice not found");
  if (
    req.membership.role === "student"
    && (invoice.student?._id || invoice.student).toString() !== req.membership._id.toString()
  ) {
    throw new HttpError(404, "Invoice not found");
  }
  return invoice;
}

export async function listInvoices(req, res) {
  const { page, limit, studentId } = req.validatedQuery;
  const filter = { organization: req.organization._id };
  if (req.membership.role === "student") {
    filter.student = req.membership._id;
  } else if (studentId) {
    filter.student = studentId;
  }
  const [invoices, total] = await Promise.all([
    StudentInvoice.find(filter)
      .populate({
        path: "student",
        select: "user",
        populate: { path: "user", select: "firstName lastName email" },
      })
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    StudentInvoice.countDocuments(filter),
  ]);
  const today = todayInSchoolTimeZone(req.organization);
  res.set("Cache-Control", "private, no-store");
  res.json({
    success: true,
    data: invoices.map((invoice) => ({
      ...invoiceSummary(invoice, today),
      studentName: fullName(invoice.student?.user),
      studentEmail: invoice.student?.user?.email || "",
    })),
    pagination: paginationResult(page, limit, total),
  });
}

export async function createInvoice(req, res) {
  const [student, profile] = await Promise.all([
    Membership.findOne({
      _id: req.body.studentMembershipId,
      organization: req.organization._id,
      role: "student",
    }).populate("user", "firstName lastName email"),
    StudentProfile.findOne({
      organization: req.organization._id,
      membership: req.body.studentMembershipId,
    }).select("countryOfResidence studentNumber"),
  ]);
  if (!student || !profile) throw new HttpError(404, "Student profile not found");
  const { countryCode, currency } = getStudentCurrency(profile.countryOfResidence);
  const items = req.body.items.map((item) => {
    const unitAmountMinor = moneyToMinorUnits(item.unitAmount, currency, "Item amount");
    const totalMinor = unitAmountMinor * item.quantity;
    if (!Number.isSafeInteger(totalMinor)) {
      throw new HttpError(400, "An invoice item total is outside the supported limit.");
    }
    return {
      description: item.description,
      quantity: item.quantity,
      unitAmountMinor,
      totalMinor,
    };
  });
  const totalMinor = items.reduce((total, item) => total + item.totalMinor, 0);
  if (!Number.isSafeInteger(totalMinor)) {
    throw new HttpError(400, "The invoice total is outside the supported limit.");
  }

  const issueDate = todayInSchoolTimeZone(req.organization);
  const year = Number(issueDate.slice(0, 4));
  const sequence = await InvoiceSequence.findOneAndUpdate(
    { organization: req.organization._id, year },
    { $inc: { sequence: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
  const invoiceNumber = `INV-${year}-${String(sequence.sequence).padStart(6, "0")}`;
  const [invoice] = await StudentInvoice.create([{
    organization: req.organization._id,
    invoiceNumber,
    student: student._id,
    countryCode,
    currency,
    issueDate,
    dueDate: req.body.dueDate,
    items,
    totalMinor,
    createdBy: req.membership._id,
    note: req.body.note,
  }]);

  res.set("Cache-Control", "private, no-store");
  res.status(201).json({
    success: true,
    data: {
      ...invoiceSummary(invoice.toObject(), issueDate),
      studentName: fullName(student.user),
      studentEmail: student.user.email,
      studentNumber: profile.studentNumber || "",
    },
  });
}

export async function getInvoice(req, res) {
  const invoice = await findInvoice(req, req.params.invoiceId, { populateStudent: true });
  const payments = await StudentPayment.find({
    organization: req.organization._id,
    invoice: invoice._id,
  })
    .populate({
      path: "recordedBy",
      select: "user",
      populate: { path: "user", select: "firstName lastName" },
    })
    .sort({ paidOn: -1, createdAt: -1 })
    .lean();
  const today = todayInSchoolTimeZone(req.organization);
  res.set("Cache-Control", "private, no-store");
  res.json({
    success: true,
    data: {
      ...invoiceSummary(invoice, today),
      studentName: fullName(invoice.student?.user),
      studentEmail: invoice.student?.user?.email || "",
      payments: payments.map((payment) => ({
        ...payment,
        recordedByName: fullName(payment.recordedBy?.user),
      })),
    },
  });
}

export async function downloadInvoice(req, res) {
  const invoice = await findInvoice(req, req.params.invoiceId, { populateStudent: true });
  const [profile, payments] = await Promise.all([
    StudentProfile.findOne({
      organization: req.organization._id,
      membership: invoice.student._id,
    }).select("studentNumber"),
    StudentPayment.find({
      organization: req.organization._id,
      invoice: invoice._id,
    }).sort({ paidOn: 1, createdAt: 1 }).lean(),
  ]);
  const today = todayInSchoolTimeZone(req.organization);
  const pdf = await createStudentInvoicePdf({
    invoice: invoiceSummary(invoice, today),
    student: {
      name: fullName(invoice.student?.user),
      email: invoice.student?.user?.email || "",
      studentNumber: profile?.studentNumber || "",
    },
    school: {
      name: req.organization.name,
      logoUrl: req.organization.logoUrl || "",
    },
    payments,
    generatedAt: today,
  });
  const filename = `${invoice.invoiceNumber.toLowerCase()}.pdf`;
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(pdf);
}

export async function createInvoicePayment(req, res) {
  const session = await mongoose.startSession();
  let payment;
  try {
    await session.withTransaction(async () => {
      const invoice = await StudentInvoice.findOne({
        _id: req.params.invoiceId,
        organization: req.organization._id,
      }).session(session);
      if (!invoice) throw new HttpError(404, "Invoice not found");
      const amountMinor = moneyToMinorUnits(req.body.amount, invoice.currency, "Payment amount");
      if (amountMinor > invoice.totalMinor - invoice.paidMinor) {
        throw new HttpError(409, "Payment amount exceeds the invoice balance.");
      }
      const updatedInvoice = await StudentInvoice.findOneAndUpdate(
        {
          _id: invoice._id,
          organization: req.organization._id,
          paidMinor: { $lte: invoice.totalMinor - amountMinor },
        },
        { $inc: { paidMinor: amountMinor } },
        { new: true, session },
      );
      if (!updatedInvoice) throw new HttpError(409, "The invoice balance changed. Refresh and try again.");
      [payment] = await StudentPayment.create([{
        organization: req.organization._id,
        invoice: invoice._id,
        student: invoice.student,
        currency: invoice.currency,
        amountMinor,
        paidOn: req.body.paidOn,
        method: req.body.method,
        reference: req.body.reference,
        note: req.body.note,
        recordedBy: req.membership._id,
        updatedBy: req.membership._id,
      }], { session });
    });
  } finally {
    await session.endSession();
  }
  res.set("Cache-Control", "private, no-store");
  res.status(201).json({ success: true, data: payment });
}

export async function updateInvoicePayment(req, res) {
  const session = await mongoose.startSession();
  let payment;
  try {
    await session.withTransaction(async () => {
      const currentPayment = await StudentPayment.findOne({
        _id: req.params.paymentId,
        organization: req.organization._id,
      }).session(session);
      if (!currentPayment) throw new HttpError(404, "Payment record not found");
      const invoice = await StudentInvoice.findOne({
        _id: currentPayment.invoice,
        organization: req.organization._id,
      }).session(session);
      if (!invoice) throw new HttpError(404, "Invoice not found");

      const amountMinor = req.body.amount === undefined
        ? currentPayment.amountMinor
        : moneyToMinorUnits(req.body.amount, invoice.currency, "Payment amount");
      const delta = amountMinor - currentPayment.amountMinor;
      if (delta !== 0) {
        const filter = {
          _id: invoice._id,
          organization: req.organization._id,
          paidMinor: delta > 0
            ? { $lte: invoice.totalMinor - delta }
            : { $gte: -delta },
        };
        const updatedInvoice = await StudentInvoice.findOneAndUpdate(
          filter,
          { $inc: { paidMinor: delta } },
          { new: true, session },
        );
        if (!updatedInvoice) {
          throw new HttpError(409, "The updated payment would make the invoice balance invalid.");
        }
      }

      const updates = { updatedBy: req.membership._id, amountMinor };
      for (const field of ["paidOn", "method", "reference", "note"]) {
        if (req.body[field] !== undefined) updates[field] = req.body[field];
      }
      payment = await StudentPayment.findOneAndUpdate(
        { _id: currentPayment._id, organization: req.organization._id },
        { $set: updates },
        { new: true, runValidators: true, session },
      );
    });
  } finally {
    await session.endSession();
  }
  res.set("Cache-Control", "private, no-store");
  res.json({ success: true, data: payment });
}

function walletSummary(wallet) {
  return {
    _id: wallet?._id,
    currency: "NGN",
    ratePerSessionMinor: wallet?.ratePerSessionMinor ?? null,
    balanceMinor: wallet?.balanceMinor ?? 0,
  };
}

export async function listTeacherWallets(req, res) {
  const teachers = await Membership.find({
    organization: req.organization._id,
    role: "teacher",
  })
    .populate("user", "firstName lastName email")
    .sort({ status: 1, createdAt: -1, _id: 1 })
    .lean();
  const wallets = await TeacherWallet.find({
    organization: req.organization._id,
    teacher: { $in: teachers.map(({ _id }) => _id) },
  }).lean();
  const walletByTeacher = new Map(wallets.map((wallet) => [wallet.teacher.toString(), wallet]));
  res.set("Cache-Control", "private, no-store");
  res.json({
    success: true,
    data: teachers.map((teacher) => ({
      teacherId: teacher._id,
      teacherName: fullName(teacher.user),
      teacherEmail: teacher.user?.email || "",
      membershipStatus: teacher.status,
      ...walletSummary(walletByTeacher.get(teacher._id.toString())),
    })),
  });
}

export async function getTeacherWallet(req, res) {
  const wallet = await TeacherWallet.findOne({
    organization: req.organization._id,
    teacher: req.membership._id,
  }).lean();
  const transactions = wallet
    ? await TeacherWalletTransaction.find({
      organization: req.organization._id,
      teacher: req.membership._id,
    })
      .populate("schoolClass", "name")
      .sort({ createdAt: -1, _id: -1 })
      .limit(200)
      .lean()
    : [];
  res.set("Cache-Control", "private, no-store");
  res.json({ success: true, data: { wallet: walletSummary(wallet), transactions } });
}

export async function listTeacherWalletTransactions(req, res) {
  const teacher = await Membership.findOne({
    _id: req.params.teacherId,
    organization: req.organization._id,
    role: "teacher",
  }).select("_id");
  if (!teacher) throw new HttpError(404, "Teacher not found");
  const transactions = await TeacherWalletTransaction.find({
    organization: req.organization._id,
    teacher: teacher._id,
  })
    .populate("schoolClass", "name")
    .sort({ createdAt: -1, _id: -1 })
    .limit(200)
    .lean();
  res.set("Cache-Control", "private, no-store");
  res.json({ success: true, data: transactions });
}

export async function updateTeacherRate(req, res) {
  const teacher = await Membership.findOne({
    _id: req.params.teacherId,
    organization: req.organization._id,
    role: "teacher",
  }).select("_id");
  if (!teacher) throw new HttpError(404, "Teacher not found");
  const ratePerSessionMinor = moneyToMinorUnits(req.body.amountPerSession, "NGN", "Session rate");
  const wallet = await TeacherWallet.findOneAndUpdate(
    { organization: req.organization._id, teacher: teacher._id },
    { $set: { currency: "NGN", ratePerSessionMinor } },
    { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true },
  );
  res.set("Cache-Control", "private, no-store");
  res.json({ success: true, data: walletSummary(wallet.toObject()) });
}

export async function createSalaryPayout(req, res) {
  const teacher = await Membership.findOne({
    _id: req.params.teacherId,
    organization: req.organization._id,
    role: "teacher",
  }).select("_id");
  if (!teacher) throw new HttpError(404, "Teacher not found");
  const amountMinor = moneyToMinorUnits(req.body.amount, "NGN", "Payout amount");
  const session = await mongoose.startSession();
  let transaction;
  try {
    await session.withTransaction(async () => {
      transaction = await recordSalaryPayout({
        organizationId: req.organization._id,
        teacherId: teacher._id,
        amountMinor,
        effectiveDate: req.body.paidOn,
        method: req.body.method,
        reference: req.body.reference,
        note: req.body.note,
        recordedBy: req.membership._id,
        session,
      });
    });
  } finally {
    await session.endSession();
  }
  res.set("Cache-Control", "private, no-store");
  res.status(201).json({ success: true, data: transaction });
}

