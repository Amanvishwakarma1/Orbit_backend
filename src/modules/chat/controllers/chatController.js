const { Op } = require('../../../core/database/mongoOperators');
const sequelize = require('../../../config/database');
const { Employee, Chat, ChatMember, Message, Attachment, ReadReceipt, PinnedChat, ArchivedChat } = require('../../../shared/models');
const NotificationService = require('../../hrms/notification/services/NotificationService');
const { getIO } = require('../../../sockets/socketGateway');
const taskChatBridge = require('../services/taskChatBridgeService');
const path = require('path');
const fs = require('fs');

// 1. Directory Search
exports.getEmployees = async (req, res) => {
  try {
    const { search, department, currentUserId } = req.query;
    const currentId = currentUserId || req.user?.id;
    let whereClause = {};

    if (currentId) {
      whereClause.id = { [Op.ne]: String(currentId) };
    }

    if (department && department !== 'ALL') {
      whereClause.department = department;
    }

    if (search && search.trim()) {
      const likeOp = Op.iLike;
      const term = `%${search.trim()}%`;
      whereClause[Op.or] = [
        { name: { [likeOp]: term } },
        { id: { [likeOp]: term } },
        { department: { [likeOp]: term } },
        { designation: { [likeOp]: term } },
        { email: { [likeOp]: term } },
      ];
    }

    const employees = await Employee.findAll({
      where: whereClause,
      attributes: ['id', 'name', 'email', 'role', 'designation', 'department', 'gender', 'avatar', 'isOnline', 'lastSeen', 'status'],
      order: [['isOnline', 'DESC'], ['name', 'ASC']],
    });

    // Fallback: if search/filter isn't active and excluding currentId returned empty array, return all employees
    let resultList = employees;
    if (resultList.length === 0 && currentId && !search && (!department || department === 'ALL')) {
      resultList = await Employee.findAll({
        attributes: ['id', 'name', 'email', 'role', 'designation', 'department', 'gender', 'avatar', 'isOnline', 'lastSeen', 'status'],
        order: [['isOnline', 'DESC'], ['name', 'ASC']],
      });
    }

    const taskChats = await taskChatBridge.listMobileTaskChats(
      sequelize,
      req.user || (currentId ? { id: currentId } : null),
      { search, department }
    );
    const combinedList = [...resultList, ...taskChats];

    return res.json({
      success: true,
      employees: combinedList,
      data: combinedList,
      users: combinedList,
      result: combinedList
    });
  } catch (error) {
    console.error('Error in getEmployees (chat):', error);
    return res.status(500).json({ success: false, error: error.message });
  }
};

// 2. Active Conversations List
exports.getConversations = async (req, res) => {
  try {
    const rawId = req.query.employeeId || req.query.currentUserId || req.user?.id;
    if (!rawId) {
      const allChats = await Chat.findAll({ limit: 20 });
      return res.json({ success: true, conversations: allChats, data: allChats, chats: allChats });
    }

    const emp = await Employee.findOne({
      where: {
        [Op.or]: [
          { id: String(rawId) },
          { empCode: String(rawId) },
          { name: String(rawId) }
        ]
      }
    });

    const possibleIds = [String(rawId)];
    if (emp) {
      if (emp.id && !possibleIds.includes(String(emp.id))) possibleIds.push(String(emp.id));
      if (emp.empCode && !possibleIds.includes(String(emp.empCode))) possibleIds.push(String(emp.empCode));
    }

    const memberships = await ChatMember.findAll({
      where: { employeeId: { [Op.in]: possibleIds } },
      include: [{
        model: Chat,
        as: 'chat',
        include: [{
          model: ChatMember,
          as: 'members',
          include: [{
            model: Employee,
            as: 'employee',
            attributes: ['id', 'name', 'email', 'designation', 'department', 'gender', 'avatar', 'isOnline', 'lastSeen'],
          }],
        }],
      }],
      order: [[{ model: Chat, as: 'chat' }, 'lastMessageAt', 'DESC']],
    });

    const pinnedRecords = await PinnedChat.findAll({ where: { employeeId: { [Op.in]: possibleIds } } });
    const archivedRecords = await ArchivedChat.findAll({ where: { employeeId: { [Op.in]: possibleIds } } });
    const pinnedSet = new Set(pinnedRecords.map(p => p.chatId));
    const archivedSet = new Set(archivedRecords.map(a => a.chatId));

    const conversations = [];
    for (const mem of memberships) {
      if (!mem.chat) continue;
      const otherMember = mem.chat.members.find(m => !possibleIds.includes(String(m.employeeId))) || mem.chat.members[0];
      const otherEmployee = otherMember ? otherMember.employee : null;
      const unreadCount = await Message.count({
        where: {
          chatId: mem.chat.id,
          senderId: { [Op.notIn]: possibleIds },
          status: { [Op.ne]: 'READ' },
        },
      });

      conversations.push({
        chatId: mem.chat.id,
        id: mem.chat.id,
        type: mem.chat.type,
        title: mem.chat.title || (otherEmployee ? otherEmployee.name : 'Employee'),
        lastMessageText: mem.chat.lastMessageText || 'No messages yet',
        lastMessageAt: mem.chat.lastMessageAt,
        unreadCount,
        isPinned: pinnedSet.has(mem.chat.id),
        isArchived: archivedSet.has(mem.chat.id),
        otherUser: otherEmployee,
      });
    }

    const taskConversations = await taskChatBridge.listMobileTaskChats(
      sequelize,
      req.user || { id: rawId },
      {}
    );
    for (const tc of taskConversations) {
      conversations.push({
        ...tc,
        isPinned: pinnedSet.has(tc.id),
        isArchived: archivedSet.has(tc.id),
      });
    }

    return res.json({
      success: true,
      conversations,
      data: conversations,
      chats: conversations
    });
  } catch (error) {
    console.error('Error in getConversations (chat):', error);
    return res.status(500).json({ success: false, error: error.message });
  }
};

// 3. Initiate or Get 1-on-1 Direct Chat
exports.getOrCreateDirectChat = async (req, res) => {
  try {
    const { currentUserId, targetEmployeeId } = req.body;
    const rawSender = currentUserId || req.user?.id;
    if (!rawSender || !targetEmployeeId) {
      return res.status(400).json({ success: false, error: 'Both senderId and targetEmployeeId are required' });
    }

    const normalizedTarget = String(targetEmployeeId).replace(/^task:/i, '');
    const taskDescriptor = await taskChatBridge.getTaskChatDescriptor(
      sequelize,
      normalizedTarget,
      req.user || { id: rawSender }
    );
    if (taskDescriptor) {
      return res.json({
        success: true,
        ...taskDescriptor,
        chat: { id: taskDescriptor.chatId, type: 'GROUP', title: taskDescriptor.title },
        isNew: false,
      });
    }

    // Resolve sender and target employees
    const [senderEmp, targetEmp] = await Promise.all([
      Employee.findOne({ where: { [Op.or]: [{ id: String(rawSender) }, { empCode: String(rawSender) }] } }),
      Employee.findOne({ where: { [Op.or]: [{ id: String(targetEmployeeId) }, { empCode: String(targetEmployeeId) }] } })
    ]);

    const senderId = senderEmp ? String(senderEmp.id) : String(rawSender);
    const targetId = targetEmp ? String(targetEmp.id) : String(targetEmployeeId);

    const existingSenderMemberships = await ChatMember.findAll({
      where: { employeeId: { [Op.in]: [senderId, String(rawSender)] } },
      attributes: ['chatId'],
    });

    const senderChatIds = existingSenderMemberships.map(m => m.chatId);
    if (senderChatIds.length > 0) {
      const existingDirectMember = await ChatMember.findOne({
        where: {
          chatId: { [Op.in]: senderChatIds },
          employeeId: { [Op.in]: [targetId, String(targetEmployeeId)] },
        },
      });

      if (existingDirectMember) {
        const existingChat = await Chat.findByPk(existingDirectMember.chatId);
        const targetUser = await Employee.findByPk(targetId, {
          attributes: ['id', 'name', 'email', 'designation', 'department', 'gender', 'avatar', 'isOnline', 'lastSeen'],
        });

        return res.json({
          success: true,
          chatId: existingChat.id,
          id: existingChat.id,
          chat: existingChat,
          otherUser: targetUser,
          isNew: false,
        });
      }
    }

    const newChat = await Chat.create({
      type: 'DIRECT',
      lastMessageText: 'Chat initialized',
      lastMessageAt: new Date(),
    });

    await ChatMember.bulkCreate([
      { chatId: newChat.id, employeeId: String(senderId), role: 'MEMBER' },
      { chatId: newChat.id, employeeId: String(targetId), role: 'MEMBER' },
    ]);

    const targetUser = await Employee.findByPk(targetId, {
      attributes: ['id', 'name', 'email', 'designation', 'department', 'gender', 'avatar', 'isOnline', 'lastSeen'],
    });

    return res.json({
      success: true,
      chatId: newChat.id,
      id: newChat.id,
      chat: newChat,
      otherUser: targetUser,
      isNew: true,
    });
  } catch (error) {
    console.error('Error in getOrCreateDirectChat:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
};

// 4. Message History Pagination
exports.getMessages = async (req, res) => {
  try {
    const { chatId } = req.params;
    const { limit = 50, offset = 0 } = req.query;

    if (await taskChatBridge.isWorkflowTaskChat(sequelize, chatId)) {
      const taskMessages = await taskChatBridge.getTaskMessagesForMobile(
        sequelize,
        chatId,
        req.user || { id: req.query.employeeId || req.query.currentUserId },
        { limit, offset }
      );
      if (taskMessages === null) {
        return res.status(403).json({ success: false, error: 'Not authorized to view this task chat' });
      }
      return res.json({
        success: true,
        messages: taskMessages,
        data: taskMessages,
      });
    }

    const messages = await Message.findAll({
      where: { chatId },
      include: [
        { model: Attachment, as: 'attachments' },
        { model: Message, as: 'parentMessage', include: [{ model: Attachment, as: 'attachments' }] },
      ],
      order: [['createdAt', 'DESC']],
      limit: parseInt(limit),
      offset: parseInt(offset),
    });

    const reversed = messages.reverse();

    return res.json({
      success: true,
      messages: reversed,
      data: reversed
    });
  } catch (error) {
    console.error('Error in getMessages:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
};

// 5. Upload File Attachment
exports.uploadAttachment = async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'No file uploaded' });
    const { uploadBufferToCloudinary } = require('../../../shared/services/cloudinaryService');

    let fileType = 'PDF';
    const ext = path.extname(req.file.originalname).toLowerCase();
    if (['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext)) fileType = 'IMAGE';
    else if (['.xlsx', '.xls', '.csv'].includes(ext)) fileType = 'EXCEL';
    else if (['.doc', '.docx'].includes(ext)) fileType = 'WORD';
    else if (['.zip', '.rar', '.7z'].includes(ext)) fileType = 'ZIP';

    const cloudRes = await uploadBufferToCloudinary(req.file.buffer, {
      folder: 'hydro-hrms/chat',
      mimeType: req.file.mimetype || 'application/octet-stream',
      originalName: req.file.originalname,
      resourceType: 'auto'
    });
    const fileUrl = cloudRes.secure_url;

    return res.json({
      success: true,
      attachment: {
        fileName: req.file.originalname,
        fileUrl,
        fileType,
        fileSize: req.file.size,
        mimeType: req.file.mimetype,
      },
    });
  } catch (error) {
    console.error('Error in uploadAttachment:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
};

// 6. Delete Message
exports.deleteMessage = async (req, res) => {
  try {
    const { id } = req.params;
    const handledTaskComment = await taskChatBridge.deleteTaskCommentFromMobile(sequelize, id, {
      deleteForAll: Boolean(req.body?.deleteForAll),
      employeeId: req.body?.employeeId || req.user?.id,
      userCtx: req.user,
    });
    if (handledTaskComment) {
      return res.json({ success: true, message: 'Message deleted' });
    }
    await Message.destroy({ where: { id } });
    return res.json({ success: true, message: 'Message deleted' });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
};

// 7. Edit Message
exports.editMessage = async (req, res) => {
  try {
    const { id } = req.params;
    const { content } = req.body;
    const handledTaskComment = await taskChatBridge.editTaskCommentFromMobile(
      sequelize,
      id,
      content,
      req.user || req.body?.employeeId
    );
    if (handledTaskComment) {
      return res.json({ success: true, message: 'Message updated' });
    }
    await Message.update({ content }, { where: { id } });
    return res.json({ success: true, message: 'Message updated' });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
};

// 7b. Mark Chat As Read (Direct + Task Chats)
exports.markChatAsRead = async (req, res) => {
  try {
    const chatId = req.params.chatId || req.body?.chatId;
    const empId = req.body?.employeeId || req.user?.id;
    if (!chatId) {
      return res.status(400).json({ success: false, error: 'chatId is required' });
    }

    if (await taskChatBridge.isWorkflowTaskChat(sequelize, chatId)) {
      await taskChatBridge.markTaskChatSeenByUser(sequelize, chatId, req.user || empId);
      return res.json({ success: true });
    }

    if (empId) {
      await Message.update(
        { status: 'READ' },
        {
          where: {
            chatId,
            senderId: { [Op.ne]: String(empId) },
            status: { [Op.ne]: 'READ' },
          },
        }
      );
    }
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
};

// 8. Toggle Pin Chat
exports.togglePinChat = async (req, res) => {
  try {
    const { chatId, employeeId } = req.body;
    const currentEmpId = employeeId || req.user?.id;
    const existing = await PinnedChat.findOne({ where: { chatId, employeeId: String(currentEmpId) } });

    if (existing) {
      await existing.destroy();
      return res.json({ success: true, isPinned: false });
    } else {
      await PinnedChat.create({ chatId, employeeId: String(currentEmpId) });
      return res.json({ success: true, isPinned: true });
    }
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
};

// 9. Toggle Archive Chat
exports.toggleArchiveChat = async (req, res) => {
  try {
    const { chatId, employeeId } = req.body;
    const currentEmpId = employeeId || req.user?.id;
    const existing = await ArchivedChat.findOne({ where: { chatId, employeeId: String(currentEmpId) } });

    if (existing) {
      await existing.destroy();
      return res.json({ success: true, isArchived: false });
    } else {
      await ArchivedChat.create({ chatId, employeeId: String(currentEmpId) });
      return res.json({ success: true, isArchived: true });
    }
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
};

// 10. Internal Dispatch Bridge (called by workflow-backend when dashboard sends messages)
exports.dispatchInternalMessages = async (req, res) => {
  try {
    const expectedSecret = process.env.INTERNAL_API_SECRET || process.env.JWT_SECRET || 'super_secret_hrms_token_key_2026';
    const providedSecret = req.headers['x-internal-key'];
    if (!providedSecret || String(providedSecret) !== String(expectedSecret)) {
      return res.status(403).json({ success: false, error: 'Forbidden: invalid internal key' });
    }

    const dispatches = Array.isArray(req.body?.dispatches) ? req.body.dispatches : [];
    if (dispatches.length === 0) {
      return res.json({ success: true, dispatched: 0, results: [] });
    }

    const io = getIO() || req.app?.get('io');
    const results = [];
    const emittedTaskRooms = new Set();

    for (const item of dispatches) {
      if (!item?.chatId || !item?.messageId || !item?.recipientId || !item?.senderId) continue;

      try {
        const recipientLookup = String(item.recipientId).trim();
        const targetEmp = await Employee.findOne({
          where: {
            [Op.or]: [
              { id: recipientLookup },
              { empCode: recipientLookup },
            ],
          },
          attributes: ['id', 'empCode', 'name'],
        });

        const resolvedRecipientId = targetEmp ? String(targetEmp.id) : recipientLookup;
        const roomIds = Array.from(new Set([
          recipientLookup,
          resolvedRecipientId,
          targetEmp?.empCode ? String(targetEmp.empCode) : null,
        ].filter(Boolean)));

        const createdIso = item.createdAt ? new Date(item.createdAt).toISOString() : new Date().toISOString();
        const savedAttachments = Array.isArray(item.attachments) ? item.attachments : [];
        const fullMsg = {
          id: String(item.messageId),
          chatId: String(item.chatId),
          senderId: String(item.senderId),
          content: item.content || '',
          type: item.type || 'TEXT',
          parentMessageId: item.parentMessageId || null,
          status: 'SENT',
          attachments: savedAttachments,
          createdAt: createdIso,
          updatedAt: createdIso,
        };

        if (io && roomIds.length > 0) {
          const roomEmitKey = `${item.chatId}:${item.messageId}:${item.senderId}`;
          const shouldEmitChatRoom = !emittedTaskRooms.has(roomEmitKey);
          emittedTaskRooms.add(roomEmitKey);

          let receiveBroadcast = shouldEmitChatRoom ? io.to(`chat:${item.chatId}`) : null;
          for (const rId of roomIds) {
            receiveBroadcast = receiveBroadcast ? receiveBroadcast.to(`user:${rId}`) : io.to(`user:${rId}`);
          }
          if (item.excludeSenderRoom) {
            receiveBroadcast = receiveBroadcast.except(`user:${item.excludeSenderRoom}`);
          }
          receiveBroadcast.emit('receive_message', fullMsg);

          for (const rId of roomIds) {
            io.to(`user:${rId}`).emit('new_message_notification', {
              chatId: String(item.chatId),
              message: fullMsg,
            });
          }
        }

        if (item.skipPush) {
          results.push({
            recipientId: resolvedRecipientId,
            chatId: String(item.chatId),
            messageId: String(item.messageId),
            success: true,
            notificationId: null,
          });
          continue;
        }

        const firstAtt = savedAttachments[0];
        let notifBody = String(item.notifBody || item.content || '').trim();
        if (!notifBody) {
          if (fullMsg.type === 'IMAGE' || firstAtt?.fileType === 'IMAGE') {
            notifBody = '📷 Photo';
          } else if (firstAtt) {
            notifBody = `📄 ${firstAtt.fileName || 'File'}`;
          } else {
            notifBody = 'Sent a message';
          }
        }

        const pushTitle = String(item.pushTitle || item.senderName || 'Team Member');
        const chatPayload = {
          type: 'CHAT',
          click_action: 'FLUTTER_NOTIFICATION_CLICK',
          chatId: String(item.chatId),
          senderId: String(item.notifTargetSenderId || item.senderId),
          senderName: String(item.notifSenderName || pushTitle),
          message: String(notifBody),
          channelType: String(item.channelType || 'direct'),
          ...(item.channelName ? { channelName: String(item.channelName) } : {}),
          timestamp: createdIso,
        };

        const notifRes = await NotificationService.sendToEmployee(
          resolvedRecipientId,
          pushTitle,
          notifBody,
          chatPayload,
          String(item.senderId)
        );

        results.push({
          recipientId: resolvedRecipientId,
          chatId: String(item.chatId),
          messageId: String(item.messageId),
          success: Boolean(notifRes?.success),
          notificationId: notifRes?.notificationId || null,
        });
      } catch (itemErr) {
        console.warn('[Chat Internal Dispatch Item Error]', item?.recipientId, itemErr?.message);
        results.push({
          recipientId: String(item.recipientId),
          chatId: String(item.chatId),
          success: false,
          error: itemErr?.message || 'Dispatch failed',
        });
      }
    }

    return res.json({
      success: true,
      dispatched: results.length,
      results,
    });
  } catch (error) {
    console.error('Error in dispatchInternalMessages:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
};
