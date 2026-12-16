const mongoose = require('mongoose');

const adminCustomerLoanSchema = new mongoose.Schema(
  {
    // A: Customer Name
    name: { type: String, required: true, trim: true },
    // B: Member ID
    memberId: { type: String, required: true, unique: true, trim: true },
    // C: Group
    group: { type: String },
    // D: Mobile Number
    mobileNo: { type: String },
    // E: Location
    location: { type: String },
    // F: Loan Date
    loanDate: { type: Date },
    // G: Loan Amount
    loanAmount: { type: Number },
    // H: Monthly EMI
    monthlyEMI: { type: Number },
    // I: Pending EMI Count
    pendingEMICount: { type: Number },
    // J: Pending EMI
    pendingEMI: { type: Number },
    // K: Approx Pending Fine
    approxPendingFine: { type: Number },
    // L: Approx Pending Risk
    approxPendingRisk: { type: Number },
    // M: Total Pending
    totalPending: { type: Number },
    // N: Latest Collection Date
    latestCollectionDate: { type: Date },
    // O: Last Payment Amount
    lastPaymentAmount: { type: Number },
    // P: Loan Status
    loanStatus: { type: String },
    // Q: Remarks
    remarks: { type: String },
    // R: Payment Amount
    paymentAmount: { type: Number },
    // S: Payment EMI
    paymentEMI: { type: Number },
    // T: Fine
    fine: { type: Number },
    // U: Payment Date
    paymentDate: { type: Date },
    // V: Week 1 Staff Name
    week1StaffName: { type: String },
    // W: Week 1
    week1: { type: String },
    // X: Week 1 Status
    week1Status: { type: String },
    // Y: Week 2 Staff Name
    week2StaffName: { type: String },
    // Z: Week 2
    week2: { type: String },
    // AA: Week 2 Status
    week2Status: { type: String },
    // AB: Week 3 Staff Name
    week3StaffName: { type: String },
    // AC: Week 3
    week3: { type: String },
    // AD: Week 3 Status
    week3Status: { type: String },
    // AE: Week 4 Staff Name
    week4StaffName: { type: String },
    // AF: Week 4
    week4: { type: String },
    // Internal concurrency lease for atomic assignment creation
    assignLockUntil: { type: Date }
  },
  {
    timestamps: true,
    collection: 'adminCustomerLoans'
  }
);

const AdminCustomerLoan = mongoose.model('AdminCustomerLoan', adminCustomerLoanSchema);
AdminCustomerLoan.schema = adminCustomerLoanSchema;
module.exports = AdminCustomerLoan;
