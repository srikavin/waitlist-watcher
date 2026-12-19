import {Heading} from "evergreen-ui";
import {NotificationSettingsBody} from "../ProfileScreen/ProfileScreen";
import {NavLink} from "react-router-dom";
import {useContext} from "react";
import {AuthContext} from "../../context/AuthContext";
import {useTitle} from "../../util/useTitle";

export function OnboardingScreen() {
    useTitle("Set Up Notifications");

    const {isAuthed} = useContext(AuthContext);

    if (!isAuthed) return null;

    return (
        <div className="mx-auto max-w-3xl">
            <Heading size={900} className="text-slate-900">Set Up Notifications</Heading>
            <p className="mt-1 text-sm text-slate-600">
                Choose how to receive course alerts. You can change these options anytime in Settings.
            </p>

            <section className="section-card my-4" aria-label="Notification settings">
                <NotificationSettingsBody />
            </section>

            <NavLink to="/profile" className="text-sm font-medium text-blue-600">Continue to profile</NavLink>
        </div>
    );
}
