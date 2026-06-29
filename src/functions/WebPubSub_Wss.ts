import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { AzureKeyCredential } from "@azure/core-auth";
import { WebPubSubServiceClient } from "@azure/web-pubsub";

const DEFAULT_HUB_NAME = process.env.WEB_PUBSUB_HUB_NAME ?? "exceptionhandler";
const WEB_PUBSUB_CONNECTION_STRING = process.env.WEB_PUBSUB_CONNECTION_STRING ?? "";
const WEB_PUBSUB_ENDPOINT = process.env.WEB_PUBSUB_ENDPOINT ?? "";
const WEB_PUBSUB_ACCESS_KEY = process.env.WEB_PUBSUB_ACCESS_KEY ?? "";

let webPubSubClient: WebPubSubServiceClient | undefined;

export async function WebPubSub_Wss(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
    if (request.method !== "GET") {
        return {
            status: 405,
            jsonBody: { message: "Only GET requests are supported." },
        };
    }

    const userId = request.query.get("userId")?.trim();

    if (!userId) {
        return {
            status: 400,
            jsonBody: { message: "Missing required query parameter: userId." },
        };
    }

    const userGroup = buildUserGroupName(userId);
    const client = getWebPubSubClient();

    context.log(`Generating signed WSS URL for user "${userId}" and group "${userGroup}".`);

    const tokenResponse = await client.getClientAccessToken({
        userId,
        groups: [userGroup],
    });

    return {
        status: 200,
        jsonBody: {
            userId,
            userGroup,
            hubName: DEFAULT_HUB_NAME,
            wssUrl: tokenResponse.url,
        },
    };
}

app.http("WebPubSub_Wss", {
    methods: ["GET"],
    authLevel: "anonymous",
    handler: WebPubSub_Wss,
});

function buildUserGroupName(userId: string): string {
    const safeUserId = userId.trim().replace(/[^a-zA-Z0-9_\-:.]/g, "_");

    return `user-${safeUserId}`;
}

function getWebPubSubClient(): WebPubSubServiceClient {
    if (WEB_PUBSUB_CONNECTION_STRING) {
        if (!webPubSubClient) {
            webPubSubClient = new WebPubSubServiceClient(WEB_PUBSUB_CONNECTION_STRING, DEFAULT_HUB_NAME);
        }

        return webPubSubClient;
    }

    if (WEB_PUBSUB_ENDPOINT && WEB_PUBSUB_ACCESS_KEY) {
        if (!webPubSubClient) {
            webPubSubClient = new WebPubSubServiceClient(
                WEB_PUBSUB_ENDPOINT,
                new AzureKeyCredential(WEB_PUBSUB_ACCESS_KEY),
                DEFAULT_HUB_NAME
            );
        }

        return webPubSubClient;
    }

    throw new Error(
        "Web PubSub is not configured. Set WEB_PUBSUB_CONNECTION_STRING or the pair WEB_PUBSUB_ENDPOINT and WEB_PUBSUB_ACCESS_KEY."
    );
}