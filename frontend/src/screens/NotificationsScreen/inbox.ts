import {useEffect, useMemo, useState} from "react";
import {endAt, endBefore, startAt, equalTo, get, limitToLast, onValue, orderByValue, query, ref, set, update} from "firebase/database";
import {failureLimit, InboxItem, Method, Notice, systemPrefix} from "@/common/notifications";
import {notificationsDb} from "../../firebase";

export const labels: Record<Method, string> = {
    discord: "Discord", web_push: "Web Push", web_hook: "Webhook", email: "Email"
};

export type Filter = "all" | "course" | "system";
export type FeedRow = {key: string; item: InboxItem; pending: boolean};

export function useValue<T>(path: string) {
    const [value, setValue] = useState<T | null>();
    useEffect(() => onValue(ref(notificationsDb, path),
        snapshot => setValue(snapshot.val() ?? {}),
        () => setValue(null)
    ), [path]);
    return value;
}

export function useBadge(uid: string) {
    const [count, setCount] = useState<number>();
    useEffect(() => {
        const index = ref(notificationsDb, "cleared/" + uid);
        const pending = query(index, orderByValue(), equalTo(false), limitToLast(100));
        return onValue(pending, snapshot => setCount(snapshot.size), () => setCount(undefined));
    }, [uid]);
    return count === 100 ? "99+" : count;
}

function markerQueries(uid: string, filter: Filter, onlyPending: boolean, limit: number) {
    const index = ref(notificationsDb, "cleared/" + uid);
    const last = limitToLast(limit);
    const queries = [];
    for (const cleared of onlyPending ? [false] : [false, true]) {
        if (!cleared && filter === "all") {
            queries.push(query(index, orderByValue(), equalTo(false), last));
            continue;
        }
        if (filter !== "system") {
            queries.push(query(index, orderByValue(), startAt(cleared), endBefore(cleared, systemPrefix), last));
        }
        if (filter !== "course") {
            queries.push(query(index, orderByValue(), startAt(cleared, systemPrefix), endAt(cleared), last));
        }
    }
    return queries;
}

function sortKey(key: string, cleared: boolean) {
    return cleared && key.startsWith(systemPrefix) ? key.slice(systemPrefix.length) : key;
}

function latestMarkers(groups: Iterable<Record<string, boolean>>, limit: number) {
    return Object.entries<boolean>(Object.assign({}, ...groups))
        .sort(([a, x], [b, y]) => sortKey(b, y).localeCompare(sortKey(a, x)))
        .slice(0, limit);
}

export function useFeed(uid: string, limit: number, filter: Filter, onlyPending: boolean) {
    const cache = useMemo(() => new Map<string, Promise<InboxItem>>(), [uid]);
    const [rows, setRows] = useState<FeedRow[] | null>();
    useEffect(() => {
        setRows(undefined);
        const queries = markerQueries(uid, filter, onlyPending, limit);
        const groups = new Map<number, Record<string, boolean>>();
        let version = 0;

        async function load([key, cleared]: [string, boolean]): Promise<FeedRow> {
            let item = cache.get(key);
            if (!item) {
                item = get(ref(notificationsDb, `inbox/${uid}/${key}`))
                    .then(snapshot => snapshot.val())
                    .catch(error => {
                        cache.delete(key);
                        throw error;
                    });
                cache.set(key, item);
            }
            return {key, item: await item, pending: !cleared};
        }

        const listeners = queries.map((source, index) => onValue(source, snapshot => {
            groups.set(index, snapshot.val() ?? {});
            if (groups.size < queries.length) return;
            const current = ++version;
            const markers = latestMarkers(groups.values(), limit);
            Promise.all(markers.map(load))
                .then(items => { if (current === version) setRows(items.filter(row => row.item)); })
                .catch(() => { if (current === version) setRows(null); });
        }, () => setRows(null)));
        return () => {
            version++;
            listeners.forEach(stop => stop());
        };
    }, [uid, limit, filter, onlyPending, cache]);
    return rows;
}

export function useClear(uid: string) {
    const [failed, setFailed] = useState(false);
    async function clear(key?: string) {
        setFailed(false);
        try {
            const path = ref(notificationsDb, "cleared/" + uid);
            if (key) return await set(ref(notificationsDb, "cleared/" + uid + "/" + key), true);
            const pending = await get(query(path, orderByValue(), equalTo(false)));
            const keys = Object.keys(pending.val() ?? {});
            for (let i = 0; i < keys.length; i += 500) {
                await update(path, Object.fromEntries(keys.slice(i, i + 500).map(id => [id, true])));
            }
        } catch {
            setFailed(true);
        }
    }
    return {clear, failed};
}

const descriptions: Record<Notice["type"], string> = {
    course_added: "Course added", section_added: "Section added", course_removed: "Course removed",
    section_removed: "Section removed", course_name_changed: "Course name changed",
    course_description_changed: "Course description changed", instructor_changed: "Instructor",
    meeting_times_changed: "Meeting times changed", total_seats_changed: "Capacity",
    open_seat_available: "Seats opened", open_seats_changed: "Open seats",
    waitlist_changed: "Waitlist", holdfile_changed: "Hold file", test_notification: "Test notification"
};

export function describe(item: InboxItem) {
    if ("method" in item) return {
        title: labels[item.method] + (item.disabled ? " disabled" : " restored"),
        detail: item.disabled ? `${failureLimit} consecutive deliveries failed.` : "Your test notification succeeded."
    };
    const {event} = item;
    if (event.type === "test_notification") return {title: "Test notification", detail: "Check your delivery results below."};
    const historyId = event.course + (event.section ? "-" + event.section : "");
    let detail = descriptions[event.type];
    if ("old" in event && (typeof event.old === "number" || event.type === "instructor_changed")) {
        detail += ` · ${event.old} → ${event.new}`;
    }
    return {title: historyId, historyId, detail};
}
