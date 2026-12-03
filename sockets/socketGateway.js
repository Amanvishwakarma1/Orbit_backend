const jwt = require('jsonwebtoken');

let ioInstance = null;
const onlineUsers = new Map();

function initSocketGateway(io) {
  ioInstance = io;

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    if (!token) return next();
    try {
      const secret = process.env.JWT_SECRET || 'orbit-dev-jwt-secret';
      const decoded = jwt.verify(token, secret);
      socket.userId = decoded.id;
      socket.userRole = decoded.role;
    } catch (_) {
      // Allow graceful connection for tracking portal / diagnostic observers
    }
    return next();
  });

  io.on('connection', (socket) => {
    const userId = socket.userId || socket.handshake.query?.userId;
    if (userId) {
      socket.join(`user_${userId}`);
      onlineUsers.set(String(userId), {
        socketId: socket.id,
        connectedAt: new Date().toISOString(),
      });
      io.emit('user:status', { userId, online: true });
    }

    socket.on('location:ping', (payload) => {
      if (payload && payload.userId) {
        io.emit('footprint:live', payload);
      }
    });

    socket.on('disconnect', () => {
      if (userId) {
        onlineUsers.delete(String(userId));
        io.emit('user:status', { userId, online: false });
      }
    });
  });
}

function getIo() {
  return ioInstance;
}

function emitLiveUpdate(event, payload) {
  if (ioInstance) {
    ioInstance.emit(event, payload);
  }
}

module.exports = {
  initSocketGateway,
  getIo,
  emitLiveUpdate,
  onlineUsers,
};
