import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { AzureKeyCredential } from "@azure/core-auth";
import { WebPubSubServiceClient } from "@azure/web-pubsub";

type Severity = "WARNING" | "CRITICAL";

interface ErrorPayload {
    userId: string;
    serviceName: string;
    message: string;
    severity: Severity;
}

interface NotificationPayload {
    displayAction: "POPUP";
    message: string;
}

const DEFAULT_HUB_NAME = process.env.WEB_PUBSUB_HUB_NAME ?? "exceptionhandler";
const WEB_PUBSUB_CONNECTION_STRING = process.env.WEB_PUBSUB_CONNECTION_STRING ?? "";
const WEB_PUBSUB_ENDPOINT = process.env.WEB_PUBSUB_ENDPOINT ?? "";
const WEB_PUBSUB_ACCESS_KEY = process.env.WEB_PUBSUB_ACCESS_KEY ?? "";
const WEB_PUBSUB_TIMEOUT_MS = readTimeoutMs(process.env.WEB_PUBSUB_TIMEOUT_MS, 5000);
const CRITICAL_FALLBACK_MESSAGE = "The system encountered an unexpected issue. Our technical team has been notified!";

let webPubSubClient: WebPubSubServiceClient | undefined;

export async function Error_Handler(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
    context.log(`Central Exception Handler invoked for request url "${request.url}"`);

    if (request.method !== "POST") {
        return {
            status: 405,
            jsonBody: { message: "Only POST requests are supported." },
        };
    }

    const parsedPayload = await readErrorPayload(request);

    if (!parsedPayload) {
        return {
            status: 400,
            jsonBody: { message: "Invalid error payload. Expected { userId, serviceName, message, severity }." },
        };
    }

    if (!isValidSeverity(parsedPayload.severity)) {
        return {
            status: 400,
            jsonBody: { message: "Invalid severity. Expected 'WARNING' or 'CRITICAL'." },
        };
    }

    const userGroup = buildUserGroupName(parsedPayload.userId);

    try {
        switch (parsedPayload.severity) {
            case "WARNING": {
                // Warning branch: transform the raw service error into a user-friendly popup and notify only the affected user.
                const notification: NotificationPayload = {
                    displayAction: "POPUP",
                    message: createUserFriendlyMessage(parsedPayload),
                };

                await publishToUserGroup(userGroup, notification, context);

                return {
                    status: 200,
                    jsonBody: {
                        message: "Warning notification delivered successfully.",
                        userGroup,
                    },
                };
            }

            case "CRITICAL": {
                // Critical branch: raise the admin-alert placeholder and push a safe fallback message to the UI immediately.
                triggerUrgentAdminAlert(parsedPayload, context);

                const fallbackNotification: NotificationPayload = {
                    displayAction: "POPUP",
                    message: CRITICAL_FALLBACK_MESSAGE,
                };

                await publishToUserGroup(userGroup, fallbackNotification, context);

                return {
                    status: 500,
                    jsonBody: {
                        message: "Critical notification delivered and the request has been marked as failed.",
                        userGroup,
                    },
                };
            }
        }
    } catch (error) {
        context.error("Central Exception Handler failed while publishing to Azure Web PubSub.", error);

        return {
            status: 500,
            jsonBody: {
                message: "Central Exception Handler failed to publish the notification.",
            },
        };
    }
}

app.http("Error_Handler", {
    methods: ["POST"],
    authLevel: "anonymous",
    handler: Error_Handler,
});

async function readErrorPayload(request: HttpRequest): Promise<ErrorPayload | undefined> {
    try {
        const body = await request.json();

        if (!body || typeof body !== "object") {
            return undefined;
        }

        const candidate = body as Partial<ErrorPayload>;

        if (
            typeof candidate.userId !== "string" ||
            typeof candidate.serviceName !== "string" ||
            typeof candidate.message !== "string" ||
            typeof candidate.severity !== "string"
        ) {
            return undefined;
        }

        return {
            userId: candidate.userId.trim(),
            serviceName: candidate.serviceName.trim(),
            message: candidate.message.trim(),
            severity: candidate.severity as Severity,
        };
    } catch {
        return undefined;
    }
}

function isValidSeverity(value: string): value is Severity {
    return value === "WARNING" || value === "CRITICAL";
}

function buildUserGroupName(userId: string): string {
    const safeUserId = userId.trim().replace(/[^a-zA-Z0-9_\-:.]/g, "_");

    return `user-${safeUserId}`;
}

function createUserFriendlyMessage(payload: ErrorPayload): string {
    const cleanedMessage = sanitizeErrorMessage(payload.message);

    if (!cleanedMessage) {
        return `${payload.serviceName} could not complete the requested operation.`;
    }

    return cleanedMessage;
}

function sanitizeErrorMessage(message: string): string {
    return message
        .replace(/\r?\n+/g, " ")
        .replace(/\s+/g, " ")
        .replace(/\b(stack trace|trace|at\s+.+)$/i, "")
        .replace(/^(error|exception|failed|failure)[:\-]\s*/i, "")
        .trim();
}

function triggerUrgentAdminAlert(payload: ErrorPayload, context: InvocationContext): void {
    // TODO: Integrate an urgent admin alert channel here, such as Telegram webhook or SMTP email.
    context.warn(
        `Critical exception received for service "${payload.serviceName}" and user "${payload.userId}". Admin alert integration is pending.`
    );
}

async function publishToUserGroup(
    userGroup: string,
    payload: NotificationPayload,
    context: InvocationContext
): Promise<void> {
    const client = getWebPubSubClient();

    context.log(`Publishing Web PubSub message to group "${userGroup}".`);

    await withTimeout(
        client.group(userGroup).sendToAll(payload),
        WEB_PUBSUB_TIMEOUT_MS,
        `Web PubSub publish to group "${userGroup}"`
    );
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

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number, label: string): Promise<T> {
    let timeoutHandle: NodeJS.Timeout | undefined;

    const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
            reject(new Error(`${label} timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
    });

    try {
        return await Promise.race([operation, timeoutPromise]);
    } finally {
        if (timeoutHandle) {
            clearTimeout(timeoutHandle);
        }
    }
}

function readTimeoutMs(rawValue: string | undefined, fallbackValue: number): number {
    if (!rawValue) {
        return fallbackValue;
    }

    const parsed = Number(rawValue);

    if (!Number.isFinite(parsed) || parsed <= 0) {
        return fallbackValue;
    }

    return parsed;
}
