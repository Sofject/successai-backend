import IntegrationApiKey from "../../integration/models/integration-api-key.model.js";
export default async function authenticateConnectorButton(req, res, next) {
    let apiKey = req.headers['api_key'];

    try {
        const validKey = await IntegrationApiKey.findOne({ apiKey: apiKey });
        if (!validKey) {
            return res.status(403).json({ error: 'ERR_AUTH_FAILED' });
        }
        next();
    } catch (err) {
        console.error('Database error:', err);
        res.status(500).json({ error: 'Internal server error' });
    }
}