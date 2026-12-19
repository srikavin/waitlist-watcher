import {createContext} from "react";
import type {Method} from "@/common/notifications";

export type UserSettings = {
    subscriptions?: Record<string, Record<string, any>>;
    paid_plan?: Record<string, string>;
    email?: string;
    discord?: string;
    web_hook?: string;
    web_push?: {endpoint: string};
};

export const UserSubscriptionsContext = createContext<{
    subscriptionsBySemester: NonNullable<UserSettings["subscriptions"]>;
    settings?: UserSettings | null;
    subscriptionMethods: Method[];
}>({subscriptionsBySemester: {}, subscriptionMethods: []});
