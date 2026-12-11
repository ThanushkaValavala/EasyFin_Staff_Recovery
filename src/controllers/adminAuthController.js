const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const Admin = require('../models/Admin');
const { getModels, isBranchDbConnected } = require('../config/branchDb');

const VALID_BRANCHES = ['Branch 1', 'Branch 2'];
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = Number(process.env.ADMIN_LOCK_DURATION_MS) || 15 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 5;

// In-memory rate limit store keyed by `${ip}:${phone}`
const loginAttemptsStore = new Map();

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(ip, phone) {
  const key = `${ip}:${phone}`;
  const now = Date.now();
  const entry = loginAttemptsStore.get(key);

  if (!entry || now - entry.windowStart >= RATE_LIMIT_WINDOW_MS) {
    loginAttemptsStore.set(key, { count: 1, windowStart: now });
    return { allowed: true };
  }

  if (entry.count >= RATE_LIMIT_MAX_ATTEMPTS) {
    return { allowed: false };
  }

  entry.count += 1;
  return { allowed: true };
}

function clearRateLimit(ip, phone) {
  loginAttemptsStore.delete(`${ip}:${phone}`);
}

const generateAdminToken = (admin) => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not configured in .env');
  }

  return jwt.sign(
    {
      id: admin._id.toString(),
      role: 'admin',
      branch: admin.branch,
    },
    secret,
    { expiresIn: process.env.ADMIN_JWT_EXPIRES_IN || '8h' }
  );
};

exports.login = async (req, res) => {
  try {
    const { branch, phone, password } = req.body || {};

    if (!branch || !VALID_BRANCHES.includes(branch)) {
      return res.status(400).json({
        success: false,
        message: 'Please select a valid branch.',
      });
    }

    const normalizedPhone = Admin.normalize(phone);
    if (!normalizedPhone) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid 10-digit mobile number.',
      });
    }

    if (typeof password !== 'string' || !password.length) {
      return res.status(400).json({
        success: false,
        message: 'Password is required.',
      });
    }

    const ip = getClientIp(req);
    const rateCheck = checkRateLimit(ip, normalizedPhone);
    if (!rateCheck.allowed) {
      return res.status(429).json({
        success: false,
        message: 'Too many login attempts. Please try again in 15 minutes.',
      });
    }

    if (!isBranchDbConnected(branch)) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch. Please try again.',
      });
    }

    const models = getModels(branch);
    const BranchAdmin = models.Admin;
    const admin = await BranchAdmin.findOne({ phone: normalizedPhone });

    if (!admin || !admin.isActive) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials.',
      });
    }

    if (admin.lockedUntil && admin.lockedUntil > new Date()) {
      return res.status(423).json({
        success: false,
        message: 'Account is temporarily locked due to too many failed attempts. Please try again later.',
      });
    }

    const isMatch = await bcrypt.compare(password, admin.passwordHash);
    if (!isMatch) {
      const nextAttempts = (admin.failedAttempts || 0) + 1;
      admin.failedAttempts = nextAttempts;
      if (nextAttempts >= MAX_FAILED_ATTEMPTS) {
        admin.lockedUntil = new Date(Date.now() + LOCK_DURATION_MS);
      }
      await admin.save();

      return res.status(401).json({
        success: false,
        message: 'Invalid credentials.',
      });
    }

    if (admin.failedAttempts > 0 || admin.lockedUntil) {
      admin.failedAttempts = 0;
      admin.lockedUntil = null;
      await admin.save();
    }

    clearRateLimit(ip, normalizedPhone);

    const token = generateAdminToken(admin);

    return res.status(200).json({
      success: true,
      token,
      admin: {
        id: admin._id,
        name: admin.name,
        phone: admin.phone,
        branch: admin.branch,
      },
    });
  } catch (err) {
    console.error('[adminAuth] Login error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Could not process login. Please try again.',
    });
  }
};

exports.getMe = async (req, res) => {
  return res.status(200).json({
    success: true,
    admin: {
      name: req.admin.name,
      phone: req.admin.phone,
      branch: req.admin.branch,
    },
  });
};

exports._resetRateLimitForTests = () => {
  loginAttemptsStore.clear();
};
