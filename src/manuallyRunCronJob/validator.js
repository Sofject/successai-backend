import { creditRenewalLogsSecretKey } from "../common/config.js";


export function validateManuallyRunCronJobRequest(req, res, next) {
    const secretKey = req.headers['x-secret-key'];
    const email = req.query.partnerEmail;

    if (!secretKey) {
        return res.status(400).json({ success: false, message: 'Missing secret key' });
    }

    if (secretKey !== creditRenewalLogsSecretKey) {
        return res.status(403).json({ success: false, message: 'Invalid secret key' });
    }

    if (!email || email.trim() === '') {
        return res.status(400).json({ success: false, message: `Missing Partner's Email Address` });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailRegex.test(email)) {
        return res.status(400).json({ success: false, message: `Invalid Partner's Email Address` });
    }
    next();
}
