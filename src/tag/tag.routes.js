import express from 'express';
import auth from '../common/middleware/auth.middleware.js';
import * as tagController from './tag.controller.js';
const router = express.Router();

router.post('/create', auth, tagController.createTag);
router.get('/all-tags', auth, tagController.getAllTags);
router.get('/tags/:id', tagController.getTagById);

export default router;