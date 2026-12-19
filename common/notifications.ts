import type {CourseEvent, TestNotificationEvent} from "./events";

export const notificationsUrl = "https://waitlist-watcher-notifications.firebaseio.com";
export const vapidPublicKey = "BIlQ6QPEDRN6KWNvsCz9V9td8vDqO_Q9ZoUX0dAzHAhGVWoAPjjuK9nliB-qpfcN-tcGff0Df536Y2kk9xdYarA";
export const attemptRetentionDays = 30;
export const failureLimit = 5;
export const systemPrefix = "system_";

export const discordWebhook = /^https:\/\/discord\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+\/?(?:\?[^\s#]*)?$/;
export const methods = ["discord", "web_push", "web_hook", "email"] as const;
export type Method = typeof methods[number];
export type Notice = CourseEvent | TestNotificationEvent;

export type InboxItem = {created: number} & (
    | {event: Notice; deliveries?: Partial<Record<Method, string>>}
    | {method: Method; disabled: boolean}
);

export type Result = {status: number} | {error: "timeout" | "network" | "blocked" | "internal"};

export type Attempt = Result & {started: number; duration: number};

export type Delivery = {
    state: "sending" | "retry" | "accepted" | "failed" | "internal" | "skipped";
    history?: Record<string, Attempt>;
};
