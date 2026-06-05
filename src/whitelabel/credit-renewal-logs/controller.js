import { getCreditRenewalLogs } from './service.js';

export async function getCreditRenewalLogsController (req, res) {
    try {
        const filters = req.query;

        const result = await getCreditRenewalLogs(filters);

        res.json({
            success: true,
            ...result
        });

    } catch (err) {
        let statusCode = 500;

        if (err.name === 'ValidationError' || err.name === 'CastError') {
            statusCode = 400;
        } else if (err.code === 11000) {
            statusCode = 409;
        }

        console.error('Error in getCreditRenewalLogsController:', err);
        res.status(statusCode).json({
            success: false,
            message: err.message,
            error: err.stack
        });
    }
}