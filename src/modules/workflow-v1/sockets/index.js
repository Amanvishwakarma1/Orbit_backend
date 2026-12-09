import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Task, User, UserSession } from '../database/models/index.js';
import { withAuthUserTransaction, withTenantTransaction } from '../database/rlsContext.js';
import { resolveTenantMembership } from '../middleware/resolveOrganization.js';
import { canEmployeeViewTask, hasTaskCollaborationAccess } from '../modules/tasks/tasks.service.js';
import { verifyAccessToken } from '../utils/crypto.js';

let ioInstance = null;
const onlineUsersByOrg = new Map();

function addPresence(orgId, userId, socketId) {
  if (!orgId || !userId) return false;
  let orgMap = onlineUsersByOrg.get(orgId);
  if (!orgMap) {
    orgMap = new Map();
    onlineUsersByOrg.set(orgId, orgMap);
  }
  let sockets = orgMap.get(userId);
  const becameOnline = !sockets || sockets.size === 0;
  if (!sockets) {
    sockets = new Set();
    orgMap.set(userId, sockets);
  }
  sockets.add(socketId);
  return becameOnline;
}

function removePresence(orgId, userId, socketId) {
  if (!orgId || !userId) return false;
  const orgMap = onlineUsersByOrg.get(orgId);
  const sockets = orgMap?.get(userId);
  if (!sockets) return false;
  sockets.delete(socketId);
  if (sockets.size === 0) {
    orgMap.delete(userId);
    if (orgMap.size === 0) onlineUsersByOrg.delete(orgId);
    return true;
  }
  return false;
}

export function getOnlineUserIds(organizationId) {
  const orgMap = onlineUsersByOrg.get(organizationId);
  return orgMap ? [...orgMap.keys()] : [];
}

/**
 * Allows configured CORS origins as well as localhost and private RFC1918 LAN IPv4 origins
 * so browsers connecting over LAN IP (e.g. http://192.168.1.41:5173) establish WebSockets cleanly.
 */
export function isAllowedSocketOrigin(origin, allowedOrigins = env.corsAllowedOrigins) {
  if (!origin) return true;
  if (allowedOrigins.includes(origin)) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/i.test(
    origin
  );
}

export function initializeSocketServer(httpServer) {
  ioInstance = new Server(httpServer, {
    path: '/workflow-socket.io',
    cors: {
      origin: true,
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  ioInstance.use(async (socket, next) => {
    try {
      const authHeader = socket.handshake.headers?.authorization;
      const rawToken =
        socket.handshake.auth?.token ||
        (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : null);

      if (!rawToken) {
        return next(new Error('Authentication token required'));
      }

      const claims = verifyAccessToken(rawToken);
      const userId = claims.sub;
      const sessionId = claims.sid;

      const validUser = await withAuthUserTransaction(userId, async (transaction) => {
        const user = await User.findByPk(userId, {
          attributes: ['id', 'status'],
          transaction,
        });
        if (!user || user.status === 'disabled') return null;

        const session = await UserSession.findByPk(sessionId, {
          attributes: ['id', 'user_id', 'revoked_at', 'expires_at'],
          transaction,
        });
        if (!session || session.user_id !== userId || session.revoked_at || session.expires_at <= new Date()) {
          return null;
        }
        return user;
      });

      if (!validUser) {
        return next(new Error('Invalid or expired session'));
      }

      const orgId = socket.handshake.auth?.organizationId || claims.orgId || null;
      let tenant = null;
      if (orgId) {
        const resolved = await resolveTenantMembership({ userId, organizationId: orgId });
        if (resolved.denied) {
          return next(new Error('Organization access denied'));
        }
        tenant = resolved.tenant;
      }

      socket.data.userId = userId;
      socket.data.tenant = tenant;
      return next();
    } catch (err) {
      logger.warn({ err: err.message }, 'Rejected unauthenticated socket handshake');
      return next(new Error('Authentication failed'));
    }
  });

  ioInstance.on('connection', (socket) => {
    const userId = socket.data.userId;
    const tenant = socket.data.tenant;

    if (tenant?.organizationId && userId) {
      socket.join(`org:${tenant.organizationId}`);
      socket.join(`org:${tenant.organizationId}:user:${userId}`);
      if (addPresence(tenant.organizationId, userId, socket.id)) {
        ioInstance.to(`org:${tenant.organizationId}`).emit('chat:presence', {
          userId,
          online: true,
        });
      }
    }

    socket.on('org:switch', async (payload, callback) => {
      try {
        const targetOrgId = payload?.organizationId;
        const resolved = await resolveTenantMembership({ userId, organizationId: targetOrgId });
        if (resolved.denied) {
          if (typeof callback === 'function') callback({ ok: false, error: 'Forbidden' });
          return;
        }

        const prevOrgId = socket.data.tenant?.organizationId;
        if (prevOrgId) {
          socket.leave(`org:${prevOrgId}`);
          socket.leave(`org:${prevOrgId}:user:${userId}`);
          if (removePresence(prevOrgId, userId, socket.id)) {
            ioInstance.to(`org:${prevOrgId}`).emit('chat:presence', { userId, online: false });
          }
        }
        socket.data.tenant = resolved.tenant;
        const nextOrgId = resolved.tenant.organizationId;
        socket.join(`org:${nextOrgId}`);
        socket.join(`org:${nextOrgId}:user:${userId}`);
        if (addPresence(nextOrgId, userId, socket.id)) {
          ioInstance.to(`org:${nextOrgId}`).emit('chat:presence', { userId, online: true });
        }
        if (typeof callback === 'function') callback({ ok: true, organizationId: targetOrgId });
      } catch (err) {
        if (typeof callback === 'function') callback({ ok: false, error: err.message });
      }
    });

    socket.on('task:join', async (payload, callback) => {
      try {
        const taskId = typeof payload === 'string' ? payload : payload?.taskId;
        const activeTenant = socket.data.tenant;
        if (!activeTenant?.organizationId || !taskId) {
          if (typeof callback === 'function') callback({ ok: false, error: 'Missing tenant or taskId' });
          return;
        }

        const allowed = await withTenantTransaction(activeTenant.organizationId, async (transaction) => {
          const task = await Task.findOne({
            where: { id: taskId, organization_id: activeTenant.organizationId },
            transaction,
          });
          if (!task) return false;
          if (canEmployeeViewTask(task, activeTenant)) return true;
          return hasTaskCollaborationAccess(
            activeTenant.organizationId,
            task.id,
            activeTenant.employeeId,
            transaction
          );
        });

        if (!allowed) {
          if (typeof callback === 'function') callback({ ok: false, error: 'Task access denied' });
          return;
        }

        const room = `org:${activeTenant.organizationId}:task:${taskId}`;
        socket.join(room);
        if (typeof callback === 'function') callback({ ok: true, room });
      } catch (err) {
        if (typeof callback === 'function') callback({ ok: false, error: err.message });
      }
    });

    socket.on('task:leave', (payload) => {
      const taskId = typeof payload === 'string' ? payload : payload?.taskId;
      const orgId = socket.data.tenant?.organizationId;
      if (orgId && taskId) {
        socket.leave(`org:${orgId}:task:${taskId}`);
      }
    });

    socket.on('chat:typing', (payload) => {
      const activeTenant = socket.data.tenant;
      if (!activeTenant?.organizationId || !activeTenant?.employeeId) return;
      const typingPayload = {
        senderEmployeeId: activeTenant.employeeId,
        senderUserId: userId,
        channelType: payload?.channelType || 'organization',
        recipientEmployeeId: payload?.recipientEmployeeId || null,
        departmentId: payload?.departmentId || null,
        isTyping: Boolean(payload?.isTyping),
      };
      if (typingPayload.channelType === 'direct' && payload?.recipientUserId) {
        ioInstance
          .to(`org:${activeTenant.organizationId}:user:${payload.recipientUserId}`)
          .emit('chat:typing', typingPayload);
      } else {
        socket.to(`org:${activeTenant.organizationId}`).emit('chat:typing', typingPayload);
      }
    });

    socket.on('disconnect', (reason) => {
      const activeOrgId = socket.data.tenant?.organizationId;
      if (activeOrgId && removePresence(activeOrgId, userId, socket.id)) {
        ioInstance.to(`org:${activeOrgId}`).emit('chat:presence', { userId, online: false });
      }
      logger.debug({ socketId: socket.id, reason }, 'Socket client disconnected');
    });
  });

  return ioInstance;
}

export function getSocketServer() {
  return ioInstance;
}
