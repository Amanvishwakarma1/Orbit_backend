import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveOrganization } from '../../middleware/resolveOrganization.js';
import { validate } from '../../middleware/validate.js';
import * as messagesController from './messages.controller.js';
import {
  initiateAttachmentSchema,
  listMessagesSchema,
  markReadSchema,
  messageIdParamsSchema,
  sendMessageSchema,
  translateMessageSchema,
} from './messages.validation.js';

const router = Router();

router.use(authenticate, resolveOrganization);

router.get('/conversations', messagesController.listConversations);
router.get('/', validate(listMessagesSchema), messagesController.listMessages);
router.post('/', validate(sendMessageSchema), messagesController.sendMessage);
router.post('/translate', validate(translateMessageSchema), messagesController.translateMessage);
router.post('/read', validate(markReadSchema), messagesController.markRead);
router.post(
  '/attachments/initiate-upload',
  validate(initiateAttachmentSchema),
  messagesController.initiateAttachmentUpload
);
router.get(
  '/:messageId/attachment/download',
  validate(messageIdParamsSchema),
  messagesController.getAttachmentDownloadUrl
);
router.delete(
  '/:messageId',
  validate(messageIdParamsSchema),
  messagesController.deleteMessage
);

export default router;
