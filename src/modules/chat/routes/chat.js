const express = require('express');
const router = express.Router();
const multer = require('multer');
const chatController = require('../controllers/chatController');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 } // 50 MB file limit
});

router.get('/employees', chatController.getEmployees);
router.get('/conversations', chatController.getConversations);
router.post('/direct', chatController.getOrCreateDirectChat);
router.get('/messages/:chatId', chatController.getMessages);
router.post('/upload', upload.single('file'), chatController.uploadAttachment);
router.post('/messages/:id/delete', chatController.deleteMessage);
router.put('/messages/:id', chatController.editMessage);
router.post('/messages/:chatId/read', chatController.markChatAsRead);
router.post('/mark-read', chatController.markChatAsRead);
router.post('/pin', chatController.togglePinChat);
router.post('/archive', chatController.toggleArchiveChat);

module.exports = router;
