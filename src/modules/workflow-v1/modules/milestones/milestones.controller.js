import { sendSuccess } from '../../utils/apiResponse.js';
import * as milestonesService from './milestones.service.js';

function getMeta(req) {
  return { ip: req.ip, userAgent: req.get('user-agent') || null };
}

export async function listMilestones(req, res) {
  const data = await milestonesService.listMilestones(req.tenant, req.validated.params.taskId);
  return sendSuccess(res, { data });
}

export async function replaceMilestones(req, res) {
  const data = await milestonesService.replaceMilestones(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.body.milestones,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Milestones updated', data });
}

export async function createMilestone(req, res) {
  const data = await milestonesService.createMilestones(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { statusCode: 201, message: 'Milestone created', data });
}

export async function updateMilestone(req, res) {
  const data = await milestonesService.updateMilestone(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.validated.params.milestoneId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Milestone updated', data });
}

export async function completeMilestone(req, res) {
  const data = await milestonesService.completeMilestone(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.validated.params.milestoneId,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Milestone completed', data });
}

export async function reopenMilestone(req, res) {
  const data = await milestonesService.reopenMilestone(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.validated.params.milestoneId,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Milestone reopened', data });
}
