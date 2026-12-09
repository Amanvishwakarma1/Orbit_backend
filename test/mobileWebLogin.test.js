const path = require('path');
const fs = require('fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { Op } = require('../src/core/database/mongoOperators');

const { findEmployeeForLogin } = require(path.join(
  __dirname,
  '..',
  'src',
  'modules',
  'auth',
  'services',
  'authService'
));

test('findEmployeeForLogin resolves email, exact phone number, last-10-digits, and empCode cleanly', async () => {
  const kajal = { id: 'HMPL65', empCode: 'HMPL65', email: 'ks359060@gmail.com', phoneNo: '+91 9876543210', status: 'ACTIVE', role: 'EMPLOYEE' };
  const duplicateA = { id: 'EMP_A', empCode: 'A1', email: 'a@t.test', phoneNo: '9999900000', status: 'ACTIVE', role: 'EMPLOYEE' };
  const duplicateB = { id: 'EMP_B', empCode: 'B1', email: 'b@t.test', phoneNo: '9999900000', status: 'ACTIVE', role: 'EMPLOYEE' };

  const FakeEmployee = {
    async findOne({ where }) {
      if (where.email === kajal.email) return kajal;
      return null;
    },
    async findAll({ where, attributes }) {
      if (attributes) return [kajal, duplicateA, duplicateB];
      const conds = where[Op.or] || [];
      if (conds.some((c) => c.empCode === 'HMPL65' || c.phoneNo === '+91 9876543210')) {
        return [kajal];
      }
      if (conds.some((c) => c.phoneNo === '9999900000')) {
        return [duplicateA, duplicateB];
      }
      return [];
    },
    async findByPk(id) {
      return id === kajal.id ? kajal : null;
    },
  };

  assert.equal((await findEmployeeForLogin(FakeEmployee, 'KS359060@GMAIL.COM', Op))?.id, 'HMPL65');
  assert.equal((await findEmployeeForLogin(FakeEmployee, '9876543210', Op))?.id, 'HMPL65');
  assert.equal((await findEmployeeForLogin(FakeEmployee, '+91 9876543210', Op))?.id, 'HMPL65');
  assert.equal((await findEmployeeForLogin(FakeEmployee, 'HMPL65', Op))?.id, 'HMPL65');
  assert.equal(await findEmployeeForLogin(FakeEmployee, '9999900000', Op), null, 'rejects ambiguous shared phone numbers');
});

test('web login route no longer blocks mobile app (EMPLOYEE) accounts', () => {
  const authRouteSource = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'modules', 'auth', 'routes', 'auth.js'),
    'utf8'
  );
  assert.equal(authRouteSource.includes('Mobile app accounts (EMPLOYEE) are not permitted'), false);
});
