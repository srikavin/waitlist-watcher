import {createHash} from "node:crypto";
import type {PushSubscription} from "web-push";
import {Delivery, failureLimit, Method, Notice, Result} from "../../common/notifications";
import {batchDiscordAdditions} from "./discord";

export type Destination = string | PushSubscription;
export type Settings = Partial<Record<Method, Destination>>;
export type Owner = {uid: string; prefix?: never} | {prefix: string; uid?: never};
export type Job = Owner & {
    method: Method;
    fingerprint: string;
    events: Notice[];
};

export const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const isBulk = (event: Notice) => event.type === "course_added" || event.type === "section_added";

export function jobId(job: Job) {
    return digest([job.uid, job.prefix, job.method, job.fingerprint, job.events.map(e => e.id)]);
}

export function groupEvents(method: Method, events: Notice[]): Notice[][] {
    const live: Notice[][] = events.filter(e => !isBulk(e)).map(e => [e]);
    const additions = events.filter(isBulk);
    const bulk = method === "discord" ? batchDiscordAdditions(additions) : additions.map(e => [e]);
    return live.concat(bulk);
}

export type Health = {fingerprint: string; failures: number; disabled: boolean};

export function isDisabled(health: Health | undefined, job: Job) {
    return health?.fingerprint === job.fingerprint && health.disabled && job.events[0].type !== "test_notification";
}

export function advanceHealth(previous: Health | undefined, job: Job, success: boolean): Health {
    const fresh = {fingerprint: job.fingerprint, failures: 0, disabled: false};
    const current = previous?.fingerprint === job.fingerprint ? previous : fresh;
    if (isDisabled(current, job)) return current;
    if (success) return fresh;
    if (job.events[0].type === "test_notification") return current;
    const failures = current.failures + 1;
    return {fingerprint: job.fingerprint, failures, disabled: failures >= failureLimit};
}

function classify(method: Method, result: Result) {
    if ("error" in result) {
        if (result.error === "internal") return "internal";
        return result.error === "blocked" ? "failed" : "retry";
    }
    const {status} = result;
    if (status >= 200 && status < 300) return "accepted";
    if (method === "web_push" && [401, 403, 413].includes(status)) return "internal";
    if (status === 408 || status === 429 || status >= 500) return "retry";
    return "failed";
}

export function deliveryState(method: Method, result: Result, attempt: number): Delivery["state"] {
    const outcome = classify(method, result);
    if (outcome !== "retry") return outcome;
    const limit = method === "discord" ? 3 : 2;
    return attempt < limit ? "retry" : "failed";
}
