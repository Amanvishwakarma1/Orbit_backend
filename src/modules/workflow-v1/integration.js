import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { env } from './config/env.js';
import { sequelize } from './config/database.js';
import * as models from './database/models/index.js';
import { correlationIdMiddleware } from './middleware/correlationId.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createRateLimiter } from './middleware/rateLimiter.js';
import { syncHydroEmployeesToWorkflow } from './modules/auth/hydroSso.service.js';
import { createApiRouter } from './routes.js';
import { getSocketServer, initializeSocketServer } from './sockets/index.js';
import { readLocalFile, writeLocalFile } from './utils/localStorage.js';

const LOCAL_MIME_BY_EXT = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.py': 'text/plain; charset=utf-8',
  '.sql': 'text/plain; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

let readyPromise = null;
let cachedMiddleware = null;

export async function ensureWorkflowReady() {
  if (!readyPromise) {
    readyPromise = (async () => {
      await sequelize.authenticate();
      const entries = Object.values(models);
      await Promise.all(
        entries.map(async (m) => {
          if (m && m._isHydroModel && m._mongooseModel) {
            await m._mongooseModel.createCollection().catch(() => {});
            await m._mongooseModel.createIndexes().catch(() => {});
          }
        })
      );
      try {
        await syncHydroEmployeesToWorkflow();
      } catch (syncErr) {
        console.warn('[workflow-v1] Initial HRMS employee sync warning:', syncErr.message);
      }
      return true;
    })().catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

/**
 * Wraps Express 4 async route handlers & middleware recursively so rejected promises
 * forward to the workflow Express error handler cleanly without crashing the process.
 */
function wrapRouterAsync(router) {
  if (!router || !Array.isArray(router.stack)) return router;

  for (const layer of router.stack) {
    if (layer.route && Array.isArray(layer.route.stack)) {
      for (const routeLayer of layer.route.stack) {
        const fn = routeLayer.handle;
        if (typeof fn === 'function' && fn.length < 4 && !fn.__wfAsyncWrapped) {
          const wrapped = function wfAsyncHandler(req, res, next) {
            try {
              const out = fn.call(this, req, res, next);
              if (out && typeof out.then === 'function') {
                return out.catch(next);
              }
              return out;
            } catch (err) {
              return next(err);
            }
          };
          wrapped.__wfAsyncWrapped = true;
          routeLayer.handle = wrapped;
        }
      }
    } else if (layer.handle && Array.isArray(layer.handle.stack)) {
      wrapRouterAsync(layer.handle);
    } else if (typeof layer.handle === 'function' && layer.handle.length < 4 && !layer.handle.__wfAsyncWrapped) {
      const fn = layer.handle;
      const wrapped = function wfAsyncMiddleware(req, res, next) {
        try {
          const out = fn.call(this, req, res, next);
          if (out && typeof out.then === 'function') {
            return out.catch(next);
          }
          return out;
        } catch (err) {
          return next(err);
        }
      };
      wrapped.__wfAsyncWrapped = true;
      layer.handle = wrapped;
    }
  }
  return router;
}

export async function handleLocalStorageUpload(req, res, next) {
  try {
    await ensureWorkflowReady();
    const key = String(req.query.key || '');
    if (!key || !key.startsWith('orgs/')) {
      return res.status(400).json({ error: 'Invalid or missing storage key' });
    }
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
    await writeLocalFile(key, buf, { mimeType: req.headers['content-type'] });
    return res.status(200).json({ success: true });
  } catch (err) {
    return next(err);
  }
}

export async function handleLocalStorageDownload(req, res) {
  try {
    await ensureWorkflowReady();
    const key = String(req.query.key || '');
    if (!key || !key.startsWith('orgs/')) {
      return res.status(400).json({ error: 'Invalid or missing storage key' });
    }
    const buf = await readLocalFile(key);
    const filename = String(req.query.filename || path.basename(key) || 'download').replace(/"/g, '');
    const ext = path.extname(filename).toLowerCase();
    const mimeType = LOCAL_MIME_BY_EXT[ext] || 'application/octet-stream';
    const disposition = req.query.inline === '1' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', `${disposition}; filename="${filename}"`);
    return res.send(buf);
  } catch {
    return res.status(404).json({ error: 'File not found' });
  }
}

export function getWorkflowExpressMiddleware() {
  if (cachedMiddleware) return cachedMiddleware;

  const subApp = express.Router();
  subApp.use(correlationIdMiddleware);
  subApp.use(cookieParser(env.COOKIE_SECRET));

  subApp.use(async (_req, _res, next) => {
    try {
      await ensureWorkflowReady();
      return next();
    } catch (err) {
      return next(err);
    }
  });

  subApp.post('/internal/task-chat-event', (req, res) => {
    const provided = req.headers['x-internal-key'];
    const expected = process.env.INTERNAL_API_SECRET || env.HYDRO_JWT_SECRET;
    if (!provided || String(provided) !== String(expected)) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const { type, organizationId, taskId, commentId, taskFileId, versionId, employeeId, commentIds, fileVersionIds } =
      req.body || {};
    const io = getSocketServer();
    if (io && organizationId && taskId) {
      const room = `org:${organizationId}:task:${taskId}`;
      if (type === 'comment_created') {
        io.to(room).emit('comment:created', { id: commentId, taskId });
        io.to(room).emit('activity:created', { taskId });
      } else if (type === 'file_uploaded') {
        io.to(room).emit('file:version_uploaded', { taskId, taskFileId, version: { id: versionId } });
        io.to(room).emit('activity:created', { taskId });
      } else if (type === 'comment_deleted') {
        io.to(room).emit('comment:deleted', { id: commentId, taskId, scope: 'everyone' });
      } else if (type === 'comment_updated') {
        io.to(room).emit('comment:updated', { id: commentId, taskId });
      } else if (type === 'seen') {
        io.to(room).emit('comment:seen', {
          taskId,
          employeeId,
          commentIds: commentIds || [],
          fileVersionIds: fileVersionIds || [],
        });
      }
    }

    return res.json({ success: true });
  });

  subApp.use(createRateLimiter({ max: env.isTest ? 5000 : 2500 }));
  subApp.use(wrapRouterAsync(createApiRouter()));
  subApp.use(notFoundHandler);
  subApp.use(errorHandler);

  cachedMiddleware = subApp;
  return cachedMiddleware;
}

export function initWorkflowSockets(httpServer) {
  return initializeSocketServer(httpServer);
}

export { models as workflowModels };
