'use strict';

process.env.NODE_ENV = 'test';

const http = require('node:http');
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const sequelize = require('../src/config/database');
const { Op } = require('../src/core/database/mongoOperators');
const app = require('../src/app');
const Employee = require('../src/shared/models/Employee');
const SalaryStructure = require('../src/shared/models/SalaryStructure');
const { runSeeders } = require('../src/shared/database/seeders');

describe('Civil startup dummy Indian employees seeder & workflow auto-sync', () => {
  let server;
  let baseUrl;

  before(async () => {
    await sequelize.sync();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await sequelize.close();
  });

  it('seeds at least 10 civil startup Indian employees once, builds salary structures, and syncs into workflow', async () => {
    await runSeeders(sequelize);

    const civEmployees = await Employee.findAll({
      where: { email: { [Op.like]: '%@hydroinfra.in' } },
      raw: true,
    });
    assert.ok(civEmployees.length >= 10, `expected >= 10 civil startup employees, got ${civEmployees.length}`);
    assert.equal(civEmployees.length, 12);

    const salaryRows = await SalaryStructure.findAll({ raw: true });
    const salaryIds = new Set(salaryRows.map((s) => s.employeeId));
    for (const emp of civEmployees) {
      assert.ok(salaryIds.has(emp.id), `expected SalaryStructure for ${emp.id}`);
    }

    // Verify marker prevents resurrecting a deleted dummy user across restarts
    await Employee.destroy({ where: { id: 'CIV12' } });
    await runSeeders(sequelize);
    const deletedStillAbsent = await Employee.findByPk('CIV12');
    assert.equal(deletedStillAbsent, null, 'deleted dummy employee should not be resurrected');

    // Verify Workflow init auto-syncs all remaining active HRMS employees + departments + reporting hierarchy
    await app.initWorkflow();

    const adminEmp = await Employee.findOne({ where: { role: 'ADMIN' }, raw: true });
    assert.ok(adminEmp, 'expected default admin employee');
    const hydroToken = jwt.sign(
      { id: adminEmp.id, email: adminEmp.email, role: adminEmp.role, name: adminEmp.name },
      process.env.JWT_SECRET || 'hydro_super_secret_enterprise_key_2026',
      { expiresIn: '1h' }
    );

    const ssoResp = await fetch(`${baseUrl}/api/workflow/v1/auth/hydro-sso`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: hydroToken }),
    });
    assert.equal(ssoResp.status, 200);
    const ssoBody = await ssoResp.json();
    const { accessToken, activeOrganization } = ssoBody.data;

    const wfEmpResp = await fetch(`${baseUrl}/api/workflow/v1/employees?limit=100`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'X-Organization-Id': activeOrganization.organizationId,
      },
    });
    assert.equal(wfEmpResp.status, 200);
    const wfEmpBody = await wfEmpResp.json();
    const wfEmployees = wfEmpBody.data || [];
    const civInWorkflow = wfEmployees.filter((e) => String(e.employeeCode || '').startsWith('CIV'));
    assert.equal(civInWorkflow.length, 11);

    const aarav = wfEmployees.find((e) => e.employeeCode === 'CIV01');
    const rohan = wfEmployees.find((e) => e.employeeCode === 'CIV03');
    const devansh = wfEmployees.find((e) => e.employeeCode === 'CIV09');
    assert.ok(aarav && rohan && devansh, 'expected seeded civil engineers in workflow');
    assert.equal(rohan.managerId, aarav.id);
    assert.equal(devansh.managerId, rohan.id);
  });
});
