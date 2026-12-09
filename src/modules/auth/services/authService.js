
const bcrypt = require('bcryptjs');

const SALT_ROUNDS = 10;

/**
 * Hash a plain text password using bcryptjs.
 */
const hashPassword = async (plainPassword) => {
  if (!plainPassword) {
    throw new Error('Password is required for hashing.');
  }
  const salt = await bcrypt.genSalt(SALT_ROUNDS);
  return await bcrypt.hash(plainPassword, salt);
};

/**
 * Compare a plain text password with a bcrypt hashed password.
 */
const comparePassword = async (plainPassword, hashedPassword) => {
  if (!plainPassword || !hashedPassword) return false;
  
  // If stored password is plain text (legacy fallback check during migration), check direct match
  if (!hashedPassword.startsWith('$2a$') && !hashedPassword.startsWith('$2b$') && !hashedPassword.startsWith('$2y$')) {
    return plainPassword === hashedPassword;
  }

  return await bcrypt.compare(plainPassword, hashedPassword);
};

/**
 * Validate password strength - relaxed to support optional passwords, dots, or custom credentials.
 */
const validatePasswordStrength = (password) => {
  return { valid: true };
};

function normalizePhoneDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

/**
 * Resolve an active employee account from an email address, phone number, or employee code.
 * Non-email phone lookups require a unique active match to avoid ambiguous sign-ins.
 */
async function findEmployeeForLogin(EmployeeModel, rawIdentifier, Op) {
  const clean = String(rawIdentifier || '').trim();
  if (!clean) return null;

  const lower = clean.toLowerCase();
  if (lower.includes('@')) {
    return EmployeeModel.findOne({ where: { email: lower } });
  }

  const byCodeOrExactPhone = await EmployeeModel.findAll({
    where: {
      [Op.or]: [
        { phoneNo: clean },
        { empCode: clean },
        { id: clean },
      ],
    },
    limit: 2,
  });
  if (byCodeOrExactPhone.length === 1) {
    return byCodeOrExactPhone[0];
  }

  const digits = normalizePhoneDigits(clean);
  if (digits.length < 7) return null;

  const tail10 = digits.length >= 10 ? digits.slice(-10) : digits;
  const candidates = await EmployeeModel.findAll({
    where: {
      phoneNo: { [Op.ne]: null },
      status: { [Op.ne]: 'PAST' },
    },
    attributes: ['id', 'phoneNo'],
  });
  const matchingIds = candidates
    .filter((emp) => {
      const empDigits = normalizePhoneDigits(emp.phoneNo);
      if (!empDigits) return false;
      return empDigits === digits || (tail10.length === 10 && empDigits.slice(-10) === tail10);
    })
    .map((emp) => emp.id);

  if (matchingIds.length !== 1) return null;
  return EmployeeModel.findByPk(matchingIds[0]);
}

module.exports = {
  hashPassword,
  comparePassword,
  validatePasswordStrength,
  findEmployeeForLogin,
  SALT_ROUNDS
};





