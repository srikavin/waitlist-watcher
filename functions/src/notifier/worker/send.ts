import {lookup} from "node:dns/promises";
import {request as http} from "node:http";
import {request as https} from "node:https";
import {parse} from "ipaddr.js";
import * as webpush from "web-push";
import {getDiscordContent} from "./discord";
import {discordWebhook, Result, vapidPublicKey} from "../../common/notifications";
import {Destination, Job} from "./policy";

const discordChannel = /^https:\/\/discord\.com\/api\/(?:v\d+\/)?channels\/\d+\/messages\/?$/;

function payload(job: Job, destination: Destination) {
    const headers: Record<string, string> = {"Content-Type": "application/json"};
    const body = JSON.stringify(job.events[0]);
    if (job.method === "web_push") {
        if (typeof destination === "string") throw new Error("Invalid push subscription");
        webpush.setVapidDetails("mailto:contact@srikavin.me", vapidPublicKey, process.env.VAPID_PRIV_KEY!);
        const push = webpush.generateRequestDetails(destination, body);
        return {url: push.endpoint, headers: push.headers, body: push.body};
    }
    if (typeof destination !== "string") throw new Error("Invalid notification destination");
    switch (job.method) {
        case "discord": {
            const endpoint = job.uid ? discordWebhook : discordChannel;
            if (!endpoint.test(destination)) return null;
            const token = process.env.DISCORD_CLIENT_SECRET;
            if (!token) throw new Error("Missing Discord bot token");
            headers.Authorization = `Bot ${token}`;
            const message = {...getDiscordContent(job.events), allowed_mentions: {parse: []}};
            return {url: destination, headers, body: JSON.stringify(message)};
        }
        case "web_hook":
            return {url: destination, headers: {...headers, "X-Application": "Waitlist Watcher Webhook"}, body};
        case "email": {
            if (!job.uid) throw new Error("Missing email recipient");
            const unsubscribe = "https://us-east4-waitlist-watcher.cloudfunctions.net/email_unsubscribe?" +
                new URLSearchParams({email: destination, id: job.uid});
            const url = "https://cf.waitlistwatcher.srikavin.me/?" + new URLSearchParams({
                email: destination, secret: process.env.EMAIL_SECRET!, unsubscribe_key: unsubscribe
            });
            return {url, headers, body};
        }
    }
}

export function publicAddress(address: string) {
    const ip = parse(address);
    return ip.kind() === "ipv4" && ip.range() === "unicast" && !/^198\.1[89]\./.test(address);
}

export async function send(job: Job, destination: Destination): Promise<Result> {
    const signal = AbortSignal.timeout(10_000);
    try {
        const post = payload(job, destination);
        if (!post) return {error: "blocked"};
        const {url, headers, body} = post;
        const target = new URL(url);
        const httpAllowed = target.protocol === "http:" && job.method === "web_hook";
        if (target.protocol !== "https:" && !httpAllowed) return {error: "blocked"};

        const {address} = await lookup(target.hostname, {family: 4});
        if (!publicAddress(address)) return {error: "blocked"};

        const request = httpAllowed ? http : https;
        return await new Promise<Result>((resolve, reject) => {
            const req = request(target, {
                method: "POST", headers, signal, agent: false, family: 4,
                lookup: (_host, _options, done) => done(null, address, 4)
            }, response => {
                resolve(response.statusCode ? {status: response.statusCode} : {error: "network"});
                response.destroy();
            });
            req.on("error", reject);
            req.end(body);
        });
    } catch (error) {
        if (signal.aborted) return {error: "timeout"};
        const code = (error as NodeJS.ErrnoException).code;
        if (code && /^(EAI_AGAIN|ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH)$/.test(code)) {
            return {error: "network"};
        }
        return {error: "internal"};
    }
}
