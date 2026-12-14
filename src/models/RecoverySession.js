const mongoose = require('mongoose');

const recoverySessionSchema = new mongoose.Schema(
  {
    sessionId: { type: String, required: true, unique: true, index: true },
    agentId: { type: mongoose.Schema.Types.Mixed, ref: 'Staff', required: true, index: true },
    staffId: { type: mongoose.Schema.Types.Mixed, ref: 'Staff', index: true }, // backward-compatibility
    assignmentId: { type: mongoose.Schema.Types.Mixed, ref: 'Assignment', index: true },
    adminAssignmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'AdminTaskAssignment', index: true },
    adminLoanRef: { type: mongoose.Schema.Types.ObjectId, ref: 'AdminCustomerLoan', index: true },
    customerId: { type: mongoose.Schema.Types.Mixed, ref: 'Customer' },
    customerRefId: { type: String, default: '', index: true },
    customerName: { type: String, default: '' },
    loanId: { type: mongoose.Schema.Types.Mixed, ref: 'Loan' },
    startTime: { type: Date, required: true, default: Date.now },
    endTime: { type: Date, default: null },
    durationSeconds: { type: Number, default: 0 },
    distanceMeters: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED'],
      default: 'ACTIVE',
      index: true
    },
    outcome: {
      type: String,
      enum: [
        'PENDING',
        'CUSTOMER_CONTACTED',
        'PAYMENT_PROMISED',
        'PAYMENT_COLLECTED',
        'CUSTOMER_UNAVAILABLE',
        'FOLLOW_UP_REQUIRED'
      ],
      default: 'PENDING'
    },
    paymentAmount: { type: Number, default: 0 },
    promiseDate: { type: Date, default: null },
    visitNotes: { type: String, default: '' },
    isReportSubmitted: { type: Boolean, default: false },
    area: { type: String, default: '' },
    cases: [{
      _id: false,
      assignmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Assignment' },
      customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
      loanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Loan' }
    }],
    startSpeedometerEvidenceId: { type: String, default: '' },
    endSpeedometerEvidenceId: { type: String, default: '' },
    proofEvidenceId: { type: String, default: '' },
    remarks: { type: String, default: '' },
    rawRemarks: { type: String, default: '' },
    nlpSummary: { type: String, default: '' },
    nlpCategory: {
      type: String,
      enum: ['PAID', 'PROMISED', 'UNAVAILABLE', 'REFUSED', 'GENERAL', ''],
      default: '',
    },
    nlpDetails: { type: mongoose.Schema.Types.Mixed, default: {} },
    vehicleType: { type: String, default: '' },
    vehicleNumber: { type: String, default: '' },
    deviceSessionId: { type: String, default: '' },
    statsIncremented: { type: Boolean, default: false, index: true },
    processedBatchIds: [{ type: String }],
    movingSeconds: { type: Number, default: null },
    idleSeconds: { type: Number, default: null },
    unknownSeconds: { type: Number, default: null },
    startAddress: { type: String, default: '' },
    endAddress: { type: String, default: '' },
    startLocation: { latitude: { type: Number }, longitude: { type: Number }, accuracy: { type: Number, default: 0 } },
    endLocation: { latitude: { type: Number }, longitude: { type: Number }, accuracy: { type: Number, default: 0 } },
    // --- New fields (additive) ---
    customerMet: { type: Boolean, default: null },
    customerNames: [{ type: String }],
    metAt: { type: Date },
    notMetReason: { type: String, default: '' },
    nextFollowUpDate: { type: String, default: '' },
    plannedLocation: {
      name: { type: String },
      latitude: { type: Number },
      longitude: { type: Number }
    },
    plannedPersonCount: { type: Number },
    plannedNames: [{ type: String }],
    voicePath: { type: String, default: '' },
    voiceDurationSeconds: { type: Number },
    visitRemarks: { type: String, default: '' },
    recoveryForm: {
      type: new mongoose.Schema(
        {
          // Legacy fields (kept for older records)
          visitsCount: { type: Number },
          visitsMetCount: { type: Number },
          amountCollected: { type: Number },
          nextVisitDate: { type: String },
          addressNotFound: { type: Boolean },
          // Shared / current Met form fields
          timesAssigned: { type: Number },
          timesMet: { type: Number },
          paymentStatus: {
            type: String,
            enum: ['FULLY_PAID', 'PARTIALLY_PAID', 'NOT_PAID'],
          },
          amountPaid: { type: Number },
          promisedPaymentDate: { type: String },
          promisedAmount: { type: Number },
          followUpMentioned: { type: Boolean },
          followUpDate: { type: String },
          customerConversationRemarks: { type: String },
          submittedAt: { type: Date }
        },
        { _id: false }
      ),
      default: undefined
    }
  },
  { timestamps: true }
);

recoverySessionSchema.index(
  { deviceSessionId: 1 },
  {
    unique: true,
    sparse: true,
    partialFilterExpression: { deviceSessionId: { $type: 'string', $gt: '' } }
  }
);

recoverySessionSchema.pre('save', function (next) {
  // Sync staffId from agentId or vice-versa for full backward compatibility
  if (this.agentId && !this.staffId) {
    this.staffId = this.agentId;
  } else if (this.staffId && !this.agentId) {
    this.agentId = this.staffId;
  }
  next();
});

const RecoverySession = mongoose.model('RecoverySession', recoverySessionSchema);
RecoverySession.schema = recoverySessionSchema;
module.exports = RecoverySession;
