import { creditRenewalLogsSecretKey } from "../../common/config.js";

export function validateCreditRenewalLogRequest(req, res, next) {
    const secretKey = req.headers['x-secret-key'];

    if (!secretKey) {
        return res.status(400).json({ success: false, message: 'Missing secret key' });
    }

    if (secretKey !== creditRenewalLogsSecretKey) {
        return res.status(403).json({ success: false, message: 'Invalid secret key' });
    }

    next();
}
