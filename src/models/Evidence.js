const mongoose = require('mongoose');

const evidenceSchema = new mongoose.Schema(
  {
    evidenceId: { type: String, required: true, unique: true, index: true },
    sessionId: { type: String, required: true, index: true },
    agentId: { type: mongoose.Schema.Types.Mixed, ref: 'Staff', index: true },
    staffId: { type: mongoose.Schema.Types.Mixed, ref: 'Staff', required: true, index: true },
    customerId: { type: mongoose.Schema.Types.Mixed, ref: 'Customer' },
    customerRefId: { type: String, default: '' },
    kind: { type: String, enum: ['EVIDENCE', 'START_SPEEDOMETER', 'END_SPEEDOMETER', 'ROUTE', 'RECOVERY_PROOF'], default: 'EVIDENCE', index: true },
    fileName: { type: String, required: true },
    originalName: { type: String, default: 'photo.jpg' },
    filePath: { type: String, default: '' },
    fileSize: { type: Number, default: 0 },
    mimeType: { type: String, default: 'image/jpeg' },
    caption: { type: String, default: 'Recovery Evidence' },
    latitude: { type: Number, default: 0 },
    longitude: { type: Number, default: 0 },
    capturedAt: { type: Date, default: Date.now },
    storagePath: { type: String, default: '' },
    data: { type: Buffer, select: false }
  },
  { timestamps: true }
);

evidenceSchema.pre('save', function (next) {
  if (this.agentId && !this.staffId) {
    this.staffId = this.agentId;
  } else if (this.staffId && !this.agentId) {
    this.agentId = this.staffId;
  }
  next();
});

const Evidence = mongoose.model('Evidence', evidenceSchema);
Evidence.schema = evidenceSchema;
module.exports = Evidence;