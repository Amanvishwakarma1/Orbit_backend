import { sendSuccess } from '../../utils/apiResponse.js';
import * as timeTrackingService from './timeTracking.service.js';

function getMeta(req) {
  return { ip: req.ip, userAgent: req.get('user-agent') || null };
}

export async function listTaskTimeOverview(req, res) {
  const data = await timeTrackingService.getTaskTimeTrackingOverview(
    req.tenant,
    req.validated.params.taskId,
    req.validated.query
  );
  return sendSuccess(res, {
    data: {
      entries: data.entries,
      waitingPeriods: data.waitingPeriods,
      summary: data.summary,
    },
    meta: data.meta,
  });
}

export async function startTimer(req, res) {
  const data = await timeTrackingService.startWorkTimer(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { statusCode: 201, message: 'Work timer started', data });
}

export async function stopTimer(req, res) {
  const data = await timeTrackingService.stopWorkTimer(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.validated.params.entryId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Work timer stopped', data });
}

export async function createManualEntry(req, res) {
  const data = await timeTrackingService.createManualTimeEntry(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { statusCode: 201, message: 'Manual time entry logged', data });
}

export async function correctEntry(req, res) {
  const data = await timeTrackingService.correctTimeEntry(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.validated.params.entryId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Time entry corrected and audited', data });
}

export async function listEntryAudits(req, res) {
  const data = await timeTrackingService.listTimeEntryAudits(
    req.tenant,
    req.validated.params.taskId,
    req.validated.params.entryId
  );
  return sendSuccess(res, { data });
}

export async function startWaitingPeriod(req, res) {
  const data = await timeTrackingService.startManualWaitingPeriod(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.body.reason,
    getMeta(req)
  );
  return sendSuccess(res, { statusCode: 201, message: 'Waiting period started', data });
}

export async function endWaitingPeriod(req, res) {
  const data = await timeTrackingService.endManualWaitingPeriod(
    req.tenant,
    req.auth,
    req.validated.params.taskId,
    req.validated.params.waitingId,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Waiting period ended', data });
}

export async function getMyActiveTimers(req, res) {
  const data = await timeTrackingService.getMyActiveTimers(req.tenant);
  return sendSuccess(res, { data });
}
