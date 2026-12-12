const { getCustomerVisitDetails } = require('../services/customerVisitStats');

/**
 * GET /api/v1/recovery/customers/:customerId/visit-stats
 */
exports.getCustomerVisitStats = async (req, res) => {
  try {
    if (!req.models) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const customerId = String((req.params && req.params.customerId) || '').trim();
    if (!customerId) {
      return res.status(400).json({
        success: false,
        message: 'customerId is required.',
      });
    }

    const { timesAssigned, timesMet, location, personsToVisit } =
      await getCustomerVisitDetails(req.models, customerId);

    return res.status(200).json({
      success: true,
      timesAssigned,
      timesMet,
      location,
      personsToVisit,
    });
  } catch (err) {
    console.error('[visitStats] getCustomerVisitStats error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load customer visit stats.',
    });
  }
};
