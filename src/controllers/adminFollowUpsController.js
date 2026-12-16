const {
  VALID_ADMIN_FILTERS,
  isValidObjectId,
  getAdminFollowUps: fetchAdminFollowUps,
} = require('../services/followUpsService');

exports.getAdminFollowUps = async (req, res) => {
  try {
    const models = req.models || {};
    if (!models.RecoverySession || !models.AdminCustomerLoan || !models.AdminTaskAssignment || !models.Staff) {
      return res.status(503).json({ success: false, message: 'Database models not initialized.' });
    }

    const rawFilter = req.query.filter !== undefined ? String(req.query.filter).trim() : 'all';
    const filter = rawFilter === '' ? 'all' : rawFilter;
    if (!VALID_ADMIN_FILTERS.has(filter)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid filter. Allowed values: all, overdue, today, week.',
      });
    }

    const rawAgent = req.query.agent !== undefined ? String(req.query.agent).trim() : '';
    if (rawAgent && !isValidObjectId(rawAgent)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid agent ID.',
      });
    }

    const summaryOnly = String(req.query.summaryOnly || '').trim() === '1' ||
      String(req.query.summaryOnly || '').trim().toLowerCase() === 'true';

    const result = await fetchAdminFollowUps(models, {
      filter,
      agentId: rawAgent || null,
      summaryOnly,
    });

    return res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error('[adminFollowUps] getAdminFollowUps error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to load follow-ups.',
    });
  }
};
