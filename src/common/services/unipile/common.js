import { PROVIDERS } from "../../../constants/unipile.js";
import { Operations } from "../../../secure-query-gateway/enum/acl-common.enum.js";

const wrapper = async () => {
    const unipile = await import("unipile-node-sdk");
    return unipile;
};

const token = process.env.UNIPILE_ACCESS_TOKEN;
const url = process.env.UNIPILE_DSN;

class UnipileConnector {
    client;
    
    constructor() {
        this.client = null;
    }

    async connect() {
        this.client = await wrapper().then(({ UnipileClient }) => {
            return new UnipileClient(url, token);
        });
    }

    async getClient() {
        await this.connect();
        return this.client;
    }

    async connectWithHostedAuth({ provider, userId, workspaceId, linkedInEmail, type = 'create', accountId }) {
        await this.connect();
        const providerList = Object.values(PROVIDERS);
        if (!providerList.includes(provider)) {
            throw new Error("Invalid provider");
        }
        const providers = provider === "all" ? ["*"] : [provider.toUpperCase()];
        const api_url = url;        
        const notifyAccountUrl = `${process.env.BACKEND_URL}/api/multichannel/linkedinAccountConnectionWebhook`;
        const expiresOn = new Date(Date.now() + 5 * 60000).toISOString();

        return await this.client?.account?.createHostedAuthLink({
            type, // create or reconnect
            providers,
            name: `${userId} ${workspaceId} ${linkedInEmail}`,
            api_url,
            expiresOn,
            success_redirect_url: `${process.env.FRONTEND_URL}/linkedinAuth-success-callkback`,
            failure_redirect_url: `${process.env.FRONTEND_URL}/linkedinAuth-failure-callkback`,
            notify_url: notifyAccountUrl,
            ...(type !== Operations.CREATE ? { reconnect_account: accountId } : {})
        });
    }

    async getAccountById(accountId) {
        await this.connect();
        return await this.client.account.getOne(accountId);
    }

    async removeAccount(accountId) {
        try {
            await this.connect();

            const data = await this.client.account.delete(accountId);

            return {
                success: true,
                message: "Account removed successfully",
                data,
            };
        } catch (error) {
            console.error("🚀 ~ UnipileConnector ~ removeAccount ~ error:", error);
            if (error?.body?.status === 404) {
                return {
                    success: false,
                    status: 404,
                    message: "Account not found. It may have already been deleted.",
                };
            }
            // Handle generic errors
            return {
                success: false,
                status: error?.body?.status || 500,
                message: error?.body?.detail || "Something went wrong while removing account",
            };
        }
    }

}

export default UnipileConnector;
