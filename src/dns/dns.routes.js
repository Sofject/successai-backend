import express from 'express';
import * as dnsController from './dns.controller.js';
import auth from '../common/middleware/auth.middleware.js';

const router = express.Router();

router.post('/vitals', [auth], dnsController.vitals);
router.get('/workspace-domains', [auth], dnsController.getWorkspaceDomains);
router.post('/apply-errors', [auth], dnsController.applyDnsErrors);
router.post('/check_domain_dns', [auth], dnsController.checkDns);
router.post('/check_domain_ssl', [auth], dnsController.checkSSL);
router.get('/ssl_approval', dnsController.checkSSLApproval);
router.get('/check-domain', dnsController.checkDomainValidation);


export default router;
