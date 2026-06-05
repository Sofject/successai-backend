import { creditRenewalLogsSecretKey } from "../../common/config.js";


export function validateCreditRenewalLogRequest(req, res, next) {
    const secretKey = req.headers['x-secret-key'];

    if (!secretKey) {
        return res.status(400).json({ success: false, message: 'Missing secret key' });
    }

    if (secretKey !== creditRenewalLogsSecretKey) {
        return res.status(403).json({ success: false, message: 'Invalid secret key' });
    }

    const {
        dateFrom, monthFrom, yearFrom,
        dateTo, monthTo, yearTo
    } = req.query;

    // If any part of FROM date is provided, all must be provided
    if ((dateFrom || monthFrom || yearFrom) && !(dateFrom && monthFrom && yearFrom)) {
        return res.status(400).json({ success: false, message: 'Incomplete dateFrom, monthFrom, yearFrom' });
    }

    // If any part of TO date is provided, all must be provided
    if ((dateTo || monthTo || yearTo) && !(dateTo && monthTo && yearTo)) {
        return res.status(400).json({ success: false, message: 'Incomplete dateTo, monthTo, yearTo' });
    }

    next();
}
