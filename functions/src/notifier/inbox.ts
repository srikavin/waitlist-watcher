import {getDatabaseWithUrl} from "firebase-admin/database";
import {app} from "../common/app";
import {attemptRetentionDays, InboxItem, notificationsUrl, systemPrefix} from "../common/notifications";

export const notifications = getDatabaseWithUrl(notificationsUrl, app);
export const day = (timestamp: number) => new Date(timestamp).toISOString().slice(0, 10);

export function alertKey(id: string, item: InboxItem) {
    const system = "method" in item || item.event.type === "test_notification";
    return (system ? systemPrefix : "") + item.created + "_" + id;
}

export async function addAlert(uid: string, id: string, item: InboxItem) {
    const key = alertKey(id, item);
    await notifications.ref().update({
        [`inbox/${uid}/${key}`]: item,
        [`expiry/alerts/${day(item.created)}/${uid}/${key}`]: true,
    });
    await notifications.ref(`cleared/${uid}/${key}`).transaction(value => value === null ? false : undefined);
}

const retention = [
    {kind: "alerts", days: 90, paths: ["inbox", "cleared"]},
    {kind: "attempts", days: attemptRetentionDays, paths: ["attempts"]}
];

export async function cleanup() {
    for (const {kind, days, paths} of retention) {
        const cutoff = day(Date.now() - days * 86400000);
        const expired = await notifications.ref("expiry/" + kind).orderByKey().endAt(cutoff).limitToFirst(100).get();
        for (const date of Object.keys(expired.val() ?? {})) {
            const keys: string[] = [];
            expired.child(date).forEach(user => {
                user.forEach(item => { keys.push(user.key + "/" + item.key); });
            });
            const roots = [...paths, `expiry/${kind}/${date}`];
            for (let i = 0; i < keys.length; i += 400) {
                const updates: Record<string, null> = {};
                for (const key of keys.slice(i, i + 400)) {
                    for (const root of roots) updates[root + "/" + key] = null;
                }
                await notifications.ref().update(updates);
            }
        }
    }
}
