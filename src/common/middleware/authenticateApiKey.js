import IntegrationApiKey from "../../integration/models/integration-api-key.model.js";

export default async function authenticateApiKey(req, res, next) {

    const apiKey = req.headers['x-api-key'];

    if (!apiKey) {
        return res.status(401).json({
            error: 'ERR_AUTH_FAILED',
            message: 'API key is required',
            hint: 'Please provide your API key in the request header',
            example: {
                header: 'x-api-key',
                value: 'YOUR_API_KEY'
            }
        });
    }

    try {
        const result = await IntegrationApiKey.aggregate([
            {
                $match: { apiKey: apiKey },
            },
            {
                $lookup: {
                    from: "work_space",
                    localField: "workspace",
                    foreignField: "_id",
                    as: "workspace",
                },
            },
            { $unwind: "$workspace" },
            {
                $lookup: {
                    from: "users",
                    localField: "workspace.createdBy",
                    foreignField: "_id",
                    as: "user",
                },
            },
            { $unwind: "$user" },
            {
                $project: {
                    _id: 0,
                    apiKey: "$apiKey",
                    workspace: "$workspace",
                    user: "$user",
                },
            },
        ]);

        if (!result.length) return res.status(401).json({ error: 'ERR_AUTH_FAILED' });

        const data = result[0];
        const user = data.user || {};

        const reqUser = {
            ...user,
            isPartner: user?.isPartner ?? false,
            partnerAccountId: user?.partnerAccountId ?? null,
            isWhiteLabelUser: !!(user?.isPartner || user?.partnerAccountId),
        };

        req.apiKey = data.apiKey;
        req.workspace = data.workspace;
        req.user = reqUser;
        next();
    } catch (err) {
        console.error('Database error:', err);
        res.status(500).json({ error: 'Internal server error' });
    }
}