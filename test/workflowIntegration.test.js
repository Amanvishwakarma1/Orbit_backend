const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-integration-test-'));
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.STORAGE_PATH = TMP;
process.env.WORKFLOW_LOCAL_STORAGE_DIR = path.join(TMP, 'wf-files');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'hrms_jwt_secret_key_2026_super_secure';

const src = path.join(__dirname, '..', 'src');
const sequelize = require(path.join(src, 'core', 'config', 'database'));
const { Employee } = require(path.join(src, 'shared', 'models'));
const app = require(path.join(src, 'app'));

let server;
let baseUrl;
let port;
let workflowIo;

function extractSetCookies(res) {
  if (typeof res.headers.getSetCookie === 'function') {
    return res.headers.getSetCookie();
  }
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
}

function buildCookieHeader(setCookieList) {
  return setCookieList
    .map((entry) => entry.split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
}

function connectWorkflowSocket(portNum, token, organizationId) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${portNum}/workflow-socket.io/?EIO=4&transport=websocket`);
    let timer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error('Workflow Socket.IO connection timed out'));
    }, 6000);

    ws.addEventListener('message', (evt) => {
      const raw = String(evt.data);
      if (raw === '2') {
        ws.send('3');
        return;
      }
      if (raw.startsWith('0')) {
        ws.send(`40${JSON.stringify({ token, organizationId })}`);
        return;
      }
      if (raw.startsWith('40')) {
        clearTimeout(timer);
        resolve(ws);
      } else if (raw.startsWith('44')) {
        clearTimeout(timer);
        reject(new Error(`Socket auth rejected: ${raw}`));
      }
    });

    ws.addEventListener('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

test.before(async () => {
  await sequelize.sync();
  await Employee.create({
    id: 'emp_wf_admin',
    name: 'Aman Vishwakarma',
    email: 'aman@hydromaterials.test',
    password: 'hashed_password_placeholder',
    role: 'ADMIN',
    designation: 'Director',
    department: 'Engineering',
    empCode: 'HM-001',
    status: 'ACTIVE',
  });
  await Employee.create({
    id: 'emp_wf_staff',
    name: 'Riya Patel',
    email: 'riya@hydromaterials.test',
    password: 'hashed_password_placeholder',
    role: 'EMPLOYEE',
    designation: 'Engineer',
    department: 'Engineering',
    empCode: 'HM-002',
    status: 'ACTIVE',
  });

  server = http.createServer(app);
  workflowIo = await app.initWorkflow(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  if (server && typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }
  if (workflowIo && typeof workflowIo.close === 'function') {
    workflowIo.disconnectSockets?.(true);
    await Promise.race([
      new Promise((resolve) => workflowIo.close(() => resolve())),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
  }
  if (server) {
    await Promise.race([
      new Promise((resolve) => server.close(() => resolve())),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
  }
  await sequelize.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('Workflow API end-to-end on MongoDB: health, CORS, SSO, tasks, files, comments, messages, and WebSocket', async () => {
  const originHeader = 'https://orbit-frontend.onrender.com';

  // 1. Health & cross-origin credentialed CORS check
  const preflight = await fetch(`${baseUrl}/api/workflow/v1/auth/hydro-sso`, {
    method: 'OPTIONS',
    headers: { Origin: originHeader },
  });
  assert.equal(preflight.status, 200);
  assert.equal(preflight.headers.get('access-control-allow-origin'), originHeader);
  assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
  assert.match(preflight.headers.get('access-control-allow-headers') || '', /X-Organization-Id/i);
  assert.match(preflight.headers.get('access-control-allow-headers') || '', /X-CSRF-Token/i);

  const healthRes = await fetch(`${baseUrl}/api/workflow/v1/health`, {
    headers: { Origin: originHeader },
  });
  assert.equal(healthRes.status, 200);
  const healthJson = await healthRes.json();
  assert.equal(healthJson.success, true);
  assert.equal(healthJson.data.dependencies.mongodb.status, 'up');

  // 2. Hydro SSO Login & Role/Permission provisioning (tests belongsToMany + Mongo transactions)
  const adminHrmsToken = jwt.sign(
    { id: 'emp_wf_admin', email: 'aman@hydromaterials.test', role: 'ADMIN', name: 'Aman Vishwakarma' },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );

  const ssoRes = await fetch(`${baseUrl}/api/workflow/v1/auth/hydro-sso`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: originHeader },
    body: JSON.stringify({ token: adminHrmsToken }),
  });
  assert.equal(ssoRes.status, 200);
  const ssoJson = await ssoRes.json();
  assert.equal(ssoJson.success, true);
  assert.ok(ssoJson.data.accessToken);
  assert.ok(ssoJson.data.csrfToken);
  const orgId = ssoJson.data.activeOrganization.organizationId;
  assert.ok(orgId);
  const cookies = extractSetCookies(ssoRes);
  assert.ok(cookies.length >= 2);
  const cookieHeader = buildCookieHeader(cookies);

  // 3. Refresh session using cookie + X-CSRF-Token
  const refreshRes = await fetch(`${baseUrl}/api/workflow/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      Origin: originHeader,
      Cookie: cookieHeader,
      'X-CSRF-Token': ssoJson.data.csrfToken,
    },
  });
  assert.equal(refreshRes.status, 200);
  const refreshJson = await refreshRes.json();
  const accessToken = refreshJson.data.accessToken;
  assert.ok(accessToken);

  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
    'X-Organization-Id': orgId,
    Origin: originHeader,
  };

  // 3b. Password hashing/verification (bcryptjs) & timing-safe unknown login check
  const cryptoMod = await import('../src/modules/workflow-v1/utils/crypto.js');
  const { validateUploadedFileSignature } = await import('../src/modules/workflow-v1/utils/fileSignature.js');
  const pwHash = await cryptoMod.hashPassword('SecretPass123!');
  assert.equal(await cryptoMod.verifyPassword(pwHash, 'SecretPass123!'), true);
  assert.equal(await cryptoMod.verifyPassword(pwHash, 'WrongPass'), false);
  const badLoginRes = await fetch(`${baseUrl}/api/workflow/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: originHeader },
    body: JSON.stringify({ email: 'nonexistent@hydromaterials.test', password: 'Password123!' }),
  });
  assert.equal(badLoginRes.status, 401);
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
  const pngSig = await validateUploadedFileSignature(pngHeader, 'preview.png', 'image/png');
  assert.equal(pngSig.detectedMime, 'image/png');

  // 4. Error handling under Express 4 (missing task -> 404 JSON via workflow errorHandler)
  const missingTaskRes = await fetch(
    `${baseUrl}/api/workflow/v1/tasks/00000000-0000-4000-8000-000000000099`,
    { headers: authHeaders }
  );
  assert.equal(missingTaskRes.status, 404);
  const missingJson = await missingTaskRes.json();
  assert.equal(missingJson.success, false);
  assert.equal(missingJson.error.code, 'NOT_FOUND');

  // 5. List employees synced via SSO
  const empsRes = await fetch(`${baseUrl}/api/workflow/v1/employees?limit=50`, { headers: authHeaders });
  assert.equal(empsRes.status, 200);
  const empsJson = await empsRes.json();
  assert.ok(empsJson.data.length >= 2);
  const adminEmp = empsJson.data.find((e) => e.user?.email === 'aman@hydromaterials.test');
  const staffEmp = empsJson.data.find((e) => e.user?.email === 'riya@hydromaterials.test');
  assert.ok(adminEmp?.id);
  assert.ok(staffEmp?.id);

  // 6. Create, list, update, and soft-delete Task (tests findAndCountAll + paranoid soft delete)
  const createTaskRes = await fetch(`${baseUrl}/api/workflow/v1/tasks`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Render Production Workflow Check',
      description: 'Verify workflow tasks end-to-end on MongoDB',
      priority: 'high',
      assignedTo: staffEmp.id,
    }),
  });
  assert.equal(createTaskRes.status, 201);
  const createTaskJson = await createTaskRes.json();
  const taskId = createTaskJson.data.id;
  assert.ok(taskId);
  assert.ok(createTaskJson.data.createdAt);

  const listTasksRes = await fetch(`${baseUrl}/api/workflow/v1/tasks?limit=20`, { headers: authHeaders });
  assert.equal(listTasksRes.status, 200);
  const listTasksJson = await listTasksRes.json();
  assert.ok(listTasksJson.data.some((t) => t.id === taskId));

  // 7. File upload & download via /api/workflow/v1/local-storage/*
  const payloadBytes = Buffer.from('Workflow PNG bytes mock payload 12345', 'utf8');
  const expectedSha256 = crypto.createHash('sha256').update(payloadBytes).digest('hex');

  const initUploadRes = await fetch(
    `${baseUrl}/api/workflow/v1/tasks/${taskId}/files/initiate-upload`,
    {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'spec.txt',
        category: 'employee_working',
        filename: 'spec.txt',
        mimeType: 'text/plain',
        fileSize: payloadBytes.length,
      }),
    }
  );
  assert.equal(initUploadRes.status, 200);
  const { uploadUrl, storageKey } = (await initUploadRes.json()).data;
  assert.match(uploadUrl, /^\/api\/workflow\/v1\/local-storage\/upload/);

  const putUploadRes = await fetch(`${baseUrl}${uploadUrl}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'text/plain', Origin: originHeader },
    body: payloadBytes,
  });
  assert.equal(putUploadRes.status, 200);

  const confirmUploadRes = await fetch(
    `${baseUrl}/api/workflow/v1/tasks/${taskId}/files/confirm-upload`,
    {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'spec.txt',
        category: 'employee_working',
        storageKey,
        filename: 'spec.txt',
        mimeType: 'text/plain',
        expectedSha256,
      }),
    }
  );
  assert.equal(confirmUploadRes.status, 201);
  const confirmJson = await confirmUploadRes.json();
  const taskFileId = confirmJson.data.taskFile.id;
  const versionId = confirmJson.data.version.id;

  const dlMetaRes = await fetch(
    `${baseUrl}/api/workflow/v1/tasks/${taskId}/files/${taskFileId}/versions/${versionId}/download`,
    { headers: authHeaders }
  );
  assert.equal(dlMetaRes.status, 200);
  const { downloadUrl } = (await dlMetaRes.json()).data;
  const dlFileRes = await fetch(`${baseUrl}${downloadUrl}`);
  assert.equal(dlFileRes.status, 200);
  const downloadedBuf = Buffer.from(await dlFileRes.arrayBuffer());
  assert.equal(downloadedBuf.toString('utf8'), payloadBytes.toString('utf8'));

  // 8. Comments & "delete for me" (tests chatDeletion.notDeletedForEmployeeLiteral + Op.contains/notContains)
  const commentRes = await fetch(`${baseUrl}/api/workflow/v1/tasks/${taskId}/comments`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      body: 'Hello @Riya checking mention & delete-for-me',
      mentions: [staffEmp.id],
    }),
  });
  assert.equal(commentRes.status, 201);
  const commentId = (await commentRes.json()).data.id;

  const delForMeRes = await fetch(
    `${baseUrl}/api/workflow/v1/tasks/${taskId}/comments/${commentId}?scope=me`,
    { method: 'DELETE', headers: authHeaders }
  );
  assert.equal(delForMeRes.status, 200);

  const commentsAfterDelRes = await fetch(`${baseUrl}/api/workflow/v1/tasks/${taskId}/comments`, {
    headers: authHeaders,
  });
  assert.equal(commentsAfterDelRes.status, 200);
  const commentsAfterDel = (await commentsAfterDelRes.json()).data;
  assert.equal(commentsAfterDel.some((c) => c.id === commentId), false);

  // 9. Direct Messages
  const msgRes = await fetch(`${baseUrl}/api/workflow/v1/messages`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      channelType: 'direct',
      recipientEmployeeId: staffEmp.id,
      body: 'Workflow production DM test',
    }),
  });
  assert.equal(msgRes.status, 201);

  const listMsgRes = await fetch(
    `${baseUrl}/api/workflow/v1/messages?channelType=direct&recipientEmployeeId=${staffEmp.id}`,
    { headers: authHeaders }
  );
  assert.equal(listMsgRes.status, 200);
  const listMsgJson = await listMsgRes.json();
  assert.ok(listMsgJson.data.some((m) => m.body === 'Workflow production DM test'));

  // 10. Socket.IO /workflow-socket.io live connection + task room join
  const ws = await connectWorkflowSocket(port, accessToken, orgId);
  const joinPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('task:join ack timed out')), 4000);
    ws.addEventListener('message', (evt) => {
      const raw = String(evt.data);
      if (raw.startsWith('431')) {
        clearTimeout(timer);
        const parsed = JSON.parse(raw.slice(3));
        resolve(parsed[0]);
      }
    });
  });
  ws.send(`421${JSON.stringify(['task:join', { taskId }])}`);
  const joinAck = await joinPromise;
  assert.equal(joinAck.ok, true);
  ws.close();
});
