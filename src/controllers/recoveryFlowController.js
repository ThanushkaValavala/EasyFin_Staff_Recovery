const mongoose = require('mongoose');
const https = require('https');
const { v4: uuidv4 } = require('uuid');

const { getIsConnected } = require('../config/db');
const rules = require('../services/recoveryRules');
const { getVisitStats } = require('../services/customerVisitStats');
const { summarize } = require('../services/nlpSummarizer');
const storage = require('../services/storage');
const evidenceController = require('./evidenceController');

const PHOTO_BUCKET = process.env.SUPABASE_PHOTO_BUCKET || 'photos';
const VOICE_BUCKET = process.env.SUPABASE_VOICE_BUCKET || 'voices';
const MAX_VISIT_REMARKS_LENGTH = 1000;
const SPEEDOMETER_REQUIRED = process.env.SPEEDOMETER_REQUIRED === 'true';

// Monkey-patch evidenceController.uploadEvidence to handle ROUTE evidence photos with Supabase storage
const originalUploadEvidence = evidenceController.uploadEvidence;
evidenceController.uploadEvidence = async (req, res) => {
  const kind = (req.body && req.body.kind) || 'EVIDENCE';
  if (kind === 'ROUTE' || req.body?.kind === 'ROUTE') {
    try {
      if (!req.models && !getIsConnected()) {
        return res.status(503).json({ success: false, message: 'Database not connected.' });
      }
      const { sessionId } = req.params;
      const agentId = (req.agent && req.agent._id) || (req.staff && req.staff._id);
      const staffId = agentId ? agentId.toString() : (req.staff && req.staff._id ? req.staff._id.toString() : '');
      if (!req.file) {
        return res.status(400).json({ success: false, message: 'No photo file received.' });
      }
      const slug = branchSlug(req);
      const evidence = await saveImage({
        file: req.file,
        sessionId,
        branchSlug: slug,
        staffId,
        agentId,
        kind: 'ROUTE',
        location: parseJson(req.body.location, null),
        models: req.models,
      });
      return res.status(201).json({ success: true, message: 'Route map snapshot saved.', evidence });
    } catch (err) {
      console.error('Route evidence upload error:', err.message);
      return res.status(500).json({ success: false, message: 'Could not save route snapshot.' });
    }
  }
  return originalUploadEvidence(req, res);
};

const fail = (res, code, message) => res.status(code).json({ success: false, message });

const parseJson = (v, fallback) => {
  if (v && typeof v === 'object') return v;
  try { return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
};

/**
 * Parse and validate the customerMet block from a request body.
 * Returns { ok: true, customerMet, customerNames, metAt, notMetReason }
 * or      { ok: false, status, message } on validation failure.
 * Returns { ok: null } when customerMet is absent (older-app path).
 *
 * hasVoice: true when a voice file is present (satisfies notMet requirement).
 */
const parseCustomerMetBlock = (body, hasVoice = false) => {
  const rawCm = body.customerMet;
  if (rawCm === undefined || rawCm === null || rawCm === '') return { ok: null };

  let customerMet;
  if (rawCm === true  || rawCm === 'true')  customerMet = true;
  else if (rawCm === false || rawCm === 'false') customerMet = false;
  else return { ok: false, status: 400, message: 'customerMet must be true or false.' };

  // customerNames: accept JSON string or array; trim; drop empties; cap at 5; each max 60 chars
  let rawNames = parseJson(body.customerNames, body.customerNames);
  if (!Array.isArray(rawNames)) rawNames = rawNames ? [String(rawNames)] : [];
  const customerNames = rawNames
    .map((n) => String(n).trim().slice(0, 60))
    .filter((n) => n.length > 0)
    .slice(0, 5);

  // metAt: valid date only
  let metAt = null;
  if (body.metAt !== undefined && body.metAt !== null && body.metAt !== '') {
    const d = new Date(body.metAt);
    if (isNaN(d.getTime())) return { ok: false, status: 400, message: 'metAt must be a valid date.' };
    metAt = d;
  }

  // notMetReason: trimmed, max 300 chars
  let notMetReason = String(body.notMetReason || '').trim().slice(0, 300);
  const visitRemarks = String(body.visitRemarks || '').trim().slice(0, MAX_VISIT_REMARKS_LENGTH);
  if (!notMetReason && visitRemarks) {
    notMetReason = visitRemarks;
  }

  // Business rules
  if (customerMet === true && customerNames.length === 0) {
    return { ok: false, status: 400, message: 'At least one customer name is required when customerMet is true.' };
  }
  // Not met: valid if notMetReason provided OR a voice note uploaded
  if (customerMet === false && notMetReason.length === 0 && !hasVoice) {
    return { ok: false, status: 400, message: 'notMetReason or a voice note is required when customerMet is false.' };
  }

  return { ok: true, customerMet, customerNames, metAt, notMetReason };
};

/**
 * Parse and validate an optional recoveryForm payload (object or JSON string).
 * Returns { ok: null } when absent (older-app compatibility),
 *         { ok: true, recoveryForm } when valid,
 *      or { ok: false, status: 400, message } on invalid input.
 */
const validateFormAmount = (value, fieldLabel, { requirePositive = false } = {}) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return { ok: false, message: `recoveryForm.${fieldLabel} must be a non-negative number.` };
  }
  if (requirePositive && value <= 0) {
    return { ok: false, message: `recoveryForm.${fieldLabel} must be greater than 0.` };
  }
  if (Math.floor(value) > 999999999) {
    return { ok: false, message: `recoveryForm.${fieldLabel} cannot exceed 9 digits before the decimal point.` };
  }
  if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) {
    return { ok: false, message: `recoveryForm.${fieldLabel} can have at most 2 decimal places.` };
  }
  return { ok: true, value: Math.round(value * 100) / 100 };
};

const validateFormDateKey = (value, fieldLabel) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return { ok: false, message: `recoveryForm.${fieldLabel} must be in YYYY-MM-DD format.` };
  }
  const [y, m, d] = value.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return { ok: false, message: `recoveryForm.${fieldLabel} must be a valid calendar date.` };
  }
  return { ok: true, value };
};

const VALID_PAYMENT_STATUSES = new Set(['FULLY_PAID', 'PARTIALLY_PAID', 'NOT_PAID']);

const parseRecoveryForm = (raw) => {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: null };
  }

  let obj = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch (_e) {
      return { ok: false, status: 400, message: 'recoveryForm must be valid JSON.' };
    }
  }

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, status: 400, message: 'recoveryForm must be an object.' };
  }

  const paymentStatus = typeof obj.paymentStatus === 'string' ? obj.paymentStatus.trim() : '';
  if (!VALID_PAYMENT_STATUSES.has(paymentStatus)) {
    return {
      ok: false,
      status: 400,
      message: 'recoveryForm.paymentStatus must be FULLY_PAID, PARTIALLY_PAID, or NOT_PAID.',
    };
  }

  let submittedAt = new Date();
  if (obj.submittedAt !== undefined && obj.submittedAt !== null && obj.submittedAt !== '') {
    const subDate = new Date(obj.submittedAt);
    if (isNaN(subDate.getTime())) {
      return { ok: false, status: 400, message: 'recoveryForm.submittedAt must be a valid date.' };
    }
    submittedAt = subDate;
  }

  // Client-sent timesAssigned / timesMet are intentionally ignored; server derives them from DB.
  if (paymentStatus === 'FULLY_PAID') {
    const paidRes = validateFormAmount(obj.amountPaid, 'amountPaid', { requirePositive: true });
    if (!paidRes.ok) return { ok: false, status: 400, message: paidRes.message };
    return {
      ok: true,
      recoveryForm: {
        paymentStatus: 'FULLY_PAID',
        amountPaid: paidRes.value,
        promisedPaymentDate: null,
        promisedAmount: null,
        followUpMentioned: null,
        followUpDate: null,
        submittedAt,
      },
    };
  }

  if (paymentStatus === 'PARTIALLY_PAID') {
    const paidRes = validateFormAmount(obj.amountPaid, 'amountPaid', { requirePositive: true });
    if (!paidRes.ok) return { ok: false, status: 400, message: paidRes.message };

    const promDateRes = validateFormDateKey(obj.promisedPaymentDate, 'promisedPaymentDate');
    if (!promDateRes.ok) return { ok: false, status: 400, message: promDateRes.message };

    const promAmtRes = validateFormAmount(obj.promisedAmount, 'promisedAmount', { requirePositive: true });
    if (!promAmtRes.ok) return { ok: false, status: 400, message: promAmtRes.message };

    return {
      ok: true,
      recoveryForm: {
        paymentStatus: 'PARTIALLY_PAID',
        amountPaid: paidRes.value,
        promisedPaymentDate: promDateRes.value,
        promisedAmount: promAmtRes.value,
        followUpMentioned: null,
        followUpDate: null,
        submittedAt,
      },
    };
  }

  // NOT_PAID
  if (obj.amountPaid !== undefined && obj.amountPaid !== null) {
    const checkPaid = validateFormAmount(obj.amountPaid, 'amountPaid');
    if (!checkPaid.ok) return { ok: false, status: 400, message: checkPaid.message };
  }
  if (typeof obj.followUpMentioned !== 'boolean') {
    return { ok: false, status: 400, message: 'recoveryForm.followUpMentioned must be a boolean.' };
  }

  let followUpDate = null;
  if (obj.followUpMentioned === true) {
    const fupDateRes = validateFormDateKey(obj.followUpDate, 'followUpDate');
    if (!fupDateRes.ok) return { ok: false, status: 400, message: fupDateRes.message };
    followUpDate = fupDateRes.value;
  }

  return {
    ok: true,
    recoveryForm: {
      paymentStatus: 'NOT_PAID',
      amountPaid: 0,
      promisedPaymentDate: null,
      promisedAmount: null,
      followUpMentioned: obj.followUpMentioned,
      followUpDate,
      submittedAt,
    },
  };
};

const validateNextFollowUpDate = (raw) => {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: null };
  }
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return { ok: false, status: 400, message: 'nextFollowUpDate must be a valid YYYY-MM-DD date.' };
  }
  const [y, m, d] = raw.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return { ok: false, status: 400, message: 'nextFollowUpDate must be a valid calendar date.' };
  }
  const todayIst = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  if (raw < todayIst) {
    return { ok: false, status: 400, message: 'nextFollowUpDate cannot be earlier than today.' };
  }
  return { ok: true, value: raw };
};

const attachServerVisitStats = async (recoveryForm, models, customerId, excludeSessionId, visitRemarks = '') => {
  const { timesAssigned, timesMet } = await getVisitStats(models, customerId, excludeSessionId);
  return {
    ...recoveryForm,
    timesAssigned,
    timesMet,
    customerConversationRemarks: String(visitRemarks || '').trim().slice(0, MAX_VISIT_REMARKS_LENGTH),
  };
};

/**
 * Save a speedometer image. Try Supabase first; fall back to MongoDB binary.
 * Never throws — on Supabase failure falls back silently to mongo buffer storage.
 */
const saveImage = async ({ file, sessionId, branchSlug, staffId, agentId, customerId, customerRefId, kind, location, models }) => {
  const actualAgentId = agentId || staffId;
  const evidenceId = `EVID-${Date.now()}-${uuidv4().substring(0, 6)}`;
  const EvidenceModel = models && models.Evidence;

  let storagePath = '';
  let fileData = file.buffer; // default: store in mongo

  // Try Supabase upload
  try {
    const slug = branchSlug || 'default';
    const remotePath = `${slug}/${sessionId}/${kind.toLowerCase()}-${evidenceId}.jpg`;
    await storage.uploadFile(PHOTO_BUCKET, remotePath, file.buffer, file.mimetype || 'image/jpeg');
    storagePath = remotePath;
    fileData = undefined; // don't store binary in mongo when Supabase succeeds
  } catch (_err) {
    // Supabase unavailable — fall back to mongo binary (current behaviour)
    storagePath = '';
    fileData = file.buffer;
  }

  const caption =
    kind === 'START_SPEEDOMETER'
      ? 'Starting speedometer'
      : kind === 'ROUTE'
        ? 'Route map snapshot'
        : kind === 'RECOVERY_PROOF'
          ? 'Recovery proof photo'
          : 'Ending speedometer';

  return EvidenceModel.create({
    evidenceId,
    sessionId,
    agentId: actualAgentId,
    staffId: actualAgentId,
    ...(customerId !== undefined && customerId !== null ? { customerId } : {}),
    ...(customerRefId ? { customerRefId } : {}),
    kind,
    fileName: `${kind.toLowerCase()}-${evidenceId}.jpg`,
    originalName: file.originalname || 'photo.jpg',
    filePath: `/api/v1/recovery/evidence/${evidenceId}/image`,
    storagePath,
    fileSize: file.size,
    mimeType: file.mimetype,
    caption,
    latitude: Number(location && location.latitude) || 0,
    longitude: Number(location && location.longitude) || 0,
    data: fileData,
  });
};

const saveProofPhoto = async (opts) => {
  if (!opts.file) return { ok: null };
  try {
    const evidence = await saveImage({ ...opts, kind: 'RECOVERY_PROOF' });
    return { ok: true, evidence };
  } catch (_err) {
    return { ok: false };
  }
};

const getAudioContentTypeFromFilename = (filename) => {
  const match = String(filename || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = match ? `.${match[1]}` : '';
  switch (ext) {
    case '.m4a':
    case '.mp4':
      return 'audio/mp4';
    case '.aac':
      return 'audio/aac';
    case '.mp3':
      return 'audio/mpeg';
    case '.wav':
      return 'audio/wav';
    case '.caf':
      return 'audio/x-caf';
    default:
      return 'audio/mp4';
  }
};

const resolveVoiceContentType = (voiceFile) => {
  const rawType = (voiceFile && voiceFile.mimetype ? String(voiceFile.mimetype).trim().toLowerCase() : '');
  const isMissing = !rawType;
  const isOctetStream = rawType === 'application/octet-stream';
  const isM4aVariant = rawType === 'audio/m4a' ||
    rawType === 'audio/x-m4a' ||
    rawType === 'audio/mp4' ||
    rawType === 'audio/mp4a-latm' ||
    rawType.startsWith('audio/m4a;') ||
    rawType.startsWith('audio/x-m4a;') ||
    rawType.startsWith('audio/mp4;') ||
    rawType.startsWith('audio/mp4a-latm;');

  if (isMissing || isOctetStream || isM4aVariant) {
    const filename = (voiceFile && (voiceFile.originalname || voiceFile.name || voiceFile.filename)) || '';
    return getAudioContentTypeFromFilename(filename);
  }
  return rawType;
};

const logVoiceUploadError = (err) => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY || (err && err.message === 'Supabase not configured')) {
    console.error('[voice] storage not configured');
    return;
  }
  const errObj = (err instanceof Error)
    ? err
    : (err && err.error instanceof Error)
      ? err.error
      : null;
  const errName = (errObj && errObj.name) || (err && err.name) || 'Error';
  const rawMsg = (errObj && errObj.message) || (err && (err.message || err.error_description)) || (typeof err === 'string' ? err : 'Upload failed');
  const errMsg = String(rawMsg).slice(0, 120);
  console.error(`[voice] upload failed: ${errName}: ${errMsg}`);
};

/**
 * Upload voice file to Supabase.
 * Returns { success: true, voicePath } on success,
 *         { success: false } on failure (never throws).
 */
const saveVoice = async (voiceFile, sessionId, branchSlug) => {
  if (!voiceFile) return null;
  try {
    const slug = branchSlug || 'default';
    const remotePath = `${slug}/${sessionId}/voice.m4a`;
    const contentType = resolveVoiceContentType(voiceFile);

    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      logVoiceUploadError(new Error('Supabase not configured'));
      return { success: false };
    }

    const uploadRes = await storage.uploadFile(VOICE_BUCKET, remotePath, voiceFile.buffer, contentType);
    if (!uploadRes || uploadRes instanceof Error || uploadRes.error || uploadRes.success === false) {
      logVoiceUploadError(uploadRes);
      return { success: false };
    }

    return { success: true, voicePath: remotePath };
  } catch (err) {
    logVoiceUploadError(err);
    return { success: false };
  }
};

const errorMessage = (error, fallback) =>
  error && error.name === 'ValidationError' ? error.message : fallback;

// Atomically increment agent statistics after a successful recovery
async function incrementAgentStats(agentId, distanceMeters, session, models) {
  try {
    const RecoverySessionModel = models && models.RecoverySession;
    const StaffModel = models && models.Staff;
    const sessionDoc = await RecoverySessionModel.findOne({ _id: session._id });
    if (sessionDoc && sessionDoc.statsIncremented) {
      return;
    }

    const updateRes = await RecoverySessionModel.updateOne(
      { _id: session._id, statsIncremented: { $ne: true } },
      { $set: { statsIncremented: true } }
    );
    if (updateRes.modifiedCount === 0) {
      return;
    }

    const distanceKm = Number(distanceMeters) / 1000 || 0;
    const sessionIdForHistory = session.sessionId || session._id.toString();

    await StaffModel.findOneAndUpdate(
      { _id: agentId },
      {
        $inc: {
          recoveryCount: 1,
          totalDistanceKm: distanceKm,
        },
        $push: {
          recoveryHistory: {
            sessionId: sessionIdForHistory,
            completedAt: session.endTime || new Date(),
            distanceMeters: Number(distanceMeters) || 0,
            durationSeconds: session.durationSeconds || 0,
            outcome: session.nlpCategory || 'GENERAL',
            nlpSummary: session.nlpSummary || '',
            nlpCategory: session.nlpCategory || '',
          },
        },
      }
    );
  } catch (err) {
    console.error('[incrementAgentStats] Failed to update agent stats:', err.message);
  }
}

// Derive a URL-safe branch slug from req.branch (e.g. "Branch 1" -> "branch-1")
function branchSlug(req) {
  return String(req.branch || 'default').toLowerCase().replace(/\s+/g, '-');
}

// POST /recovery/start-with-photo
async function completeAdminAssignmentHook(session, models) {
  try {
    if (!session || !session.adminAssignmentId || !models || !models.AdminTaskAssignment) return;
    const { AdminTaskAssignment } = models;
    const staffFilter = session.staffId || session.agentId;
    const assignmentId = session.adminAssignmentId;
    const completedAt = session.endTime || new Date();

    await AdminTaskAssignment.updateOne(
      { _id: assignmentId, staffId: staffFilter },
      { $set: { status: 'Completed', completedAt } }
    );

    if (session.customerMet === true && session.sessionId) {
      await AdminTaskAssignment.updateOne(
        {
          _id: assignmentId,
          staffId: staffFilter,
          metSessionIds: { $ne: session.sessionId }
        },
        { $addToSet: { metSessionIds: session.sessionId } }
      );
    }
  } catch (err) {
    console.warn('[adminAssignment] completion hook error:', err.message);
  }
}

exports.startWithPhoto = async (req, res) => {
  const { RecoverySession, Assignment, AdminTaskAssignment, Evidence, TrackingPoint, Staff } = req.models || {};
  let evidence = null;
  let session = null;
  try {
    if (!req.models && !getIsConnected()) return fail(res, 503, 'Database is not connected. Try again shortly.');

    const agentId = (req.agent && req.agent._id) || (req.staff && req.staff._id);
    const staffId = agentId.toString();

    // Transport mode: WALK, BIKE, CAR, OTHER
    const vehicleTypeRaw = String(req.body.vehicleType || req.body.transportMode || '').toUpperCase().trim();
    const isWalkLike = vehicleTypeRaw === 'WALK' || vehicleTypeRaw === 'OTHER';
    const needsPhoto = vehicleTypeRaw === 'BIKE' || vehicleTypeRaw === 'CAR';

    // Vehicle validation for Bike/Car
    let vehicleNumber = '';
    if (needsPhoto) {
      const vehicle = rules.validateVehicle(vehicleTypeRaw, req.body.vehicleNumber);
      if (vehicle && vehicle.error) return fail(res, 400, vehicle.error);
      vehicleNumber = (vehicle && vehicle.vehicleNumber) || String(req.body.vehicleNumber || '').trim().toUpperCase();
      if (SPEEDOMETER_REQUIRED && !req.file) return fail(res, 400, 'Starting speedometer photo is required for Bike/Car.');
    } else if (!isWalkLike) {
      return fail(res, 400, 'Invalid transport mode. Must be WALK, BIKE, CAR, or OTHER.');
    }

    const deviceSessionId = String(req.body.deviceSessionId || '').trim();

    let adminAssignmentId = null;
    let adminLoanRef = null;
    const rawAdminAssignmentId = req.body.adminAssignmentId ? String(req.body.adminAssignmentId).trim() : '';
    const rawAdminLoanRef = req.body.adminLoanRef ? String(req.body.adminLoanRef).trim() : '';
    if (rawAdminAssignmentId) {
      if (!mongoose.Types.ObjectId.isValid(rawAdminAssignmentId)) {
        return fail(res, 400, 'Invalid adminAssignmentId.');
      }
      if (!AdminTaskAssignment) {
        return fail(res, 503, 'Database models not initialized.');
      }
      const adminAsg = await AdminTaskAssignment.findOne({
        _id: rawAdminAssignmentId,
        staffId: agentId
      }).lean();
      if (!adminAsg) {
        return fail(res, 404, 'Admin assignment not found.');
      }
      adminAssignmentId = adminAsg._id;
      adminLoanRef = adminAsg.loanRef;
    }
    if (rawAdminLoanRef) {
      if (!mongoose.Types.ObjectId.isValid(rawAdminLoanRef)) {
        return fail(res, 400, 'Invalid adminLoanRef.');
      }
      if (!adminLoanRef) {
        adminLoanRef = new mongoose.Types.ObjectId(rawAdminLoanRef);
      }
    }

    if (deviceSessionId) {
      const existing = await RecoverySession.findOne({ deviceSessionId });
      if (existing) {
        return res.status(200).json({ success: true, message: 'Session already started.', session: existing });
      }
    }

    const active = await RecoverySession.findOne({
      $or: [{ agentId }, { staffId }],
      status: 'ACTIVE'
    });
    if (active) {
      const matchSession = req.body.sessionId && active.sessionId === req.body.sessionId;
      const matchCust = (req.body.customerId || req.body.customerRefId) &&
        (active.customerRefId === req.body.customerId || active.customerRefId === req.body.customerRefId);
      const matchAdminAsg = adminAssignmentId && active.adminAssignmentId &&
        active.adminAssignmentId.toString() === adminAssignmentId.toString();
      if (matchSession || matchCust || matchAdminAsg) {
        if (vehicleTypeRaw) active.vehicleType = vehicleTypeRaw;
        if (vehicleNumber) active.vehicleNumber = vehicleNumber;
        if (adminAssignmentId && !active.adminAssignmentId) active.adminAssignmentId = adminAssignmentId;
        if (adminLoanRef && !active.adminLoanRef) active.adminLoanRef = adminLoanRef;
        if (evidence) active.startSpeedometerEvidenceId = evidence.evidenceId;
        await active.save();
        return res.status(200).json({ success: true, message: 'Active recovery updated with transport details.', session: active });
      }
      return res.status(409).json({
        success: false,
        message: 'You already have an active recovery. Finish it first.',
        session: active
      });
    }

    const initialLocation = parseJson(req.body.initialLocation, null);

    // plannedLocation, plannedPersonCount, plannedNames (new optional fields)
    const plannedLocation = parseJson(req.body.plannedLocation, null);
    const plannedPersonCount = req.body.plannedPersonCount !== undefined ? Number(req.body.plannedPersonCount) || 0 : undefined;
    let rawPlannedNames = parseJson(req.body.plannedNames, req.body.plannedNames);
    if (!Array.isArray(rawPlannedNames)) rawPlannedNames = rawPlannedNames ? [String(rawPlannedNames)] : [];
    const plannedNames = rawPlannedNames
      .map((n) => String(n).trim().slice(0, 60))
      .filter((n) => n.length > 0)
      .slice(0, 10);

    const idsRaw = parseJson(req.body.assignmentIds, []);
    const ids = [...new Set(idsRaw.map(String).filter((i) => mongoose.Types.ObjectId.isValid(i)))];

    let assignmentId = null;
    let customerId = null;
    let loanId = null;
    let cases = [];

    if (ids.length) {
      const found = await Assignment.find({ _id: { $in: ids }, $or: [{ agentId }, { staffId }] });
      if (found.length) {
        const first = found[0];
        assignmentId = first._id;
        customerId = first.customerId;
        loanId = first.loanId;
        cases = found.map((a) => ({ assignmentId: a._id, customerId: a.customerId, loanId: a.loanId }));
        await Assignment.updateMany({ _id: { $in: ids }, $or: [{ agentId }, { staffId }] }, { recoveryStatus: 'IN_PROGRESS', lastVisitDate: new Date() });
      }
    }

    if (!assignmentId) {
      const fallback = await Assignment.findOne({ $or: [{ agentId }, { staffId }] }).lean();
      if (fallback) {
        assignmentId = fallback._id;
        customerId = fallback.customerId;
        loanId = fallback.loanId;
        cases = [{ assignmentId: fallback._id, customerId: fallback.customerId, loanId: fallback.loanId }];
      }
    }

    if (!assignmentId) {
      assignmentId = agentId;
      customerId = agentId;
      loanId = agentId;
      cases = [];
    }

    let customerRefId = String(req.body.customerRefId || '').trim();
    let customerName = String(req.body.customerName || '').trim();
    if (!adminAssignmentId && (req.body.customerId || req.body.customerRefId) && req.models && req.models.Customer) {
      const searchTarget = req.body.customerId || req.body.customerRefId;
      const custObj = await req.models.Customer.findOne({
        $or: [
          { customerId: searchTarget },
          ...(mongoose.Types.ObjectId.isValid(searchTarget) ? [{ _id: searchTarget }] : [])
        ]
      }).lean();
      if (custObj) {
        customerId = custObj._id;
        customerRefId = custObj.customerId;
        customerName = custObj.customerName || custObj.name;
      }
    }

    const sessionId = `SESS-${Date.now()}-${uuidv4().substring(0, 8)}`;
    const slug = branchSlug(req);

    if (req.file) {
      evidence = await saveImage({
        file: req.file, sessionId, branchSlug: slug, staffId, agentId, kind: 'START_SPEEDOMETER', location: initialLocation, models: req.models
      });
    }

    // Build planned fields object (only include if provided)
    const plannedFields = {};
    if (plannedLocation && (plannedLocation.latitude || plannedLocation.name)) {
      plannedFields.plannedLocation = {
        name: String(plannedLocation.name || '').trim().slice(0, 200),
        latitude: Number(plannedLocation.latitude) || 0,
        longitude: Number(plannedLocation.longitude) || 0,
      };
    }
    if (plannedPersonCount !== undefined) plannedFields.plannedPersonCount = plannedPersonCount;
    if (plannedNames.length > 0) plannedFields.plannedNames = plannedNames;

    session = await RecoverySession.create({
      sessionId,
      agentId,
      staffId,
      assignmentId,
      customerId,
      customerRefId: customerRefId || '',
      customerName: customerName || '',
      loanId,
      cases,
      area: String(req.body.area || '').trim(),
      startTime: new Date(),
      status: 'ACTIVE',
      outcome: 'PENDING',
      vehicleType: vehicleTypeRaw,
      vehicleNumber,
      startSpeedometerEvidenceId: evidence ? evidence.evidenceId : '',
      startLocation: rules.pickLocation(initialLocation),
      deviceSessionId,
      ...(adminAssignmentId ? { adminAssignmentId } : {}),
      ...(adminLoanRef ? { adminLoanRef } : {}),
      ...plannedFields,
    });

    if (adminAssignmentId && AdminTaskAssignment) {
      await AdminTaskAssignment.updateOne(
        { _id: adminAssignmentId, staffId: agentId, status: { $ne: 'Completed' } },
        { $set: { status: 'In Progress' } }
      ).catch(() => {});
    }

    if (initialLocation && initialLocation.latitude) {
      await TrackingPoint.create({
        sessionId, agentId, staffId,
        pointId: `${sessionId}_init_${Date.now()}`,
        latitude: initialLocation.latitude,
        longitude: initialLocation.longitude,
        accuracy: initialLocation.accuracy || 0,
        timestamp: new Date()
      });
    }

    return res.status(201).json({ success: true, message: 'Recovery started.', session });
  } catch (error) {
    if (session) await RecoverySession.deleteOne({ _id: session._id }).catch(() => {});
    if (evidence) await Evidence.deleteOne({ _id: evidence._id }).catch(() => {});
    console.error('startWithPhoto error:', error.message);
    return fail(res, 500, errorMessage(error, 'Could not start the recovery. Nothing was saved, please try again.'));
  }
};

// POST /recovery/sessions/:sessionId/finish
exports.finishSession = async (req, res) => {
  const { RecoverySession, Assignment, Evidence, TrackingPoint, Staff } = req.models || {};
  try {
    if (!req.models && !getIsConnected()) return fail(res, 503, 'Database is not connected. Try again shortly.');
    const { sessionId } = req.params;
    const agentId = (req.agent && req.agent._id) || (req.staff && req.staff._id);
    const staffId = agentId.toString();

    // Voice file (optional)
    const voiceFile = req.files && req.files.voice && req.files.voice[0];
    const hasVoice = Boolean(voiceFile);
    console.log(`[voice] file received: ${hasVoice ? 'yes' : 'no'}, ${hasVoice ? (voiceFile.size || 0) : 0} bytes, ${hasVoice ? (voiceFile.mimetype || 'none') : 'none'}`);

    // ── customerMet block ─────────────────────────────────────────────────────
    const cmBlock = parseCustomerMetBlock(req.body, hasVoice);
    if (cmBlock.ok === false) return fail(res, cmBlock.status, cmBlock.message);

    // ── nextFollowUpDate (Not met only; Met ignores it) ───────────────────────
    const fupBlock = (cmBlock.ok === true && cmBlock.customerMet === false)
      ? validateNextFollowUpDate(req.body.nextFollowUpDate)
      : { ok: null };
    if (fupBlock.ok === false) return fail(res, fupBlock.status, fupBlock.message);

    // ── recoveryForm block (optional for older apps) ──────────────────────────
    const rfBlock = parseRecoveryForm(req.body.recoveryForm);
    if (rfBlock.ok === false) return fail(res, rfBlock.status, rfBlock.message);

    // Older-app path: customerMet absent → remarks required
    const remarks = String(req.body.remarks || '').trim();
    if (cmBlock.ok === null && !remarks) return fail(res, 400, 'Remarks are required.');

    const session = await RecoverySession.findOne({
      sessionId,
      $or: [{ agentId }, { staffId }]
    });
    if (!session) return fail(res, 404, 'Recovery session not found or access denied.');
    if (session.status !== 'ACTIVE') {
      return res.status(200).json({ success: true, message: 'This recovery is already finished.', session });
    }

    // Only BIKE and CAR require end photo
    const vehicleType = String(session.vehicleType || '').toUpperCase();
    const needsEndPhoto = vehicleType === 'BIKE' || vehicleType === 'CAR';

    // endPhoto comes via req.file (set by safeFinishWithVoice) or req.files.endPhoto
    const endPhotoFile = req.file ||
      (req.files && req.files.endPhoto && req.files.endPhoto[0]);
    if (SPEEDOMETER_REQUIRED && needsEndPhoto && !endPhotoFile) return fail(res, 400, 'Ending speedometer photo is required.');

    const proofPhotoFile = req.files && req.files.proofPhoto && req.files.proofPhoto[0];
    const endLocation = parseJson(req.body.endLocation, null);
    const slug = branchSlug(req);

    // Voice & proofPhoto upload BEFORE anything is persisted (Evidence, NLP, session fields, stats)
    let voiceResult = null;
    if (hasVoice) {
      voiceResult = await saveVoice(voiceFile, sessionId, slug);
      if (!voiceResult || !voiceResult.success) {
        return res.status(503).json({ success: false, message: 'Voice note could not be saved. Please try again.' });
      }
    }

    const proofRes = await saveProofPhoto({
      file: proofPhotoFile,
      sessionId,
      branchSlug: slug,
      staffId,
      agentId,
      customerId: session.customerId,
      customerRefId: session.customerRefId,
      location: endLocation,
      models: req.models,
    });
    if (proofRes.ok === false) {
      return res.status(503).json({ success: false, message: 'Proof photo could not be saved. Please try again.' });
    }

    let evidence = null;
    if (endPhotoFile) {
      evidence = await saveImage({ file: endPhotoFile, sessionId, branchSlug: slug, staffId, agentId, kind: 'END_SPEEDOMETER', location: endLocation, models: req.models });
    }

    const endTime = new Date();
    session.endTime = endTime;
    session.status = 'COMPLETED';
    session.visitRemarks = String(req.body.visitRemarks || '').trim().slice(0, MAX_VISIT_REMARKS_LENGTH);

    if (cmBlock.ok === true) {
      session.customerMet = cmBlock.customerMet;
      session.customerNames = cmBlock.customerNames;
      session.metAt = cmBlock.metAt;
      session.notMetReason = cmBlock.notMetReason;
    } else {
      let nlpSummary, nlpCategory, nlpDetails;
      try {
        ({ nlpSummary, nlpCategory, nlpDetails } = summarize(remarks));
      } catch (_e) {
        nlpSummary = ''; nlpCategory = 'GENERAL';
        nlpDetails = { names: [], amounts: [], dates: [], phones: [], keyPoints: [] };
      }
      session.remarks = remarks;
      session.rawRemarks = remarks;
      session.visitNotes = remarks;
      session.nlpSummary = nlpSummary;
      session.nlpCategory = nlpCategory;
      session.nlpDetails = nlpDetails;
    }

    if (evidence) session.endSpeedometerEvidenceId = evidence.evidenceId;
    if (proofRes.ok === true) session.proofEvidenceId = proofRes.evidence.evidenceId;
    if (fupBlock.ok === true) session.nextFollowUpDate = fupBlock.value;
    session.durationSeconds = Number(req.body.durationSeconds) ||
      Math.round((endTime.getTime() - new Date(session.startTime).getTime()) / 1000);
    if (req.body.distanceMeters !== undefined && req.body.distanceMeters !== '') {
      session.distanceMeters = Number(req.body.distanceMeters) || 0;
    }
    if (req.body.movingSeconds !== undefined && req.body.movingSeconds !== null && req.body.movingSeconds !== '') {
      session.movingSeconds = Number(req.body.movingSeconds);
    }
    if (req.body.idleSeconds !== undefined && req.body.idleSeconds !== null && req.body.idleSeconds !== '') {
      session.idleSeconds = Number(req.body.idleSeconds);
    }
    if (req.body.unknownSeconds !== undefined && req.body.unknownSeconds !== null && req.body.unknownSeconds !== '') {
      session.unknownSeconds = Number(req.body.unknownSeconds);
    }
    if (req.body.startAddress !== undefined && req.body.startAddress !== null) {
      const cleanStart = String(req.body.startAddress)
        .split(',')
        .map(s => s.trim())
        .filter(s => !s.toLowerCase().includes('division'))
        .join(', ');
      session.startAddress = cleanStart.slice(0, 300);
    }
    if (req.body.endAddress !== undefined && req.body.endAddress !== null) {
      const cleanEnd = String(req.body.endAddress)
        .split(',')
        .map(s => s.trim())
        .filter(s => !s.toLowerCase().includes('division'))
        .join(', ');
      session.endAddress = cleanEnd.slice(0, 300);
    }

    if (voiceResult && voiceResult.voicePath) {
      session.voicePath = voiceResult.voicePath;
      if (req.body.voiceDurationSeconds !== undefined) {
        session.voiceDurationSeconds = Number(req.body.voiceDurationSeconds) || 0;
      }
    }

    const finalLocation = rules.pickLocation(endLocation);
    if (finalLocation) session.endLocation = finalLocation;
    if (rfBlock.ok === true) {
      if (cmBlock.ok === true && cmBlock.customerMet === true) {
        const custLookupId = session.customerRefId || session.adminLoanRef || session.customerId;
        session.recoveryForm = await attachServerVisitStats(rfBlock.recoveryForm, req.models, custLookupId, session.sessionId, session.visitRemarks);
      } else {
        session.recoveryForm = rfBlock.recoveryForm;
      }
    }
    await session.save();

    if (req.models && req.models.Customer) {
      const custQuery = session.customerRefId
        ? { customerId: session.customerRefId }
        : (session.customerId && mongoose.Types.ObjectId.isValid(session.customerId)
            ? { _id: session.customerId }
            : { activeRecoverySessionId: session.sessionId });
      await req.models.Customer.updateOne(
        custQuery,
        { $set: { sessionSubmittedAt: endTime } }
      ).catch(() => {});
    }

    const caseIds = (session.cases && session.cases.length
      ? session.cases.map((c) => c.assignmentId)
      : [session.assignmentId]).filter(Boolean);
    if (caseIds.length) {
      await Assignment.updateMany(
        { _id: { $in: caseIds }, $or: [{ agentId }, { staffId }] },
        { recoveryStatus: 'FOLLOW_UP_REQUIRED', notes: remarks, lastVisitDate: endTime }
      ).catch(() => {});
    }

    await incrementAgentStats(agentId, session.distanceMeters, session, req.models);
    await completeAdminAssignmentHook(session, req.models);

    return res.status(200).json({ success: true, message: 'Recovery submitted.', session });
  } catch (error) {
    console.error('finishSession error:', error.message);
    return fail(res, 500, errorMessage(error, 'Could not submit the recovery. Please try again.'));
  }
};

// POST /recovery/sessions/:sessionId/finish-walk
exports.finishSessionWalk = async (req, res) => {
  const { RecoverySession, Assignment, Evidence, TrackingPoint, Staff } = req.models || {};
  try {
    if (!req.models && !getIsConnected()) return fail(res, 503, 'Database not connected.');
    const { sessionId } = req.params;
    const agentId = (req.agent && req.agent._id) || (req.staff && req.staff._id);
    const staffId = agentId.toString();

    // Voice file (optional)
    const voiceFile = req.files && req.files.voice && req.files.voice[0];
    const hasVoice = Boolean(voiceFile);
    console.log(`[voice] file received: ${hasVoice ? 'yes' : 'no'}, ${hasVoice ? (voiceFile.size || 0) : 0} bytes, ${hasVoice ? (voiceFile.mimetype || 'none') : 'none'}`);

    const session = await RecoverySession.findOne({
      sessionId,
      $or: [{ agentId }, { staffId }]
    });
    if (!session) return fail(res, 404, 'Recovery session not found or access denied.');
    if (session.status !== 'ACTIVE') {
      return res.status(200).json({ success: true, message: 'This recovery is already finished.', session });
    }

    const vehicleType = String(session.vehicleType || '').toUpperCase();
    if (SPEEDOMETER_REQUIRED && (vehicleType === 'BIKE' || vehicleType === 'CAR')) {
      return fail(res, 400, 'Ending speedometer photo is required for Bike/Car recovery. Use the finish endpoint with photo.');
    }

    // ── customerMet block ─────────────────────────────────────────────────────
    const cmBlock = parseCustomerMetBlock(req.body, hasVoice);
    if (cmBlock.ok === false) return fail(res, cmBlock.status, cmBlock.message);

    // ── nextFollowUpDate (Not met only; Met ignores it) ───────────────────────
    const fupBlock = (cmBlock.ok === true && cmBlock.customerMet === false)
      ? validateNextFollowUpDate(req.body.nextFollowUpDate)
      : { ok: null };
    if (fupBlock.ok === false) return fail(res, fupBlock.status, fupBlock.message);

    // ── recoveryForm block (optional for older apps) ──────────────────────────
    const rfBlock = parseRecoveryForm(req.body.recoveryForm);
    if (rfBlock.ok === false) return fail(res, rfBlock.status, rfBlock.message);

    const remarks = String(req.body.remarks || '').trim();
    if (cmBlock.ok === null && !remarks) return fail(res, 400, 'Remarks are required.');

    const proofPhotoFile = req.files && req.files.proofPhoto && req.files.proofPhoto[0];
    const endLocation = parseJson(req.body.endLocation, null);
    const slug = branchSlug(req);

    // Voice & proofPhoto upload BEFORE anything is persisted (NLP, session fields, stats)
    let voiceResult = null;
    if (hasVoice) {
      voiceResult = await saveVoice(voiceFile, sessionId, slug);
      if (!voiceResult || !voiceResult.success) {
        return res.status(503).json({ success: false, message: 'Voice note could not be saved. Please try again.' });
      }
    }

    const proofRes = await saveProofPhoto({
      file: proofPhotoFile,
      sessionId,
      branchSlug: slug,
      staffId,
      agentId,
      customerId: session.customerId,
      customerRefId: session.customerRefId,
      location: endLocation,
      models: req.models,
    });
    if (proofRes.ok === false) {
      return res.status(503).json({ success: false, message: 'Proof photo could not be saved. Please try again.' });
    }

    const endTime = new Date();
    session.endTime = endTime;
    session.status = 'COMPLETED';
    session.visitRemarks = String(req.body.visitRemarks || '').trim().slice(0, MAX_VISIT_REMARKS_LENGTH);
    if (proofRes.ok === true) session.proofEvidenceId = proofRes.evidence.evidenceId;
    if (fupBlock.ok === true) session.nextFollowUpDate = fupBlock.value;

    if (cmBlock.ok === true) {
      session.customerMet = cmBlock.customerMet;
      session.customerNames = cmBlock.customerNames;
      session.metAt = cmBlock.metAt;
      session.notMetReason = cmBlock.notMetReason;
    } else {
      let nlpSummary, nlpCategory, nlpDetails;
      try {
        ({ nlpSummary, nlpCategory, nlpDetails } = summarize(remarks));
      } catch (_e) {
        nlpSummary = ''; nlpCategory = 'GENERAL';
        nlpDetails = { names: [], amounts: [], dates: [], phones: [], keyPoints: [] };
      }
      session.remarks = remarks;
      session.rawRemarks = remarks;
      session.visitNotes = remarks;
      session.nlpSummary = nlpSummary;
      session.nlpCategory = nlpCategory;
      session.nlpDetails = nlpDetails;
    }

    session.durationSeconds = Number(req.body.durationSeconds) ||
      Math.round((endTime.getTime() - new Date(session.startTime).getTime()) / 1000);
    const incomingDist = Number(req.body.distanceMeters);
    if (!isNaN(incomingDist) && incomingDist > 0) {
      session.distanceMeters = incomingDist;
    } else if (!session.distanceMeters || session.distanceMeters === 0) {
      if (TrackingPoint) {
        const pts = await TrackingPoint.find({ sessionId }).sort({ timestamp: 1 }).lean();
        if (pts && pts.length > 1) {
          let calcDist = 0;
          for (let i = 1; i < pts.length; i++) {
            const p1 = pts[i - 1];
            const p2 = pts[i];
            const R = 6371000;
            const toRad = (d) => (d * Math.PI) / 180;
            const dLat = toRad(p2.latitude - p1.latitude);
            const dLon = toRad(p2.longitude - p1.longitude);
            const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(p1.latitude)) * Math.cos(toRad(p2.latitude)) * Math.sin(dLon / 2) ** 2;
            calcDist += 2 * R * Math.asin(Math.sqrt(h));
          }
          if (calcDist > 0) {
            session.distanceMeters = Math.round(calcDist);
          }
        }
      }
    }
    if (req.body.movingSeconds !== undefined && req.body.movingSeconds !== null && req.body.movingSeconds !== '') {
      session.movingSeconds = Number(req.body.movingSeconds);
    }
    if (req.body.idleSeconds !== undefined && req.body.idleSeconds !== null && req.body.idleSeconds !== '') {
      session.idleSeconds = Number(req.body.idleSeconds);
    }
    if (req.body.unknownSeconds !== undefined && req.body.unknownSeconds !== null && req.body.unknownSeconds !== '') {
      session.unknownSeconds = Number(req.body.unknownSeconds);
    }
    if (req.body.startAddress !== undefined && req.body.startAddress !== null) {
      const cleanStart = String(req.body.startAddress)
        .split(',')
        .map(s => s.trim())
        .filter(s => !s.toLowerCase().includes('division'))
        .join(', ');
      session.startAddress = cleanStart.slice(0, 300);
    }
    if (req.body.endAddress !== undefined && req.body.endAddress !== null) {
      const cleanEnd = String(req.body.endAddress)
        .split(',')
        .map(s => s.trim())
        .filter(s => !s.toLowerCase().includes('division'))
        .join(', ');
      session.endAddress = cleanEnd.slice(0, 300);
    }

    if (voiceResult && voiceResult.voicePath) {
      session.voicePath = voiceResult.voicePath;
      if (req.body.voiceDurationSeconds !== undefined) {
        session.voiceDurationSeconds = Number(req.body.voiceDurationSeconds) || 0;
      }
    }

    const finalLocation = rules.pickLocation(endLocation);
    if (finalLocation) session.endLocation = finalLocation;
    if (rfBlock.ok === true) {
      if (cmBlock.ok === true && cmBlock.customerMet === true) {
        const custLookupId = session.customerRefId || session.adminLoanRef || session.customerId;
        session.recoveryForm = await attachServerVisitStats(rfBlock.recoveryForm, req.models, custLookupId, session.sessionId, session.visitRemarks);
      } else {
        session.recoveryForm = rfBlock.recoveryForm;
      }
    }
    await session.save();

    if (req.models && req.models.Customer) {
      const custQuery = session.customerRefId
        ? { customerId: session.customerRefId }
        : (session.customerId && mongoose.Types.ObjectId.isValid(session.customerId)
            ? { _id: session.customerId }
            : { activeRecoverySessionId: session.sessionId });
      await req.models.Customer.updateOne(
        custQuery,
        { $set: { sessionSubmittedAt: endTime } }
      ).catch(() => {});
    }

    const caseIds = (session.cases && session.cases.length
      ? session.cases.map((c) => c.assignmentId)
      : [session.assignmentId]).filter(Boolean);
    if (caseIds.length) {
      await Assignment.updateMany(
        { _id: { $in: caseIds }, $or: [{ agentId }, { staffId }] },
        { recoveryStatus: 'FOLLOW_UP_REQUIRED', notes: remarks, lastVisitDate: endTime }
      ).catch(() => {});
    }

    await incrementAgentStats(agentId, session.distanceMeters, session, req.models);
    await completeAdminAssignmentHook(session, req.models);

    return res.status(200).json({ success: true, message: 'Recovery submitted.', session });
  } catch (error) {
    console.error('finishSessionWalk error:', error.message);
    return fail(res, 500, 'Could not submit the recovery.');
  }
};

// GET /recovery/history
exports.getHistory = async (req, res) => {
  const { RecoverySession, Assignment, Evidence, TrackingPoint, Staff } = req.models || {};
  try {
    if (!req.models && !getIsConnected()) return fail(res, 503, 'Database not connected.');
    const agentId = (req.agent && req.agent._id) || (req.staff && req.staff._id);
    const staffId = agentId.toString();

    const sessions = await RecoverySession.find({
      $or: [{ agentId }, { staffId }],
      status: 'COMPLETED'
    })
      .sort({ endTime: -1 })
      .limit(200)
      .select('-rawRemarks -remarks -visitNotes')
      .lean();

    if (Evidence && sessions.length > 0) {
      const sessionIds = sessions.map((s) => s.sessionId).filter(Boolean);
      const evidences = await Evidence.find({ sessionId: { $in: sessionIds } })
        .select('evidenceId sessionId kind storagePath capturedAt originalName caption')
        .lean();

      const evidenceMap = {};
      for (const ev of evidences) {
        if (!evidenceMap[ev.sessionId]) evidenceMap[ev.sessionId] = [];
        evidenceMap[ev.sessionId].push(ev);
      }

      for (const session of sessions) {
        const sEvs = evidenceMap[session.sessionId] || [];
        session.evidence = sEvs;
        const routeEv = sEvs.find((e) => e.kind === 'ROUTE');
        if (routeEv) {
          session.routeEvidenceId = routeEv.evidenceId;
        }
        if (!session.startSpeedometerEvidenceId) {
          const startEv = sEvs.find((e) => e.kind === 'START_SPEEDOMETER');
          if (startEv) session.startSpeedometerEvidenceId = startEv.evidenceId;
        }
        if (!session.endSpeedometerEvidenceId) {
          const endEv = sEvs.find((e) => e.kind === 'END_SPEEDOMETER');
          if (endEv) session.endSpeedometerEvidenceId = endEv.evidenceId;
        }
        if (!session.proofEvidenceId) {
          const proofEv = sEvs.find((e) => e.kind === 'RECOVERY_PROOF');
          if (proofEv) session.proofEvidenceId = proofEv.evidenceId;
        }
      }
    }

    return res.status(200).json({ success: true, sessions });
  } catch (error) {
    console.error('getHistory error:', error.message);
    return fail(res, 500, 'Could not fetch history.');
  }
};

// POST /recovery/sync
exports.syncOfflineSession = async (req, res) => {
  const { RecoverySession, Assignment, Evidence, TrackingPoint, Staff } = req.models || {};
  try {
    if (!req.models && !getIsConnected()) return fail(res, 503, 'Database not connected.');
    const agentId = (req.agent && req.agent._id) || (req.staff && req.staff._id);
    const staffId = agentId.toString();
    const body = req.body || {};

    const deviceSessionId = String(body.deviceSessionId || '').trim();
    if (!deviceSessionId) return fail(res, 400, 'deviceSessionId is required for sync.');

    const startPhotoFile = (req.files && req.files.startPhoto && req.files.startPhoto[0]) ||
      (req.file && req.file.fieldname === 'startPhoto' ? req.file : null);
    const endPhotoFile = (req.files && req.files.endPhoto && req.files.endPhoto[0]) ||
      (req.file && req.file.fieldname === 'endPhoto' ? req.file : null);
    const proofPhotoFile = req.files && req.files.proofPhoto && req.files.proofPhoto[0];
    const voiceFile = req.files && req.files.voice && req.files.voice[0];
    const hasVoice = Boolean(voiceFile);
    const slug = branchSlug(req);

    // ── CASE 1: Session already exists in DB ──────────────────────────────────
    const existing = await RecoverySession.findOne({ deviceSessionId });
    if (existing) {
      console.log(`[voice] file received: ${hasVoice ? 'yes' : 'no'}, ${hasVoice ? (voiceFile.size || 0) : 0} bytes, ${hasVoice ? (voiceFile.mimetype || 'none') : 'none'}`);
      if (existing.status === 'COMPLETED') {
        await completeAdminAssignmentHook(existing, req.models);
        return res.status(200).json({ success: true, alreadySynced: true, session: existing });
      }

      const vehicleType = String(existing.vehicleType || '').toUpperCase();
      const needsPhoto = vehicleType === 'BIKE' || vehicleType === 'CAR';

      if (SPEEDOMETER_REQUIRED && needsPhoto && !endPhotoFile && !existing.endSpeedometerEvidenceId) {
        return fail(res, 400, 'Ending speedometer photo is required to finish BIKE/CAR recovery.');
      }

      // ── customerMet block ─────────────────────────────────────────────────
      const cmBlock1 = parseCustomerMetBlock(body, hasVoice);
      if (cmBlock1.ok === false) return fail(res, cmBlock1.status, cmBlock1.message);

      // ── nextFollowUpDate (Not met only; Met ignores it) ─────────────────────
      const fupBlock1 = (cmBlock1.ok === true && cmBlock1.customerMet === false)
        ? validateNextFollowUpDate(body.nextFollowUpDate)
        : { ok: null };
      if (fupBlock1.ok === false) return fail(res, fupBlock1.status, fupBlock1.message);

      // ── recoveryForm block (optional for older apps) ──────────────────────
      const rfBlock1 = parseRecoveryForm(body.recoveryForm);
      if (rfBlock1.ok === false) return fail(res, rfBlock1.status, rfBlock1.message);

      const remarks = String(body.remarks || body.rawRemarks || existing.remarks || '').trim();
      if (cmBlock1.ok === null && !remarks) return fail(res, 400, 'Customer visit remarks are required.');

      // Voice & proofPhoto upload BEFORE anything is persisted (Evidence, NLP, session fields, stats)
      let voiceResult1 = null;
      if (hasVoice) {
        voiceResult1 = await saveVoice(voiceFile, existing.sessionId, slug);
        if (!voiceResult1 || !voiceResult1.success) {
          return res.status(503).json({ success: false, message: 'Voice note could not be saved. Please try again.' });
        }
      }

      const endLoc = parseJson(body.endLocation, null);
      const proofRes1 = await saveProofPhoto({
        file: proofPhotoFile,
        sessionId: existing.sessionId,
        branchSlug: slug,
        staffId,
        agentId,
        customerId: existing.customerId,
        customerRefId: existing.customerRefId,
        location: endLoc,
        models: req.models,
      });
      if (proofRes1.ok === false) {
        return res.status(503).json({ success: false, message: 'Proof photo could not be saved. Please try again.' });
      }
      if (proofRes1.ok === true) {
        existing.proofEvidenceId = proofRes1.evidence.evidenceId;
      }
      if (fupBlock1.ok === true) {
        existing.nextFollowUpDate = fupBlock1.value;
      }
      if (endPhotoFile) {
        const endEv = await saveImage({
          file: endPhotoFile,
          sessionId: existing.sessionId,
          branchSlug: slug,
          staffId,
          agentId,
          kind: 'END_SPEEDOMETER',
          location: endLoc,
          models: req.models
        });
        existing.endSpeedometerEvidenceId = endEv.evidenceId;
      }

      existing.endTime = body.endTime ? new Date(body.endTime) : new Date();
      existing.status = 'COMPLETED';
      existing.visitRemarks = String(body.visitRemarks || existing.visitRemarks || '').trim().slice(0, MAX_VISIT_REMARKS_LENGTH);

      if (cmBlock1.ok === true) {
        existing.customerMet = cmBlock1.customerMet;
        existing.customerNames = cmBlock1.customerNames;
        existing.metAt = cmBlock1.metAt;
        existing.notMetReason = cmBlock1.notMetReason;
      } else {
        let nlpSummary, nlpCategory, nlpDetails;
        try {
          ({ nlpSummary, nlpCategory, nlpDetails } = summarize(remarks));
        } catch (_e) {
          nlpSummary = ''; nlpCategory = 'GENERAL';
          nlpDetails = { names: [], amounts: [], dates: [], phones: [], keyPoints: [] };
        }
        existing.remarks = remarks;
        existing.rawRemarks = remarks;
        existing.visitNotes = remarks;
        existing.nlpSummary = nlpSummary;
        existing.nlpCategory = nlpCategory;
        existing.nlpDetails = nlpDetails;
      }

      if (body.durationSeconds !== undefined) existing.durationSeconds = Number(body.durationSeconds) || 0;
      if (body.distanceMeters !== undefined) existing.distanceMeters = Number(body.distanceMeters) || 0;
      if (body.movingSeconds !== undefined && body.movingSeconds !== null && body.movingSeconds !== '') {
        existing.movingSeconds = Number(body.movingSeconds);
      }
      if (body.idleSeconds !== undefined && body.idleSeconds !== null && body.idleSeconds !== '') {
        existing.idleSeconds = Number(body.idleSeconds);
      }
      if (body.unknownSeconds !== undefined && body.unknownSeconds !== null && body.unknownSeconds !== '') {
        existing.unknownSeconds = Number(body.unknownSeconds);
      }
      if (body.startAddress !== undefined && body.startAddress !== null) {
        existing.startAddress = String(body.startAddress).trim().slice(0, 300);
      }
      if (body.endAddress !== undefined && body.endAddress !== null) {
        existing.endAddress = String(body.endAddress).trim().slice(0, 300);
      }

      if (voiceResult1 && voiceResult1.voicePath) {
        existing.voicePath = voiceResult1.voicePath;
        if (body.voiceDurationSeconds !== undefined) {
          existing.voiceDurationSeconds = Number(body.voiceDurationSeconds) || 0;
        }
      }

      const finalLoc = rules.pickLocation(endLoc);
      if (finalLoc) existing.endLocation = finalLoc;
      if (rfBlock1.ok === true) {
        if (cmBlock1.ok === true && cmBlock1.customerMet === true) {
          const custLookupId = existing.customerRefId || existing.adminLoanRef || existing.customerId;
          existing.recoveryForm = await attachServerVisitStats(rfBlock1.recoveryForm, req.models, custLookupId, existing.sessionId, existing.visitRemarks);
        } else {
          existing.recoveryForm = rfBlock1.recoveryForm;
        }
      }

      await existing.save();

      const rawPoints = parseJson(body.points, []);
      if (Array.isArray(rawPoints) && rawPoints.length > 0) {
        const ptDocs = rawPoints.map(p => ({
          sessionId: existing.sessionId,
          agentId,
          staffId,
          pointId: p.pointId || `${existing.sessionId}_${new Date(p.timestamp || Date.now()).getTime()}_${Number(p.latitude).toFixed(6)}_${Number(p.longitude).toFixed(6)}`,
          latitude: Number(p.latitude),
          longitude: Number(p.longitude),
          accuracy: Number(p.accuracy) || 0,
          altitude: Number(p.altitude) || 0,
          speed: Number(p.speed) || 0,
          timestamp: p.timestamp ? new Date(p.timestamp) : new Date()
        }));
        try {
          await TrackingPoint.insertMany(ptDocs, { ordered: false });
        } catch (pe) {
          if (pe.code !== 11000 && !pe.writeErrors?.every(e => e.code === 11000)) throw pe;
        }
      }

      await incrementAgentStats(agentId, existing.distanceMeters, existing, req.models);
      await completeAdminAssignmentHook(existing, req.models);
      return res.status(200).json({ success: true, session: existing });
    }

    // ── CASE 2: Entirely offline session creation ───────────────────────────
    console.log(`[voice] file received: ${hasVoice ? 'yes' : 'no'}, ${hasVoice ? (voiceFile.size || 0) : 0} bytes, ${hasVoice ? (voiceFile.mimetype || 'none') : 'none'}`);

    const vehicleTypeRaw = String(body.vehicleType || body.transportMode || 'WALK').toUpperCase().trim();
    const isWalkLike = vehicleTypeRaw === 'WALK' || vehicleTypeRaw === 'OTHER';
    const needsPhotos = vehicleTypeRaw === 'BIKE' || vehicleTypeRaw === 'CAR';

    if (!isWalkLike && !needsPhotos) {
      return fail(res, 400, 'Invalid transport mode. Must be WALK, BIKE, CAR, or OTHER.');
    }

    let vehicleNumber = '';
    if (needsPhotos) {
      const vCheck = rules.validateVehicle(vehicleTypeRaw, body.vehicleNumber);
      if (vCheck.error) return fail(res, 400, vCheck.error);
      vehicleNumber = vCheck.vehicleNumber;

      if (SPEEDOMETER_REQUIRED && !startPhotoFile) {
        return fail(res, 400, 'Starting speedometer photo is mandatory for BIKE and CAR offline synchronization.');
      }
      if (SPEEDOMETER_REQUIRED && !endPhotoFile) {
        return fail(res, 400, 'Ending speedometer photo is mandatory for BIKE and CAR offline synchronization.');
      }
    }

    // ── customerMet block ─────────────────────────────────────────────────
    const cmBlock2 = parseCustomerMetBlock(body, hasVoice);
    if (cmBlock2.ok === false) return fail(res, cmBlock2.status, cmBlock2.message);

    // ── nextFollowUpDate (Not met only; Met ignores it) ─────────────────────
    const fupBlock2 = (cmBlock2.ok === true && cmBlock2.customerMet === false)
      ? validateNextFollowUpDate(body.nextFollowUpDate)
      : { ok: null };
    if (fupBlock2.ok === false) return fail(res, fupBlock2.status, fupBlock2.message);

    // ── recoveryForm block (optional for older apps) ──────────────────────
    const rfBlock2 = parseRecoveryForm(body.recoveryForm);
    if (rfBlock2.ok === false) return fail(res, rfBlock2.status, rfBlock2.message);

    const remarks = String(body.remarks || body.rawRemarks || '').trim();
    if (cmBlock2.ok === null && !remarks) return fail(res, 400, 'Customer visit remarks are required.');

    const sessionId = (body.sessionId && String(body.sessionId).startsWith('SESS-'))
      ? String(body.sessionId)
      : `SESS-SYNC-${Date.now()}-${uuidv4().substring(0, 8)}`;

    const startLoc = parseJson(body.startLocation, null);
    const endLoc = parseJson(body.endLocation, null);

    let assignmentId = body.assignmentId;
    let customerId = body.customerId;
    let customerRefId = String(body.customerRefId || '').trim();
    let loanId = body.loanId;

    let adminAssignmentId = null;
    let adminLoanRef = null;
    const rawSyncAdminAsgId = body.adminAssignmentId ? String(body.adminAssignmentId).trim() : '';
    const rawSyncAdminLoanRef = body.adminLoanRef ? String(body.adminLoanRef).trim() : '';
    if (rawSyncAdminAsgId && mongoose.Types.ObjectId.isValid(rawSyncAdminAsgId) && req.models && req.models.AdminTaskAssignment) {
      const adminAsg = await req.models.AdminTaskAssignment.findOne({
        _id: rawSyncAdminAsgId,
        staffId: agentId
      }).lean();
      if (adminAsg) {
        adminAssignmentId = adminAsg._id;
        adminLoanRef = adminAsg.loanRef;
        if (!customerRefId && adminAsg.memberId) customerRefId = adminAsg.memberId;
      }
    }
    if (!adminLoanRef && rawSyncAdminLoanRef && mongoose.Types.ObjectId.isValid(rawSyncAdminLoanRef)) {
      adminLoanRef = new mongoose.Types.ObjectId(rawSyncAdminLoanRef);
    }

    if (!mongoose.Types.ObjectId.isValid(assignmentId)) {
      const fallback = await Assignment.findOne({ $or: [{ agentId }, { staffId }] }).lean();
      if (fallback) {
        assignmentId = fallback._id;
        customerId = fallback.customerId;
        loanId = fallback.loanId;
      } else {
        assignmentId = agentId;
        customerId = agentId;
        loanId = agentId;
      }
    }

    // Voice & proofPhoto upload BEFORE anything is persisted (Evidence, NLP, session creation, stats)
    let voiceResult2 = null;
    if (hasVoice) {
      voiceResult2 = await saveVoice(voiceFile, sessionId, slug);
      if (!voiceResult2 || !voiceResult2.success) {
        return res.status(503).json({ success: false, message: 'Voice note could not be saved. Please try again.' });
      }
    }

    const proofRes2 = await saveProofPhoto({
      file: proofPhotoFile,
      sessionId,
      branchSlug: slug,
      staffId,
      agentId,
      customerId: customerId || assignmentId,
      customerRefId,
      location: endLoc,
      models: req.models,
    });
    if (proofRes2.ok === false) {
      return res.status(503).json({ success: false, message: 'Proof photo could not be saved. Please try again.' });
    }

    let startEvidence = null;
    let endEvidence = null;

    if (startPhotoFile) {
      startEvidence = await saveImage({
        file: startPhotoFile,
        sessionId,
        branchSlug: slug,
        staffId,
        agentId,
        kind: 'START_SPEEDOMETER',
        location: startLoc,
        models: req.models
      });
    }

    if (endPhotoFile) {
      endEvidence = await saveImage({
        file: endPhotoFile,
        sessionId,
        branchSlug: slug,
        staffId,
        agentId,
        kind: 'END_SPEEDOMETER',
        location: endLoc,
        models: req.models
      });
    }

    const visitRemarks = String(body.visitRemarks || '').trim().slice(0, MAX_VISIT_REMARKS_LENGTH);
    let createPayload;
    if (cmBlock2.ok === true) {
      createPayload = {
        customerMet: cmBlock2.customerMet,
        customerNames: cmBlock2.customerNames,
        metAt: cmBlock2.metAt,
        notMetReason: cmBlock2.notMetReason,
        visitRemarks,
      };
    } else {
      let nlpSummary, nlpCategory, nlpDetails;
      try {
        ({ nlpSummary, nlpCategory, nlpDetails } = summarize(remarks));
      } catch (_e) {
        nlpSummary = ''; nlpCategory = 'GENERAL';
        nlpDetails = { names: [], amounts: [], dates: [], phones: [], keyPoints: [] };
      }
      createPayload = {
        remarks,
        rawRemarks: remarks,
        visitNotes: remarks,
        nlpSummary,
        nlpCategory,
        nlpDetails,
        visitRemarks,
      };
    }

    if (voiceResult2 && voiceResult2.voicePath) {
      createPayload.voicePath = voiceResult2.voicePath;
      if (body.voiceDurationSeconds !== undefined) {
        createPayload.voiceDurationSeconds = Number(body.voiceDurationSeconds) || 0;
      }
    }
    if (proofRes2.ok === true) {
      createPayload.proofEvidenceId = proofRes2.evidence.evidenceId;
    }
    if (fupBlock2.ok === true) {
      createPayload.nextFollowUpDate = fupBlock2.value;
    }
    if (rfBlock2.ok === true) {
      if (cmBlock2.ok === true && cmBlock2.customerMet === true) {
        const custLookupId = customerRefId || adminLoanRef || customerId;
        createPayload.recoveryForm = await attachServerVisitStats(rfBlock2.recoveryForm, req.models, custLookupId, sessionId, visitRemarks);
      } else {
        createPayload.recoveryForm = rfBlock2.recoveryForm;
      }
    }

    const session = await RecoverySession.create({
      sessionId,
      deviceSessionId,
      agentId,
      staffId,
      assignmentId,
      customerId: customerId || assignmentId,
      customerRefId: customerRefId || '',
      loanId: loanId || assignmentId,
      startTime: body.startTime ? new Date(body.startTime) : new Date(),
      endTime: body.endTime ? new Date(body.endTime) : new Date(),
      status: 'COMPLETED',
      outcome: body.outcome || 'FOLLOW_UP_REQUIRED',
      vehicleType: vehicleTypeRaw,
      vehicleNumber,
      durationSeconds: Number(body.durationSeconds) || 0,
      distanceMeters: Number(body.distanceMeters) || 0,
      movingSeconds: (body.movingSeconds !== undefined && body.movingSeconds !== null && body.movingSeconds !== '') ? Number(body.movingSeconds) : null,
      idleSeconds: (body.idleSeconds !== undefined && body.idleSeconds !== null && body.idleSeconds !== '') ? Number(body.idleSeconds) : null,
      unknownSeconds: (body.unknownSeconds !== undefined && body.unknownSeconds !== null && body.unknownSeconds !== '') ? Number(body.unknownSeconds) : null,
      startAddress: body.startAddress ? String(body.startAddress).trim().slice(0, 300) : '',
      endAddress: body.endAddress ? String(body.endAddress).trim().slice(0, 300) : '',
      startSpeedometerEvidenceId: startEvidence ? startEvidence.evidenceId : '',
      endSpeedometerEvidenceId: endEvidence ? endEvidence.evidenceId : '',
      startLocation: rules.pickLocation(startLoc),
      endLocation: rules.pickLocation(endLoc),
      area: body.area || '',
      ...(adminAssignmentId ? { adminAssignmentId } : {}),
      ...(adminLoanRef ? { adminLoanRef } : {}),
      ...createPayload,
    });

    const rawPoints = parseJson(body.points, []);
    if (Array.isArray(rawPoints) && rawPoints.length > 0) {
      const ptDocs = rawPoints.map(p => ({
        sessionId,
        agentId,
        staffId,
        pointId: p.pointId || `${sessionId}_${new Date(p.timestamp || Date.now()).getTime()}_${Number(p.latitude).toFixed(6)}_${Number(p.longitude).toFixed(6)}`,
        latitude: Number(p.latitude),
        longitude: Number(p.longitude),
        accuracy: Number(p.accuracy) || 0,
        altitude: Number(p.altitude) || 0,
        speed: Number(p.speed) || 0,
        timestamp: p.timestamp ? new Date(p.timestamp) : new Date()
      }));
      try {
        await TrackingPoint.insertMany(ptDocs, { ordered: false });
      } catch (pe) {
        if (pe.code !== 11000 && !pe.writeErrors?.every(e => e.code === 11000)) throw pe;
      }
    }

    if (assignmentId && assignmentId !== agentId) {
      await Assignment.updateOne(
        { _id: assignmentId, $or: [{ agentId }, { staffId }] },
        { recoveryStatus: 'FOLLOW_UP_REQUIRED', notes: remarks, lastVisitDate: session.endTime }
      ).catch(() => {});
    }

    await incrementAgentStats(agentId, session.distanceMeters, session, req.models);
    await completeAdminAssignmentHook(session, req.models);

    return res.status(201).json({ success: true, session });
  } catch (error) {
    console.error('syncOfflineSession error:', error.message);
    return fail(res, 500, errorMessage(error, 'Could not sync offline session.'));
  }
};

// GET /recovery/stats
exports.getAgentStats = async (req, res) => {
  const { RecoverySession, Assignment, Evidence, TrackingPoint, Staff } = req.models || {};
  try {
    if (!req.models && !getIsConnected()) return fail(res, 503, 'Database not connected.');
    const agentId = (req.agent && req.agent._id) || (req.staff && req.staff._id);
    const staffId = agentId.toString();

    const [count, distResult] = await Promise.all([
      RecoverySession.countDocuments({
        $or: [{ agentId }, { staffId }],
        status: 'COMPLETED',
      }),
      RecoverySession.aggregate([
        { $match: { $or: [{ agentId: mongoose.Types.ObjectId.isValid(agentId) ? new mongoose.Types.ObjectId(agentId) : agentId }, { staffId }], status: 'COMPLETED' } },
        { $group: { _id: null, totalMeters: { $sum: '$distanceMeters' } } },
      ]),
    ]);

    const totalDistanceKm = distResult.length ? (distResult[0].totalMeters / 1000) : 0;

    return res.status(200).json({
      success: true,
      stats: {
        recoveryCount: count,
        totalDistanceKm: parseFloat(totalDistanceKm.toFixed(3)),
      },
    });
  } catch (error) {
    console.error('getAgentStats error:', error.message);
    return fail(res, 500, 'Could not fetch agent stats.');
  }
};

// GET /recovery/sessions/:sessionId/voice-url
exports.getVoiceUrl = async (req, res) => {
  const { RecoverySession } = req.models || {};
  try {
    if (!req.models && !getIsConnected()) return fail(res, 503, 'Database not connected.');
    const agentId = (req.agent && req.agent._id) || (req.staff && req.staff._id);
    const staffId = agentId.toString();
    const { sessionId } = req.params;

    const session = await RecoverySession.findOne({
      sessionId,
      $or: [{ agentId }, { staffId }]
    }).lean();
    if (!session) return fail(res, 404, 'Session not found or access denied.');
    if (!session.voicePath) return fail(res, 404, 'No voice recording for this session.');

    const url = await storage.getSignedUrl(VOICE_BUCKET, session.voicePath, 300);
    return res.status(200).json({ success: true, url, expiresIn: 300 });
  } catch (error) {
    console.error('getVoiceUrl error:', error.message);
    return fail(res, 500, 'Could not generate voice URL.');
  }
};

// GET /recovery/evidence/:evidenceId/url
exports.getEvidenceUrl = async (req, res) => {
  const { Evidence } = req.models || {};
  try {
    if (!req.models && !getIsConnected()) return fail(res, 503, 'Database not connected.');
    const agentId = (req.agent && req.agent._id) || (req.staff && req.staff._id);
    const staffId = agentId.toString();

    const ev = await Evidence.findOne({ evidenceId: req.params.evidenceId }).lean();
    if (!ev) return fail(res, 404, 'Evidence not found.');

    const isOwner = ev.staffId.toString() === staffId || ev.agentId?.toString() === staffId;
    if (!isOwner) return fail(res, 403, 'Not allowed to access this evidence.');
    if (!ev.storagePath) {
      const fallbackUrl = ev.filePath || `/api/v1/recovery/evidence/${ev.evidenceId}/image`;
      return res.status(200).json({ success: true, url: fallbackUrl, expiresIn: 300 });
    }

    try {
      const url = await storage.getSignedUrl(PHOTO_BUCKET, ev.storagePath, 300);
      return res.status(200).json({ success: true, url, expiresIn: 300 });
    } catch (_storageErr) {
      const fallbackUrl = ev.filePath || `/api/v1/recovery/evidence/${ev.evidenceId}/image`;
      return res.status(200).json({ success: true, url: fallbackUrl, expiresIn: 300 });
    }
  } catch (error) {
    console.error('getEvidenceUrl error:', error.message);
    return fail(res, 500, 'Could not generate evidence URL.');
  }
};

// ── OpenStreetMap Nominatim Reverse Geocoding with Queue & Cache ────────────

const addressMemoryCache = new Map();
const inFlightAddressRequests = new Map();
const nominatimQueue = [];
let isNominatimQueueProcessing = false;
let lastNominatimRequestTime = 0;

function isGenericOrDivision(str) {
  if (!str || typeof str !== 'string') return true;
  const s = str.trim().toLowerCase();
  if (!s || s === 'yes' || s === 'no' || s === 'unnamed' || s === 'null' || s === 'undefined') return true;
  if (s.includes('division')) return true;
  return false;
}

function formatNominatimAddress(data) {
  if (!data || typeof data !== 'object') return 'Address unavailable';
  const addr = data.address || {};

  // 1. Establishment / building / university / POI name
  const poiCandidates = [
    addr.amenity,
    addr.building,
    addr.university,
    addr.college,
    addr.school,
    addr.hospital,
    addr.hotel,
    addr.tourism,
    addr.leisure,
    addr.shop,
    addr.office,
    addr.craft,
    addr.historic,
    addr.place_of_worship,
    addr.house_name,
    addr.commercial,
    addr.industrial,
    addr.railway,
    addr.aeroway,
    data.name,
  ];

  let poi = '';
  for (const cand of poiCandidates) {
    if (cand && typeof cand === 'string' && !isGenericOrDivision(cand)) {
      const trimmed = cand.trim();
      if (
        trimmed !== addr.road &&
        trimmed !== addr.suburb &&
        trimmed !== addr.neighbourhood &&
        trimmed !== addr.city &&
        trimmed !== addr.town &&
        trimmed !== addr.village &&
        trimmed !== addr.state &&
        trimmed !== addr.country
      ) {
        poi = trimmed;
        break;
      }
    }
  }

  // 2. Neighbourhood or suburb
  let locality = '';
  const localityCandidates = [
    addr.neighbourhood,
    addr.suburb,
    addr.quarter,
    addr.residential,
    addr.subdistrict,
    addr.road,
  ];
  for (const cand of localityCandidates) {
    if (cand && typeof cand === 'string' && !isGenericOrDivision(cand)) {
      const trimmed = cand.trim();
      if (trimmed !== poi && trimmed !== addr.city && trimmed !== addr.state) {
        locality = trimmed;
        break;
      }
    }
  }

  // 3. City
  let city = '';
  const cityCandidates = [
    addr.city,
    addr.town,
    addr.village,
    addr.municipality,
    addr.hamlet,
    addr.county,
  ];
  for (const cand of cityCandidates) {
    if (cand && typeof cand === 'string' && !isGenericOrDivision(cand)) {
      const trimmed = cand.trim();
      if (trimmed !== poi && trimmed !== locality && trimmed !== addr.state) {
        city = trimmed;
        break;
      }
    }
  }

  // 4. State
  let state = '';
  if (addr.state && typeof addr.state === 'string' && !isGenericOrDivision(addr.state)) {
    const trimmed = addr.state.trim();
    if (trimmed !== poi && trimmed !== locality && trimmed !== city) {
      state = trimmed;
    }
  }

  // 5. Postcode (PIN) - never invent
  let postcode = '';
  if (addr.postcode && typeof addr.postcode === 'string') {
    const trimmed = addr.postcode.trim();
    if (/^[0-9a-zA-Z\s-]+$/.test(trimmed)) {
      postcode = trimmed;
    }
  }

  const parts = [];
  if (poi) parts.push(poi);
  if (locality && !parts.includes(locality)) parts.push(locality);
  if (city && !parts.includes(city)) parts.push(city);
  if (state && !parts.includes(state)) parts.push(state);
  if (postcode && !parts.includes(postcode)) parts.push(postcode);

  if (parts.length === 0) return 'Address unavailable';
  return parts.join(', ');
}

function fetchFromNominatim(lat, lng) {
  return new Promise((resolve) => {
    const url = `https://nominatim.openstreetmap.org/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1&accept-language=en&format=jsonv2&email=recovery-agent@easyfin.com`;

    const req = https.get(url, {
      headers: {
        'User-Agent': 'EasyFinRecoveryApp/1.0 (recovery-agent@easyfin.com; https://easyfin.com)',
        'Accept': 'application/json',
      },
      timeout: 5000,
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return resolve('Address unavailable');
        }
        try {
          const json = JSON.parse(data);
          const formatted = formatNominatimAddress(json);
          resolve(formatted || 'Address unavailable');
        } catch (_) {
          resolve('Address unavailable');
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve('Address unavailable');
    });

    req.on('error', () => {
      resolve('Address unavailable');
    });
  });
}

async function processNominatimQueue() {
  if (isNominatimQueueProcessing) return;
  isNominatimQueueProcessing = true;

  while (nominatimQueue.length > 0) {
    const item = nominatimQueue[0];
    const key = `${item.lat.toFixed(5)},${item.lng.toFixed(5)}`;

    if (addressMemoryCache.has(key)) {
      nominatimQueue.shift();
      item.resolve(addressMemoryCache.get(key));
      continue;
    }

    const now = Date.now();
    const elapsed = now - lastNominatimRequestTime;
    if (elapsed < 1000) {
      await new Promise(r => setTimeout(r, 1000 - elapsed));
    }

    lastNominatimRequestTime = Date.now();
    nominatimQueue.shift();

    try {
      const address = await fetchFromNominatim(item.lat, item.lng);
      addressMemoryCache.set(key, address);
      item.resolve(address);
    } catch (_) {
      item.resolve('Address unavailable');
    }
  }

  isNominatimQueueProcessing = false;
}

function queueNominatimLookup(lat, lng) {
  const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  if (addressMemoryCache.has(key)) {
    return Promise.resolve(addressMemoryCache.get(key));
  }
  if (inFlightAddressRequests.has(key)) {
    return inFlightAddressRequests.get(key);
  }

  const promise = new Promise((resolve) => {
    nominatimQueue.push({ lat, lng, resolve });
    processNominatimQueue();
  }).finally(() => {
    inFlightAddressRequests.delete(key);
  });

  inFlightAddressRequests.set(key, promise);
  return promise;
}

// GET /recovery/address?lat=&lng=&sessionId=&type=
exports.getAddress = async (req, res) => {
  const { RecoverySession } = req.models || {};
  try {
    const { lat, lng, sessionId, type } = req.query;

    if (
      lat === undefined || lat === null || String(lat).trim() === '' ||
      lng === undefined || lng === null || String(lng).trim() === ''
    ) {
      return res.status(200).json({ success: true, address: 'Address unavailable' });
    }

    const numLat = parseFloat(lat);
    const numLng = parseFloat(lng);

    if (
      isNaN(numLat) || isNaN(numLng) ||
      (numLat === 0 && numLng === 0) ||
      numLat < -90 || numLat > 90 ||
      numLng < -180 || numLng > 180
    ) {
      return res.status(200).json({ success: true, address: 'Address unavailable' });
    }

    const latKey = numLat.toFixed(5);
    const lngKey = numLng.toFixed(5);
    const cacheKey = `${latKey},${lngKey}`;

    // 1. Check if sessionId has existing non-empty address
    let session = null;
    const addrField = type === 'end' ? 'endAddress' : (type === 'start' ? 'startAddress' : null);
    if (sessionId && RecoverySession) {
      session = await RecoverySession.findOne({ sessionId });
      if (session && addrField && session[addrField] && session[addrField].trim()) {
        const saved = session[addrField].trim();
        addressMemoryCache.set(cacheKey, saved);
        return res.status(200).json({ success: true, address: saved });
      }
    }

    // 2. Check in-memory cache
    if (addressMemoryCache.has(cacheKey)) {
      const cached = addressMemoryCache.get(cacheKey);
      if (session && addrField && (!session[addrField] || !session[addrField].trim()) && cached !== 'Address unavailable') {
        await RecoverySession.updateOne(
          { sessionId, [addrField]: { $in: ['', null] } },
          { $set: { [addrField]: cached } }
        ).catch(() => {});
      }
      return res.status(200).json({ success: true, address: cached });
    }

    // 3. Check MongoDB address_cache collection
    let mongoCached = null;
    if (RecoverySession && RecoverySession.db) {
      try {
        const doc = await RecoverySession.db.collection('address_cache').findOne({ key: cacheKey });
        if (doc && doc.address && typeof doc.address === 'string' && doc.address.trim()) {
          mongoCached = doc.address.trim();
        }
      } catch (_) {}
    }

    if (mongoCached) {
      addressMemoryCache.set(cacheKey, mongoCached);
      if (session && addrField && (!session[addrField] || !session[addrField].trim()) && mongoCached !== 'Address unavailable') {
        await RecoverySession.updateOne(
          { sessionId, [addrField]: { $in: ['', null] } },
          { $set: { [addrField]: mongoCached } }
        ).catch(() => {});
      }
      return res.status(200).json({ success: true, address: mongoCached });
    }

    // 4. Reverse geocode via rate-limited Nominatim queue
    const resolved = await queueNominatimLookup(numLat, numLng);
    const finalAddress = (resolved && typeof resolved === 'string' && resolved.trim())
      ? resolved.trim()
      : 'Address unavailable';

    // 5. Cache in memory and MongoDB
    addressMemoryCache.set(cacheKey, finalAddress);

    if (finalAddress !== 'Address unavailable') {
      if (RecoverySession && RecoverySession.db) {
        RecoverySession.db.collection('address_cache').updateOne(
          { key: cacheKey },
          { $set: { key: cacheKey, address: finalAddress, updatedAt: new Date() } },
          { upsert: true }
        ).catch(() => {});
      }

      if (session && addrField && (!session[addrField] || !session[addrField].trim())) {
        await RecoverySession.updateOne(
          { sessionId, [addrField]: { $in: ['', null] } },
          { $set: { [addrField]: finalAddress } }
        ).catch(() => {});
      }
    }

    return res.status(200).json({ success: true, address: finalAddress });
  } catch (err) {
    console.error('getAddress error:', err.message);
    return res.status(200).json({ success: true, address: 'Address unavailable' });
  }
};

exports.formatNominatimAddress = formatNominatimAddress;
exports.queueNominatimLookup = queueNominatimLookup;
exports.addressMemoryCache = addressMemoryCache;




