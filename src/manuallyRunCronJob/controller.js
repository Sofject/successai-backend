import { RunManullayCronJob } from './service.js';

export async function runManullayCronJob (req, res) {
    try {
        const {partnerEmail} = req.query;

        const result = await RunManullayCronJob(partnerEmail);

        res.json({
            success: true,
            message: "cron job executed successfully",
            ...result
        });

    } catch (err) {
        let statusCode = 500;

        if (err.name === 'ValidationError' || err.name === 'CastError') {
            statusCode = 400;
        } else if (err.code === 11000) {
            statusCode = 409;
        }

        console.error('Error in RunManullayCronJob:', err);
        res.status(statusCode).json({
            success: false,
            message: err.message,
            error: err.stack
        });
    }
}