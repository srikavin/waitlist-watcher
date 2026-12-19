import {rtdb, tasksClient} from "../common";
import {Method, methods, Notice} from "../common/notifications";
import {addAlert, notifications} from "./inbox";
import {digest, groupEvents, Health, isBulk, isDisabled, Job, jobId, Owner, Settings} from "./worker/policy";
import {project, queues, region, serviceAccountEmail, workerUrl} from "./worker/config";

export async function inBatches<T>(values: T[], run: (value: T) => Promise<unknown>, size = 12) {
    for (let i = 0; i < values.length; i += size) {
        await Promise.all(values.slice(i, i + size).map(run));
    }
}

function queueName(job: Job) {
    const queue = job.method === "discord" ? queues.discord : queues.web;
    const shard = parseInt(job.fingerprint.slice(0, 8), 16) % queue.shards;
    return (isBulk(job.events[0]) ? queue.bulk : queue.live) + "-" + shard;
}

async function enqueue([id, job]: [string, Job]) {
    const parent = tasksClient.queuePath(project, region, queueName(job));
    try {
        await tasksClient.createTask({
            parent,
            task: {
                name: parent + "/tasks/" + id,
                httpRequest: {
                    httpMethod: "POST",
                    url: workerUrl,
                    headers: {"Content-Type": "application/json"},
                    oidcToken: {serviceAccountEmail, audience: workerUrl},
                    body: Buffer.from(JSON.stringify(job))
                }
            }
        });
    } catch (error) {
        const alreadyExists = 6;
        if ((error as {code?: number}).code !== alreadyExists) throw error;
    }
}

export async function publish(events: Notice[], settings: Settings, owner: Owner) {
    const health: Partial<Record<Method, Health>> = owner.uid
        ? (await notifications.ref("health/" + owner.uid).get()).val() ?? {} : {};
    const jobs = new Map<string, Job>();
    const deliveries: Record<string, Partial<Record<Method, string>>> = {};

    for (const method of methods) {
        const destination = settings[method];
        if (!destination) continue;
        const fingerprint = digest(destination);
        for (const group of groupEvents(method, events)) {
            const job = {...owner, method, fingerprint, events: group};
            const id = isDisabled(health[method], job) ? "disabled" : jobId(job);
            if (id !== "disabled") jobs.set(id, job);
            for (const event of group) {
                deliveries[event.id] ??= {};
                deliveries[event.id][method] = id;
            }
        }
    }

    const {uid} = owner;
    if (uid) {
        await inBatches(events, event => addAlert(uid, event.id, {
            created: Date.parse(event.timestamp), event, deliveries: deliveries[event.id] ?? {}
        }));
    }
    await inBatches([...jobs], enqueue);
}

export async function publishForUser(uid: string, events: Notice[]) {
    const settings = await rtdb.ref("user_settings/" + uid).get();
    if (settings.exists()) await publish(events, settings.val(), {uid});
}
