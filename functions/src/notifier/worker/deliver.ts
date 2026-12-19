import {randomUUID} from "node:crypto";
import {rtdb} from "../../common";
import {Delivery} from "../../common/notifications";
import {addAlert, day, notifications} from "../inbox";
import {advanceHealth, deliveryState, Destination, digest, Health, isDisabled, Job, jobId} from "./policy";
import {send} from "./send";

type JobRecord = Delivery & {lease?: string; started: number; finalized?: boolean};
type MethodState = Health & {
    pending?: Record<string, {created: number; disabled?: boolean}>;
};

async function destination(job: Job): Promise<Destination | undefined> {
    if (job.uid) {
        const value = (await rtdb.ref(`user_settings/${job.uid}/${job.method}`).get()).val();
        return value && digest(value) === job.fingerprint ? value : undefined;
    }
    const channels = (await rtdb.ref("discord_server_channels/" + job.prefix).get()).val() ?? {};
    return Object.values<string>(channels).find(url => digest(url) === job.fingerprint);
}

function healthPath(job: Job) {
    return `health/${job.uid}/${job.method}`;
}

async function attempt(job: Job, record: JobRecord): Promise<Delivery> {
    const [target, health] = await Promise.all([
        destination(job),
        job.uid ? notifications.ref(healthPath(job)).get() : undefined
    ]);
    if (!target || isDisabled(health?.val(), job)) return {state: "skipped"};

    const started = Date.now();
    const result = await send(job, target);
    const history = record.history ?? {};
    const number = Object.keys(history).length + 1;
    history["attempt" + number] = {...result, started, duration: Date.now() - started};
    return {history, state: deliveryState(job.method, result, number)};
}

async function recordOutcome(job: Job, id: string, delivery: Delivery) {
    if (!job.uid || (delivery.state !== "accepted" && delivery.state !== "failed")) return;
    if (!await destination(job)) return;

    const path = healthPath(job);
    const created = Date.now();
    const result = await notifications.ref(path).transaction((old: MethodState | null) => {
        if (old?.pending?.[id]) return old;
        const next = advanceHealth(old ?? undefined, job, delivery.state === "accepted");
        const wasDisabled = old?.fingerprint === job.fingerprint && old.disabled;
        const change = next.disabled === wasDisabled ? {created} : {created, disabled: next.disabled};
        return {...next, pending: {...old?.pending, [id]: change}};
    });
    const change = result.snapshot.child("pending/" + id).val();
    if (change.disabled !== undefined) {
        await addAlert(job.uid, id, {created: change.created, method: job.method, disabled: change.disabled});
    }
    return path + "/pending/" + id;
}

export async function deliver(job: Job): Promise<boolean> {
    const id = jobId(job);
    const key = (job.uid ?? "_shared") + "/" + id;
    const path = "attempts/" + key;
    const ref = notifications.ref(path);
    const started = Date.now();
    const lease = randomUUID();
    const claimed = await ref.transaction((old: JobRecord | null) => {
        if (old?.finalized || (old?.lease && started - old.started < 60_000)) return;
        const state = !old || old.state === "retry" ? "sending" : old.state;
        return {...old, started, lease, state};
    });
    if (!claimed.committed) return claimed.snapshot.child("finalized").val() === true;

    let record: JobRecord = claimed.snapshot.val();
    if (record.state === "sending") {
        await notifications.ref(`expiry/attempts/${day(started)}/${key}`).set(true);
        const outcome = await attempt(job, record);
        const saved = await ref.transaction((current: JobRecord | null) => {
            if (!current) return null;
            if (current.lease !== lease) return;
            if (outcome.state === "retry") delete current.lease;
            return {...current, ...outcome};
        });
        if (!saved.committed || outcome.state === "retry") return false;
        if (!saved.snapshot.exists()) return true;
        record = saved.snapshot.val();
    }

    const pending = await recordOutcome(job, id, record);
    const updates: Record<string, boolean | null> = {[path + "/finalized"]: true, [path + "/lease"]: null};
    if (pending) updates[pending] = null;
    await notifications.ref().update(updates);
    return true;
}
