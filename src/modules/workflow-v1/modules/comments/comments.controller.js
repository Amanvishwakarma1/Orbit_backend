import { sendSuccess } from '../../utils/apiResponse.js';
import * as commentsService from './comments.service.js';

function getMeta(req) {
  return { ip: req.ip, userAgent: req.get('user-agent') || null };
}

export async function listComments(req, res) {
  const result = await commentsService.listTaskComments(
    req.tenant,
    req.validated.params.taskId,
    req.validated.query
  );
  return sendSuccess(res, { data: result.items, meta: result.meta });
}

export async function markCommentsSeen(req, res) {
  const data = await commentsService.markTaskCommentsSeen(
    req.tenant,
    req.validated.params.taskId
  );
  return sendSuccess(res, { message: 'Comments marked as seen', data });
}

export async function createComment(req, res) {
  const data = await commentsService.createTaskComment(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { statusCode: 201, message: 'Comment posted', data });
}

export async function updateComment(req, res) {
  const data = await commentsService.updateTaskComment(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.validated.params.commentId,
    req.body.body,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Comment updated', data });
}

export async function deleteComment(req, res) {
  const scope = req.validated.query?.scope || req.validated.body?.scope || 'everyone';
  const data = await commentsService.deleteTaskComment(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.validated.params.commentId,
    getMeta(req),
    scope
  );
  return sendSuccess(res, {
    message: scope === 'me' ? 'Comment removed from your view' : 'Comment deleted for everyone',
    data,
  });
}

export async function listActivities(req, res) {
  const result = await commentsService.listTaskActivities(
    req.tenant,
    req.validated.params.taskId,
    req.validated.query
  );
  return sendSuccess(res, { data: result.items, meta: result.meta });
}
