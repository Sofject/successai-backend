import express from 'express';
import * as toolsController from './tools.controller.js';

const router = express.Router();

router.get('/check_health', toolsController.checkHealth);
router.post('/cname_lookup', toolsController.cnameLookUP);
router.post('/spf_checker', toolsController.spfChecker);
router.post('/dmarc_checker', toolsController.dmarcChecker);
router.post('/ssl_checker', toolsController.sslChecker);
router.post('/dkim_checker', toolsController.dkimChecker);
router.post('/dkim_generator', toolsController.dkimGenerator);
router.post('/domain_blacklist_checker', toolsController.domainBlacklistChecker);
router.post('/email_verifier', toolsController.emailVerifier);
router.post('/generate-email', toolsController.generateEmail);
router.post('/generate-subject-line', toolsController.generateSubjectLine);
router.post('/analyze-subject-line', toolsController.analyzeSubjectLine);
router.post('/grammar-checker', toolsController.grammerChecker);
export default router;
