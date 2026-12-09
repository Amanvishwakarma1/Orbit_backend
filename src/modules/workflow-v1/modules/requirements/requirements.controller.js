import { sendSuccess } from '../../utils/apiResponse.js';
import * as requirementsService from './requirements.service.js';

function getMeta(req) {
  return { ip: req.ip, userAgent: req.get('user-agent') || null };
}

export async function listRequirements(req, res) {
  const result = await requirementsService.listRequirements(req.tenant, {
    ...req.validated.query,
    ...(req.params.taskId ? { taskId: req.params.taskId } : {}),
  });
  return sendSuccess(res, { data: result.items, meta: result.meta });
}

export async function getRequirement(req, res) {
  const data = await requirementsService.getRequirementDetails(
    req.tenant,
    req.validated.params.requirementId
  );
  return sendSuccess(res, { data });
}

export async function createRequirement(req, res) {
  const data = await requirementsService.createRequirement(
    req.tenant,
    req.auth,
    req.params.taskId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { statusCode: 201, message: 'Requirement raised', data });
}

export async function respondRequirement(req, res) {
  const data = await requirementsService.respondToRequirement(
    req.tenant,
    req.auth,
    req.validated.params.requirementId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Requirement updated', data });
}

export async function fulfilRequirement(req, res) {
  const data = await requirementsService.fulfilRequirement(
    req.tenant,
    req.auth,
    req.validated.params.requirementId,
    req.body?.message,
    getMeta(req),
    req.body?.mentionEmployeeIds || []
  );
  return sendSuccess(res, { message: 'Requirement fulfilled', data });
}

export async function cancelRequirement(req, res) {
  const data = await requirementsService.cancelRequirement(
    req.tenant,
    req.auth,
    req.validated.params.requirementId,
    req.body?.reason,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Requirement cancelled', data });
}

export async function initiateAttachmentUpload(req, res) {
  const data = await requirementsService.initiateAttachmentUpload(
    req.tenant,
    req.validated.params.requirementId,
    req.body
  );
  return sendSuccess(res, { message: 'Upload URL generated', data });
}

export async function confirmAttachmentUpload(req, res) {
  const data = await requirementsService.confirmAttachmentUpload(
    req.tenant,
    req.auth,
    req.validated.params.requirementId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { statusCode: 201, message: 'Attachment verified and stored', data });
}

export async function downloadAttachment(req, res) {
  const data = await requirementsService.getAttachmentDownloadUrl(
    req.tenant,
    req.validated.params.requirementId,
    req.validated.params.attachmentId
  );
  return sendSuccess(res, { data });
}

export async function markRequirementsSeen(req, res) {
  const taskId = req.body?.taskId || req.params?.taskId;
  const data = await requirementsService.markTaskRequirementsSeen(req.tenant, taskId);
  return sendSuccess(res, { message: 'Requirements marked seen', data });
}
