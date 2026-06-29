# AF_ExceptionHandler

Azure Functions app written in TypeScript for a central exception handling flow. The app receives error payloads from business functions, publishes user-facing notifications through Azure Web PubSub, and exposes helper endpoints for testing WebSocket clients.

## Overview

This project contains three HTTP-triggered functions:

- `POST /api/Error_Handler` - central exception handler that routes `WARNING` and `CRITICAL` payloads
- `GET /api/WebPubSub_Token` - returns a Web PubSub client token response for a user
- `GET /api/WebPubSub_Wss` - returns the signed WSS URL for a user to connect with a WebSocket tester

The exception handler publishes messages to a user group derived from the `userId` value in the request payload.

## Requirements

- Node.js 20 or later
- Azure Functions Core Tools v4
- Azure Storage emulator such as Azurite, or a real Azure Storage account
- An Azure Web PubSub resource

## Project Structure

- [src/index.ts](src/index.ts) - Functions host setup
- [src/functions/Error_Handler.ts](src/functions/Error_Handler.ts) - central exception handler
- [src/functions/WebPubSub_Token.ts](src/functions/WebPubSub_Token.ts) - token helper endpoint
- [src/functions/WebPubSub_Wss.ts](src/functions/WebPubSub_Wss.ts) - WSS helper endpoint

## Configuration

Local development uses [local.settings.json](local.settings.json).

Required values:

- `AzureWebJobsStorage`
- `FUNCTIONS_WORKER_RUNTIME=node`
- `WEB_PUBSUB_CONNECTION_STRING` or `WEB_PUBSUB_ENDPOINT` + `WEB_PUBSUB_ACCESS_KEY`
- `WEB_PUBSUB_HUB_NAME`
- `WEB_PUBSUB_TIMEOUT_MS`

If you use `UseDevelopmentStorage=true`, start Azurite before running the host.

## Install

```bash
npm install
```

## Build

```bash
npm run build
```

## Run Locally

```bash
npm start
```

The Functions host will expose the endpoints under `http://localhost:7071/api`.

## Test the Exception Handler

### WARNING payload

```json
{
  "userId": "user-123",
  "serviceName": "OrdersApi",
  "message": "Validation failed: invalid file format",
  "severity": "WARNING"
}
```

Expected result:

- HTTP `200`
- a popup message published to the user's Web PubSub group

### CRITICAL payload

```json
{
  "userId": "user-123",
  "serviceName": "OrdersApi",
  "message": "Database connection failed",
  "severity": "CRITICAL"
}
```

Expected result:

- HTTP `500`
- a fallback popup published to the user's Web PubSub group
- the admin alert placeholder logs a warning

## Test the WebSocket Flow

1. Call `GET /api/WebPubSub_Wss?userId=user-123`
2. Copy the returned `wssUrl`
3. Paste it into your WebSocket testing tool
4. Keep the connection open
5. Send a POST request to `Error_Handler` with the same `userId`

The WSS client must connect to the same hub and user group as the exception handler.

## Notes

- The generated user group name is based on the `userId` value.
- The Web PubSub helper endpoints are intended for testing and debugging.
- The project uses a timeout guard around Web PubSub publish calls to avoid hanging indefinitely.
