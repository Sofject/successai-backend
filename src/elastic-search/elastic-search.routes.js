import express from 'express';
import auth from '../common/middleware/auth.middleware.js';
import * as elasticSearchController from './elastic-search.controller.js'
const router = express.Router();

router.get('/leads-by-linkedin-url', auth, elasticSearchController.getLeadsByLinkedinUrl);
router.get('/leads-by-email', auth, elasticSearchController.getLeadsByEmails);
router.post('/leads-by-pattern', auth, elasticSearchController.getLeadsByPatterns); // for gassed email
router.get('/leads-by-domain', auth, elasticSearchController.getLeadsByPatternsWithDomain); 

export default router;