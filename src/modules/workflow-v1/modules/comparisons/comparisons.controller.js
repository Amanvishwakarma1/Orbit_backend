import { sendSuccess } from '../../utils/apiResponse.js';
import * as comparisonsService from './comparisons.service.js';

function getMeta(req) {
  return { ip: req.ip, userAgent: req.get('user-agent') || null };
}

export async function listTaskComparisons(req, res) {
  const result = await comparisonsService.listTaskComparisons(
    req.tenant,
    req.validated.params.taskId,
    req.validated.query
  );
  return sendSuccess(res, { data: result.items, meta: result.meta });
}

export async function getComparison(req, res) {
  const data = await comparisonsService.getComparisonDetails(
    req.tenant,
    req.validated.params.taskId,
    req.validated.params.comparisonId
  );
  return sendSuccess(res, { data });
}

export async function triggerComparison(req, res) {
  const data = await comparisonsService.triggerManualComparison(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { statusCode: 201, message: 'Comparison job queued', data });
}

export async function downloadArtifact(req, res) {
  const data = await comparisonsService.getComparisonArtifactDownloadUrl(
    req.tenant,
    req.validated.params.taskId,
    req.validated.params.comparisonId,
    req.validated.params.artifactId
  );
  return sendSuccess(res, { data });
}
