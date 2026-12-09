import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveOrganization } from '../../middleware/resolveOrganization.js';
import { validate } from '../../middleware/validate.js';
import * as commentsController from './comments.controller.js';
import {
  commentIdParamsSchema,
  createTaskCommentSchema,
  listTaskActivitiesSchema,
  listTaskCommentsSchema,
  markCommentsSeenSchema,
  updateTaskCommentSchema,
} from './comments.validation.js';

export const taskCommentsRoutes = Router({ mergeParams: true });
taskCommentsRoutes.use(authenticate, resolveOrganization);

taskCommentsRoutes.get('/', validate(listTaskCommentsSchema), commentsController.listComments);
taskCommentsRoutes.post('/', validate(createTaskCommentSchema), commentsController.createComment);
taskCommentsRoutes.post('/mark-seen', validate(markCommentsSeenSchema), commentsController.markCommentsSeen);
taskCommentsRoutes.patch(
  '/:commentId',
  validate(updateTaskCommentSchema),
  commentsController.updateComment
);
taskCommentsRoutes.delete(
  '/:commentId',
  validate(commentIdParamsSchema),
  commentsController.deleteComment
);

export const taskActivitiesRoutes = Router({ mergeParams: true });
taskActivitiesRoutes.use(authenticate, resolveOrganization);
taskActivitiesRoutes.get('/', validate(listTaskActivitiesSchema), commentsController.listActivities);

export default taskCommentsRoutes;
