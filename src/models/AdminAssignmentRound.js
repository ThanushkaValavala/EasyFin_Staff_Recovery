const mongoose = require('mongoose');

const adminAssignmentRoundSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: 'assignmentRound',
      trim: true,
    },
    currentRound: {
      type: Number,
      default: 1,
      min: 1,
    },
    assignedStaffIds: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'Staff',
        },
      ],
      default: [],
    },
  },
  {
    timestamps: true,
    collection: 'adminAssignmentRounds',
  }
);

const AdminAssignmentRound = mongoose.model('AdminAssignmentRound', adminAssignmentRoundSchema);
AdminAssignmentRound.schema = adminAssignmentRoundSchema;
module.exports = AdminAssignmentRound;
