import { sendSuccess } from '../../utils/apiResponse.js';
import * as filesService from './files.service.js';

function getMeta(req) {
  return { ip: req.ip, userAgent: req.get('user-agent') || null };
}

export async function listTaskFiles(req, res) {
  const result = await filesService.listTaskFiles(
    req.tenant,
    req.validated.params.taskId,
    req.validated.query
  );
  return sendSuccess(res, { data: result.items, meta: result.meta });
}

export async function initiateUpload(req, res) {
  const data = await filesService.initiateTaskFileUpload(
    req.tenant,
    req.validated.params.taskId,
    req.body
  );
  return sendSuccess(res, { message: 'Presigned upload URL generated', data });
}

export async function confirmUpload(req, res) {
  const data = await filesService.confirmTaskFileUpload(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, {
    statusCode: 201,
    message: data.queuedForMalwareScan
      ? 'File version stored and queued for security scanning'
      : 'File version verified and stored',
    data,
  });
}

export async function listFileVersions(req, res) {
  const data = await filesService.listFileVersions(
    req.tenant,
    req.validated.params.taskId,
    req.validated.params.fileId
  );
  return sendSuccess(res, { data });
}

export async function designateReference(req, res) {
  const data = await filesService.designateReferenceVersion(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.validated.params.fileId,
    req.body.versionId,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Reference file version designated', data });
}

export async function downloadVersion(req, res) {
  const data = await filesService.getVersionDownloadUrl(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.validated.params.fileId,
    req.validated.params.versionId,
    getMeta(req)
  );
  return sendSuccess(res, { data });
}

export async function listOrganizationFiles(req, res) {
  const data = await filesService.listOrganizationFiles(req.tenant, req.validated.query);
  return sendSuccess(res, { data: data.items, meta: { total: data.totalCount } });
}
