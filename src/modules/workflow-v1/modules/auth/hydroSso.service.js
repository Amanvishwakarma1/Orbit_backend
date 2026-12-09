import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import {
  Department,
  Organization,
  OrganizationMember,
  OrganizationSettings,
  User,
  UserSession,
} from '../../database/models/index.js';
import { setTransactionConfig, withTenantTransaction } from '../../database/rlsContext.js';
import { UnauthorizedError } from '../../utils/AppError.js';
import {
  generateOpaqueToken,
  normalizeEmail,
  sha256,
  signAccessToken,
} from '../../utils/crypto.js';
import { provisionEmployeeForMember } from '../roles/roles.service.js';
import { toSafeOrgMembership, toSafeUser } from './auth.service.js';

const require = createRequire(import.meta.url);
const HrmsEmployee = require('../../../../shared/models/Employee');
const { Op: HrmsOp } = require('../../../../core/database/mongoOperators');

function mapHydroRole(hydroRole) {
  const upper = String(hydroRole || '').trim().toUpperCase();
  if (upper === 'ADMIN' || upper === 'SUPER_ADMIN') {
    return { membershipRole: 'organization_owner', roleSlug: 'organization_owner' };
  }
  if (
    upper === 'HR' ||
    upper === 'MANAGER' ||
    upper === 'TRACKING_MANAGER' ||
    upper === 'FIELD_INVOICE_MANAGER' ||
    upper === 'FINANCE'
  ) {
    return { membershipRole: 'department_manager', roleSlug: 'department_manager' };
  }
  return { membershipRole: 'employee', roleSlug: 'employee' };
}

function buildFallbackEmail(hydroEmp) {
  if (hydroEmp.email && String(hydroEmp.email).includes('@')) {
    return normalizeEmail(hydroEmp.email);
  }
  const code = String(hydroEmp.emp_code || hydroEmp.id || 'user')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return `${code}@hydromaterials.local`;
}

export async function syncHydroEmployeesToWorkflow({ ensureCurrentEmp = null } = {}) {
  const rawHydroEmployees = await HrmsEmployee.findAll({
    where: {
      status: { [HrmsOp.notIn]: ['PAST', 'past'] },
    },
    order: [['id', 'ASC']],
    raw: true,
  });

  const hydroEmployees = rawHydroEmployees.map((e) => ({
    id: e.id,
    name: e.name,
    email: e.email,
    role: e.role,
    designation: e.designation,
    department: e.department,
    emp_code: e.empCode || e.emp_code || null,
    job_title: e.jobTitle || e.job_title || null,
    reporting_manager: e.reportingManager || e.reporting_manager || null,
    status: e.status,
  }));

  if (hydroEmployees.length === 0 && !ensureCurrentEmp) {
    return { org: null, usersByEmail: new Map(), employeesByHydroKey: new Map(), syncedCount: 0 };
  }

  let org = await Organization.findOne({ where: { slug: 'hydro-materials' } });
  if (!org) {
    const orgId = crypto.randomUUID();
    org = await withTenantTransaction(orgId, async (transaction) => {
      const created = await Organization.create(
        {
          id: orgId,
          name: 'Hydro Materials',
          slug: 'hydro-materials',
          email: 'hydromaterials9@gmail.com',
          status: 'active',
          subscription_plan: 'enterprise',
        },
        { transaction }
      );
      await OrganizationSettings.create(
        {
          organization_id: created.id,
          require_email_verification: false,
        },
        { transaction }
      );
      return created;
    });
  }

  return withTenantTransaction(org.id, async (transaction) => {
    const deptCache = new Map();
    const existingDepts = await Department.findAll({
      where: { organization_id: org.id },
      transaction,
    });
    for (const d of existingDepts) {
      deptCache.set(d.name.toLowerCase(), d);
    }

    const ensureDepartment = async (deptName) => {
      const clean = String(deptName || '').trim();
      if (!clean) return null;
      const key = clean.toLowerCase();
      if (deptCache.has(key)) return deptCache.get(key);
      const created = await Department.create(
        {
          organization_id: org.id,
          name: clean,
          code: clean.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'DEPT',
          status: 'active',
        },
        { transaction }
      );
      deptCache.set(key, created);
      return created;
    };

    const currentEmail = ensureCurrentEmp ? buildFallbackEmail(ensureCurrentEmp) : null;
    const listToSync =
      ensureCurrentEmp && !hydroEmployees.some((e) => buildFallbackEmail(e) === currentEmail)
        ? [ensureCurrentEmp, ...hydroEmployees]
        : hydroEmployees;

    const usersByEmail = new Map();
    const employeesByHydroKey = new Map();

    for (const hEmp of listToSync) {
      const email = buildFallbackEmail(hEmp);
      const name = String(hEmp.name || email.split('@')[0]).trim();
      const { membershipRole, roleSlug } = mapHydroRole(hEmp.role);
      const dept = await ensureDepartment(hEmp.department);

      let user = await User.findOne({ where: { email }, transaction });
      if (!user) {
        user = await User.create(
          {
            name,
            email,
            password_hash: '$argon2id$v=19$m=65536,t=3,p=1$hydroSsoBridge2026$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
            status: 'active',
            email_verified_at: new Date(),
          },
          { transaction }
        );
      } else if (user.name !== name || user.status !== 'active') {
        await user.update(
          {
            name,
            status: 'active',
            email_verified_at: user.email_verified_at || new Date(),
          },
          { transaction }
        );
      }

      const [membership] = await OrganizationMember.findOrCreate({
        where: { organization_id: org.id, user_id: user.id },
        defaults: {
          organization_id: org.id,
          user_id: user.id,
          role: membershipRole,
          status: 'active',
          joined_at: new Date(),
        },
        transaction,
      });
      if (membership.status !== 'active') {
        await membership.update({ status: 'active' }, { transaction });
      }

      const hydroDesignation = hEmp.job_title || hEmp.designation || hEmp.role || 'Staff';
      const empRecord = await provisionEmployeeForMember(
        {
          organizationId: org.id,
          userId: user.id,
          roleSlug,
          designation: hydroDesignation,
          employeeCode: hEmp.emp_code || `HM-${hEmp.id}`,
          departmentId: dept?.id || null,
        },
        transaction
      );

      if (empRecord) {
        const empUpdates = {};
        if (dept && !empRecord.department_id) {
          empUpdates.department_id = dept.id;
        }
        if (hydroDesignation && empRecord.designation !== hydroDesignation) {
          empUpdates.designation = hydroDesignation;
        }
        if (Object.keys(empUpdates).length > 0) {
          await empRecord.update(empUpdates, { transaction });
        }
        if (hEmp.id != null) employeesByHydroKey.set(String(hEmp.id), empRecord);
        if (hEmp.emp_code) employeesByHydroKey.set(String(hEmp.emp_code), empRecord);
        employeesByHydroKey.set(email, empRecord);
        employeesByHydroKey.set(name.toLowerCase(), empRecord);
      }

      usersByEmail.set(email, user);
    }

    for (const hEmp of listToSync) {
      const ref = String(hEmp.reporting_manager || '').trim();
      if (!ref) continue;
      const empRecord = employeesByHydroKey.get(String(hEmp.id)) || employeesByHydroKey.get(buildFallbackEmail(hEmp));
      const mgrRecord =
        employeesByHydroKey.get(ref) || employeesByHydroKey.get(ref.toLowerCase());
      if (empRecord && mgrRecord && !empRecord.manager_id && empRecord.id !== mgrRecord.id) {
        await empRecord.update({ manager_id: mgrRecord.id }, { transaction });
      }
    }

    return {
      org,
      usersByEmail,
      employeesByHydroKey,
      syncedCount: listToSync.length,
    };
  });
}

export async function exchangeHydroSso(rawHydroToken, meta = {}) {
  if (!rawHydroToken) {
    throw new UnauthorizedError('Hydro session token is required', 'HYDRO_TOKEN_REQUIRED');
  }

  let claims;
  try {
    claims = jwt.verify(rawHydroToken, env.HYDRO_JWT_SECRET);
  } catch {
    throw new UnauthorizedError('Invalid or expired Hydro session token', 'INVALID_HYDRO_TOKEN');
  }

  const rawHydroEmployees = await HrmsEmployee.findAll({
    where: {
      status: { [HrmsOp.notIn]: ['PAST', 'past'] },
    },
    order: [['id', 'ASC']],
    raw: true,
  });

  const claimId = claims.id != null ? String(claims.id) : null;
  const claimEmail = claims.email ? normalizeEmail(claims.email) : null;

  let currentHydroEmp = rawHydroEmployees.find(
    (e) =>
      (claimId && String(e.id) === claimId) ||
      (claimEmail && e.email && normalizeEmail(e.email) === claimEmail)
  );

  if (currentHydroEmp) {
    currentHydroEmp = {
      id: currentHydroEmp.id,
      name: currentHydroEmp.name,
      email: currentHydroEmp.email,
      role: currentHydroEmp.role,
      designation: currentHydroEmp.designation,
      department: currentHydroEmp.department,
      emp_code: currentHydroEmp.empCode || currentHydroEmp.emp_code || null,
      job_title: currentHydroEmp.jobTitle || currentHydroEmp.job_title || null,
      reporting_manager: currentHydroEmp.reportingManager || currentHydroEmp.reporting_manager || null,
      status: currentHydroEmp.status,
    };
  } else {
    if (!claimEmail) {
      throw new UnauthorizedError('Hydro employee profile not found', 'HYDRO_USER_NOT_FOUND');
    }
    currentHydroEmp = {
      id: claimId || 'admin',
      name: claims.name || claimEmail.split('@')[0],
      email: claimEmail,
      role: claims.role || 'ADMIN',
      designation: claims.role || 'Administrator',
      department: 'Management',
      emp_code: claimId || 'ADMIN',
      status: 'ACTIVE',
    };
  }

  const currentEmail = buildFallbackEmail(currentHydroEmp);
  const { org, usersByEmail } = await syncHydroEmployeesToWorkflow({
    ensureCurrentEmp: currentHydroEmp,
  });
  const currentUser = usersByEmail.get(currentEmail);

  const sessionResult = await withTenantTransaction(org.id, async (transaction) => {

    await setTransactionConfig(transaction, 'app.current_user_id', currentUser.id);

    const memberships = await OrganizationMember.findAll({
      where: { user_id: currentUser.id, status: 'active' },
      include: [
        {
          model: Organization,
          as: 'organization',
          where: { status: 'active' },
          required: true,
        },
      ],
      order: [['created_at', 'ASC']],
      transaction,
    });

    const selectedMembership =
      memberships.find((m) => m.organization_id === org.id) || memberships[0];

    const rawRefreshToken = generateOpaqueToken(48);
    const refreshTokenHash = sha256(rawRefreshToken);
    const now = new Date();

    const session = await UserSession.create(
      {
        user_id: currentUser.id,
        organization_id: selectedMembership.organization_id,
        refresh_token_hash: refreshTokenHash,
        token_family_id: crypto.randomUUID(),
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        expires_at: new Date(Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000),
        last_used_at: now,
      },
      { transaction }
    );

    await currentUser.update({ last_login_at: now }, { transaction });

    const accessToken = signAccessToken({
      userId: currentUser.id,
      organizationId: selectedMembership.organization_id,
      sessionId: session.id,
      email: currentUser.email,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      user: toSafeUser(currentUser),
      activeOrganization: toSafeOrgMembership(selectedMembership),
      organizations: memberships.map(toSafeOrgMembership),
    };
  });

  return sessionResult;
}
