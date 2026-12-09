import { sendSuccess } from '../../utils/apiResponse.js';
import * as messagesService from './messages.service.js';
import { translateMessageText } from './translation.service.js';

export async function listConversations(req, res) {
  const data = await messagesService.listConversations(req.tenant);
  return sendSuccess(res, { data });
}

export async function listMessages(req, res) {
  const result = await messagesService.listMessages(req.tenant, req.validated.query);
  return sendSuccess(res, { data: result.items, meta: result.meta });
}

export async function sendMessage(req, res) {
  const data = await messagesService.sendMessage(req.tenant, req.auth, req.validated.body);
  return sendSuccess(res, { statusCode: 201, message: 'Message sent', data });
}

export async function markRead(req, res) {
  const data = await messagesService.markChannelRead(req.tenant, req.validated.body);
  return sendSuccess(res, { message: 'Marked as read', data });
}

export async function deleteMessage(req, res) {
  const scope = req.validated.query?.scope || req.validated.body?.scope || 'everyone';
  const data = await messagesService.deleteMessage(
    req.tenant,
    req.auth,
    req.validated.params.messageId,
    scope
  );
  return sendSuccess(res, {
    message: scope === 'me' ? 'Message removed from your view' : 'Message deleted for everyone',
    data,
  });
}

export async function initiateAttachmentUpload(req, res) {
  const data = await messagesService.initiateAttachmentUpload(req.tenant, req.validated.body);
  return sendSuccess(res, { data });
}

export async function getAttachmentDownloadUrl(req, res) {
  const data = await messagesService.getAttachmentDownloadUrl(
    req.tenant,
    req.validated.params.messageId
  );
  return sendSuccess(res, { data });
}

export async function translateMessage(req, res) {
  const data = await translateMessageText(req.validated.body);
  return sendSuccess(res, { data });
}
