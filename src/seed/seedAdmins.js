require('dotenv').config();
const bcrypt = require('bcryptjs');
const Admin = require('../models/Admin');
const { connectBranchDbs, getModels, isBranchDbConnected } = require('../config/branchDb');

const BRANCH_CONFIGS = [
  {
    branch: 'Branch 1',
    phoneVar: 'ADMIN_BRANCH1_PHONE',
    passwordVar: 'ADMIN_BRANCH1_PASSWORD',
    nameVar: 'ADMIN_BRANCH1_NAME',
  },
  {
    branch: 'Branch 2',
    phoneVar: 'ADMIN_BRANCH2_PHONE',
    passwordVar: 'ADMIN_BRANCH2_PASSWORD',
    nameVar: 'ADMIN_BRANCH2_NAME',
  },
];

async function seedAdmins() {
  const missingVars = [];
  const entries = [];

  for (const cfg of BRANCH_CONFIGS) {
    const rawPhone = process.env[cfg.phoneVar];
    const password = process.env[cfg.passwordVar];
    const name = (process.env[cfg.nameVar] || '').trim();

    if (!rawPhone || !rawPhone.trim()) {
      missingVars.push(cfg.phoneVar);
    }
    if (!password || !password.trim()) {
      missingVars.push(cfg.passwordVar);
    }

    if (rawPhone && password) {
      const phone = Admin.normalize(rawPhone);
      if (!phone) {
        console.error(`Error: ${cfg.phoneVar} must be a valid 10-digit phone number.`);
        process.exit(1);
      }
      entries.push({
        branch: cfg.branch,
        phone,
        password,
        name: name || `${cfg.branch} Admin`,
      });
    }
  }

  if (missingVars.length > 0) {
    console.error(`Error: Missing required environment variable(s): ${missingVars.join(', ')}`);
    console.error('Refusing to run seedAdmins without all required ADMIN_BRANCH1_* and ADMIN_BRANCH2_* variables.');
    process.exit(1);
  }

  await connectBranchDbs();

  for (const entry of entries) {
    if (!isBranchDbConnected(entry.branch)) {
      console.error(`Error: Could not connect to database for ${entry.branch}`);
      process.exit(1);
    }

    const models = getModels(entry.branch);
    const BranchAdmin = models.Admin;

    const passwordHash = await bcrypt.hash(entry.password, 12);

    await BranchAdmin.findOneAndUpdate(
      { phone: entry.phone },
      {
        $set: {
          phone: entry.phone,
          name: entry.name,
          passwordHash,
          branch: entry.branch,
          isActive: true,
          failedAttempts: 0,
          lockedUntil: null,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    console.log(`[seedAdmins] Upserted admin account for ${entry.branch}.`);
  }

  console.log('[seedAdmins] Completed successfully.');
  process.exit(0);
}

seedAdmins().catch((err) => {
  console.error('[seedAdmins] Failed:', err.message);
  process.exit(1);
});
