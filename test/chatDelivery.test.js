// Verifies that a single chat message is stored once, emitted once per socket across rooms,
// and triggers FCM push without syncToChat echoing "<Sender Name>\n<Message>" back into chat.
const os = require('os');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-delivery-test-'));
process.env.STORAGE_PATH = TMP;
process.env.DATABASE_URL = '';
process.env.DB_DIALECT = 'sqlite';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const src = path.join(__dirname, '..', 'src');
const sequelize = require(path.join(src, 'config/database'));
const { Employee, Chat, ChatMember, Message, Notification, NotificationLog } = require(path.join(src, 'shared/models'));
const NotificationService = require(path.join(src, 'modules/hrms/notification/services/NotificationService'));
const { initSocketGateway } = require(path.join(src, 'sockets/socketGateway'));
const chatController = require(path.join(src, 'modules/chat/controllers/chatController'));

const JWT_SECRET = process.env.JWT_SECRET || 'hrms_jwt_secret_key_2026_super_secure';

/**
 * Minimal Socket.IO v4 WebSocket client built on Node's native WebSocket so
 * socketGateway can be exercised end-to-end without adding test-only dependencies.
 */
function connectSocketClient(port, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
    const events = [];
    let connected = false;

    const timer = setTimeout(() => reject(new Error('Socket connection timed out')), 5000);

    ws.addEventListener('message', (evt) => {
      const raw = String(evt.data);
      if (raw === '2') {
        ws.send('3'); // Engine.IO ping -> pong
        return;
      }
      if (raw.startsWith('0')) {
        ws.send(`40${JSON.stringify({ token })}`);
        return;
      }
      if (raw.startsWith('40')) {
        connected = true;
        clearTimeout(timer);
        resolve({
          events,
          emit(eventName, payload) {
            ws.send(`42${JSON.stringify([eventName, payload])}`);
          },
          close() {
            ws.close();
          },
        });
        return;
      }
      if (raw.startsWith('42')) {
        try {
          const [name, data] = JSON.parse(raw.slice(2));
          events.push({ name, data });
        } catch {}
      }
    });

    ws.addEventListener('error', (err) => {
      if (!connected) {
        clearTimeout(timer);
        reject(err?.error || new Error('WebSocket error'));
      }
    });
  });
}

test('chat delivery and notification sync', async (t) => {
  await sequelize.sync({ force: true });

  await Employee.create({
    id: 'admin',
    empCode: 'ADMIN',
    name: 'Admin',
    email: 'admin@t.test',
    password: 'x',
    status: 'ACTIVE',
    joiningDate: '2020-01-01',
    role: 'ADMIN',
  });
  await Employee.create({
    id: 'EMP0021',
    empCode: 'HMPL113',
    name: 'Aman Vishwakarma',
    email: 'aman@t.test',
    password: 'x',
    status: 'ACTIVE',
    joiningDate: '2020-01-01',
    role: 'EMPLOYEE',
    fcmToken: 'fcm-aman',
  });
  await Employee.create({
    id: 'EMP0020',
    empCode: 'HMPL70',
    name: 'Shikha Raghav',
    email: 'shikha@t.test',
    password: 'x',
    status: 'ACTIVE',
    joiningDate: '2020-01-01',
    role: 'EMPLOYEE',
    fcmToken: 'fcm-shikha',
  });

  const pushCalls = [];
  const origSendPush = NotificationService.sendPushNotification.bind(NotificationService);
  NotificationService.sendPushNotification = async (tokens, title, body, payload) => {
    pushCalls.push({ tokens, title, body, payload });
    return tokens.map(token => ({ token, success: true, error: null }));
  };

  const server = http.createServer();
  const io = initSocketGateway(server);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  t.after(async () => {
    NotificationService.sendPushNotification = origSendPush;
    await new Promise(resolve => io.close(resolve));
    await new Promise(resolve => server.close(resolve));
    await sequelize.close();
    fs.rmSync(TMP, { recursive: true, force: true });
  });

  const resetAll = async () => {
    pushCalls.length = 0;
    await Message.destroy({ where: {} });
    await ChatMember.destroy({ where: {} });
    await Chat.destroy({ where: {} });
    await NotificationLog.destroy({ where: {} });
    await Notification.destroy({ where: {} });
  };

  await t.test('NotificationService skips syncToChat for CHAT notifications while still sending FCM push', async () => {
    await resetAll();
    const chat = await Chat.create({ type: 'DIRECT', lastMessageText: 'Old', lastMessageAt: new Date() });
    await ChatMember.bulkCreate([
      { chatId: chat.id, employeeId: 'EMP0021', role: 'MEMBER' },
      { chatId: chat.id, employeeId: 'EMP0020', role: 'MEMBER' },
    ]);

    await NotificationService.sendToEmployee('EMP0020', 'Aman Vishwakarma', 'Hii', { type: 'CHAT', chatId: chat.id }, 'EMP0021');
    await NotificationService.sendToEmployee('EMP0020', 'Aman Vishwakarma', 'Hello', JSON.stringify({ type: 'CHAT_MESSAGE' }), 'EMP0021');
    await NotificationService.sendToEmployee('EMP0020', 'Aman Vishwakarma', 'No echo', { skipChatSync: true }, 'EMP0021');

    assert.equal(pushCalls.length, 3);
    assert.equal(await Message.count(), 0);

    // Non-chat system notifications continue mirroring to 1-on-1 admin chat
    await NotificationService.sendToEmployee('EMP0020', 'Geofence Boundary Alert', 'Outside work location', { type: 'OUTSIDE_GEOFENCE' }, 'SYSTEM');
    const adminMessages = await Message.findAll({ raw: true });
    assert.equal(adminMessages.length, 1);
    assert.equal(adminMessages[0].senderId, 'admin');
    assert.equal(adminMessages[0].content, 'Geofence Boundary Alert\nOutside work location');
  });

  await t.test('sendToMultiple skips syncToChat for CHAT payloads and keeps mirroring announcements', async () => {
    await resetAll();
    await NotificationService.sendToMultiple(['EMP0020'], 'Aman', 'Ping', { type: 'CHAT' }, 'EMP0021');
    assert.equal(await Message.count(), 0);

    await NotificationService.sendToMultiple(['EMP0020'], 'Holiday Notice', 'Office closed tomorrow', { type: 'ANNOUNCEMENT' }, 'admin');
    const msgs = await Message.findAll({ raw: true });
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].content, 'Holiday Notice\nOffice closed tomorrow');
  });

  await t.test('socket send_message creates 1 DB message, emits receive_message once per recipient, and triggers 1 FCM push', async () => {
    await resetAll();
    const chat = await Chat.create({ type: 'DIRECT', lastMessageText: 'Chat initialized', lastMessageAt: new Date() });
    await ChatMember.bulkCreate([
      { chatId: chat.id, employeeId: 'EMP0021', role: 'MEMBER' },
      { chatId: chat.id, employeeId: 'EMP0020', role: 'MEMBER' },
    ]);

    const senderClient = await connectSocketClient(port, jwt.sign({ id: 'EMP0021' }, JWT_SECRET));
    const recipientClient = await connectSocketClient(port, jwt.sign({ id: 'EMP0020' }, JWT_SECRET));

    try {
      // Both users actively have the chat open (in chat:<id> AND user:<id>)
      senderClient.emit('join_chat', chat.id);
      recipientClient.emit('join_chat', chat.id);
      await new Promise(r => setTimeout(r, 80));

      senderClient.emit('send_message', { chatId: chat.id, content: 'Hii', tempId: 'tmp-1' });
      await new Promise(r => setTimeout(r, 250));

      const dbMsgs = await Message.findAll({ where: { chatId: chat.id }, order: [['createdAt', 'ASC']], raw: true });
      assert.equal(dbMsgs.length, 1, 'Expected only one persisted message row without "<Name>\\nHii" duplicate');
      assert.equal(dbMsgs[0].content, 'Hii');

      const updatedChat = await Chat.findByPk(chat.id, { raw: true });
      assert.equal(updatedChat.lastMessageText, 'Hii');

      const recvOnRecipient = recipientClient.events.filter(e => e.name === 'receive_message');
      const notifOnRecipient = recipientClient.events.filter(e => e.name === 'new_message_notification');
      const recvOnSender = senderClient.events.filter(e => e.name === 'receive_message');

      assert.equal(recvOnRecipient.length, 1, 'Recipient in both chat and user rooms must receive_message only once');
      assert.equal(notifOnRecipient.length, 1);
      assert.equal(recvOnSender.length, 1);

      assert.equal(pushCalls.length, 1);
      assert.deepEqual(pushCalls[0].tokens, ['fcm-shikha']);
      assert.equal(pushCalls[0].title, 'Aman Vishwakarma');
      assert.equal(pushCalls[0].body, 'Hii');
      assert.equal(pushCalls[0].payload.type, 'CHAT');
    } finally {
      senderClient.close();
      recipientClient.close();
      await new Promise(r => setTimeout(r, 50));
    }
  });

  await t.test('getOrCreateDirectChat stores canonical Employee.id even when targetEmployeeId is passed as empCode', async () => {
    await resetAll();
    let jsonBody = null;
    const req = { body: { currentUserId: 'HMPL113', targetEmployeeId: 'HMPL70' } };
    const res = {
      status() { return this; },
      json(body) { jsonBody = body; return body; },
    };

    await chatController.getOrCreateDirectChat(req, res);
    assert.equal(jsonBody.success, true);
    assert.equal(jsonBody.otherUser.id, 'EMP0020');

    const members = await ChatMember.findAll({ where: { chatId: jsonBody.chatId }, raw: true });
    assert.deepEqual(members.map(m => m.employeeId).sort(), ['EMP0020', 'EMP0021']);
  });
});
