import { sendSuccess } from '../../utils/apiResponse.js';
import * as analyticsService from './analytics.service.js';

export async function getManagerAnalytics(req, res) {
  const data = await analyticsService.getManagerAnalytics(req.tenant, req.validated.query);
  return sendSuccess(res, { data });
}

export async function getEmployeeProductivity(req, res) {
  const data = await analyticsService.getEmployeeProductivityAnalytics(
    req.tenant,
    req.validated.query
  );
  return sendSuccess(res, { data });
}

export async function listAuditLogs(req, res) {
  const result = await analyticsService.listOrganizationAuditLogs(
    req.tenant,
    req.validated.query
  );
  return sendSuccess(res, { data: result.items, meta: result.meta });
}
