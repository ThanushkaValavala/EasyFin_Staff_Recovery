const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const branchDb = require('../config/branchDb');
const { buildFormPdf, resolveVisitCountsForPdf } = require('../services/formPdf');

const DEFAULT_PUBLIC_BASE_URL = 'https://easyfin-staff-recovery.onrender.com';

const FORM_DOWNLOAD_TTL_SECONDS = 300;

function getPublicBaseUrl() {
  const raw = process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || DEFAULT_PUBLIC_BASE_URL;
  return String(raw).trim().replace(/\/+$/, '');
}
exports.getPublicBaseUrl = getPublicBaseUrl;
exports.FORM_DOWNLOAD_TTL_SECONDS = FORM_DOWNLOAD_TTL_SECONDS;

function hasSubmittedForm(session) {
  return Boolean(
    session &&
    session.recoveryForm &&
    typeof session.recoveryForm === 'object' &&
    Object.keys(session.recoveryForm).length > 0
  );
}

// GET /api/v1/forms/sessions/:sessionId/link
exports.createDownloadLink = async (req, res) => {
  try {
    const RecoverySession = req.models && req.models.RecoverySession;
    if (!RecoverySession) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable. Please try again.'
      });
    }

    const agentId = (req.agent && req.agent._id) || (req.staff && req.staff._id);
    if (!agentId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required.'
      });
    }
    const staffId = agentId.toString();
    const idCandidates = [staffId];
    if (mongoose.Types.ObjectId.isValid(staffId)) {
      idCandidates.push(new mongoose.Types.ObjectId(staffId));
    }

    const session = await RecoverySession.findOne({
      sessionId: req.params.sessionId,
      $or: [{ agentId: { $in: idCandidates } }, { staffId: { $in: idCandidates } }]
    }).lean();

    if (!hasSubmittedForm(session)) {
      return res.status(404).json({
        success: false,
        message: 'Submitted recovery form not found.'
      });
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      return res.status(500).json({
        success: false,
        message: 'Server configuration error.'
      });
    }

    const token = jwt.sign(
      {
        purpose: 'form-download',
        sessionId: session.sessionId,
        agentId: staffId,
        branch: req.branch
      },
      secret,
      { expiresIn: FORM_DOWNLOAD_TTL_SECONDS }
    );

    const url = `${getPublicBaseUrl()}/api/v1/forms/download?token=${encodeURIComponent(token)}`;
    return res.status(200).json({ success: true, url });
  } catch (err) {
    console.error('[forms] createDownloadLink error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Could not generate download link.'
    });
  }
};

// GET /api/v1/forms/download?token=...
exports.downloadFormPdf = async (req, res) => {
  try {
    const token = typeof req.query?.token === 'string' ? req.query.token.trim() : '';
    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired download link.'
      });
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      return res.status(500).json({
        success: false,
        message: 'Server configuration error.'
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, secret);
    } catch (_err) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired download link.'
      });
    }

    const isAdminToken = decoded && decoded.admin === true;

    if (
      !decoded ||
      decoded.purpose !== 'form-download' ||
      !decoded.sessionId ||
      !decoded.branch ||
      (!isAdminToken && !decoded.agentId)
    ) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired download link.'
      });
    }

    const branch = decoded.branch;
    const models = branchDb.getModels(branch);
    if (!models) {
      return res.status(401).json({
        success: false,
        message: 'Invalid branch in download link.'
      });
    }

    if (!branchDb.isBranchDbConnected(branch)) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch. Please try again.'
      });
    }

    const { RecoverySession, Staff } = models;
    let session = null;

    if (isAdminToken) {
      session = await RecoverySession.findOne({
        sessionId: decoded.sessionId,
      }).lean();
    } else {
      const agentId = decoded.agentId;
      const staffId = String(agentId);
      const idCandidates = [staffId];
      if (mongoose.Types.ObjectId.isValid(staffId)) {
        idCandidates.push(new mongoose.Types.ObjectId(staffId));
      }

      session = await RecoverySession.findOne({
        sessionId: decoded.sessionId,
        $or: [{ agentId: { $in: idCandidates } }, { staffId: { $in: idCandidates } }]
      }).lean();
    }

    if (!hasSubmittedForm(session)) {
      return res.status(404).json({
        success: false,
        message: 'Submitted recovery form not found.'
      });
    }

    let agent = null;
    const lookupAgentId = isAdminToken
      ? (session.agentId || session.staffId)
      : decoded.agentId;
    if (Staff && lookupAgentId) {
      const q = Staff.findById(lookupAgentId);
      if (q && typeof q.select === 'function') {
        agent = await q.select('-password').lean();
      } else {
        agent = await q;
      }
    }

    const visitCounts = await resolveVisitCountsForPdf(session, models);
    const pdfBuffer = await buildFormPdf(session, agent, branch, visitCounts);
    const rawSessionId = String(session.sessionId || session._id || '');
    const safeSessionId = rawSessionId.replace(/[^A-Za-z0-9_-]/g, '') || 'session';
    const filename = `EasyFin_Recovery_Form_${safeSessionId}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Session-Id', safeSessionId);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(pdfBuffer);
  } catch (err) {
    console.error('[forms] downloadFormPdf error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Could not generate recovery form PDF.'
    });
  }
};
