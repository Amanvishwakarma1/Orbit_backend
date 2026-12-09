import { sendSuccess } from '../../utils/apiResponse.js';
import * as tasksService from './tasks.service.js';

function getMeta(req) {
  return { ip: req.ip, userAgent: req.get('user-agent') || null };
}

export async function listTasks(req, res) {
  const result = await tasksService.listTasks(req.tenant, req.validated.query);
  return sendSuccess(res, { data: result.items, meta: result.meta });
}

export async function getTask(req, res) {
  const data = await tasksService.getTaskDetails(req.tenant, req.validated.params.taskId);
  return sendSuccess(res, { data });
}

export async function createTask(req, res) {
  const data = await tasksService.createTask(req.tenant, req.auth, req.body, getMeta(req));
  return sendSuccess(res, { statusCode: 201, message: 'Task created', data });
}

export async function updateTask(req, res) {
  const data = await tasksService.updateTask(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Task updated', data });
}

export async function assignTask(req, res) {
  const data = await tasksService.assignTask(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Task assignment updated', data });
}

export const createLifecycleHandler = (action, message) => async (req, res) => {
  const data = await tasksService.transitionTaskLifecycle(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    action,
    req.body || {},
    getMeta(req)
  );
  return sendSuccess(res, { message, data });
};

export async function deleteTask(req, res) {
  const data = await tasksService.softDeleteTask(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Task deleted', data });
}
