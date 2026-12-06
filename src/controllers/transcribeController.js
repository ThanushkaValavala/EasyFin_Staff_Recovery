const { translateToEnglish } = require('../services/sarvamTranslate');

const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const MAX_REQUESTS_PER_MINUTE = 8;
const agentRequestTimestamps = new Map();

function isAgentRateLimited(agentKey) {
  const key = agentKey || 'anonymous';
  const now = Date.now();
  const recent = (agentRequestTimestamps.get(key) || []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );

  if (recent.length >= MAX_REQUESTS_PER_MINUTE) {
    agentRequestTimestamps.set(key, recent);
    return true;
  }

  recent.push(now);
  agentRequestTimestamps.set(key, recent);

  if (agentRequestTimestamps.size > 1000) {
    for (const [k, times] of agentRequestTimestamps.entries()) {
      if (!times.some((ts) => now - ts < RATE_LIMIT_WINDOW_MS)) {
        agentRequestTimestamps.delete(k);
      }
    }
  }

  return false;
}

exports.transcribeSpeech = async (req, res) => {
  try {
    if (!req.file || !Buffer.isBuffer(req.file.buffer) || req.file.buffer.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Audio file is required.',
      });
    }

    const agentId = (req.agent && req.agent._id) || (req.staff && req.staff._id);
    const agentKey = agentId ? String(agentId) : '';
    if (isAgentRateLimited(agentKey)) {
      return res.status(429).json({
        success: false,
        message: 'Too many voice recordings. Please wait a minute and try again.',
      });
    }

    const text = await translateToEnglish(
      req.file.buffer,
      req.file.originalname,
      req.file.mimetype
    );

    return res.status(200).json({
      success: true,
      text,
    });
  } catch (err) {
    if (err && err.isSarvamError && err.status) {
      return res.status(err.status).json({
        success: false,
        message: err.message,
      });
    }
    console.error('[transcribe] unexpected error');
    return res.status(502).json({
      success: false,
      message: 'Speech translation failed. Please try again.',
    });
  }
};

exports._resetRateLimits = () => {
  agentRequestTimestamps.clear();
};
