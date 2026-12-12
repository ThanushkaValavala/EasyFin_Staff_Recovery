const mongoose = require('mongoose');

const adminTaskAssignmentSchema = new mongoose.Schema(
  {
    loanRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AdminCustomerLoan',
      required: true,
    },
    memberId: {
      type: String,
      trim: true,
      default: '',
    },
    staffId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Staff',
      required: true,
    },
    staffName: {
      type: String,
      trim: true,
      default: '',
    },
    employeeId: {
      type: String,
      trim: true,
      default: '',
    },
    assignedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
    },
    assignedByName: {
      type: String,
      trim: true,
      default: '',
    },
    status: {
      type: String,
      default: 'Assigned',
      trim: true,
    },
    completedAt: {
      type: Date,
    },
    round: {
      type: Number,
    },
    metSessionIds: {
      type: [String],
      default: [],
    },
  },
  {
    timestamps: true,
    collection: 'adminTaskAssignments',
  }
);

adminTaskAssignmentSchema.index({ loanRef: 1, staffId: 1 }, { unique: true });

const AdminTaskAssignment = mongoose.model('AdminTaskAssignment', adminTaskAssignmentSchema);
AdminTaskAssignment.schema = adminTaskAssignmentSchema;
module.exports = AdminTaskAssignment;
