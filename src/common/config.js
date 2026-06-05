const hubspot = {
    redirect_uri: process.env.HUBSPOT_REDIRECT_URL,
    client_id: process.env.HUBSPOT_CLIENT_ID,
    client_secret: process.env.HUBSPOT_CLIENT_SECRET,
    api_key: process.env.HUBSPOT_API_KEY,
    app_id: process.env.HUBSPOT_APP_ID,
};

export default hubspot;
export const s3ImageURL = `https://${process.env.AWS_BUCKET_NAME}.s3.${process.env.AWS_REGION}.amazonaws.com/`;
export const creditRenewalLogsSecretKey = process.env.CREDIT_RENEWAL_LOGS_SECRET_KEY;
export const emailEngineWebhookSecretKey = process.env.EENGINE_SECRET;
