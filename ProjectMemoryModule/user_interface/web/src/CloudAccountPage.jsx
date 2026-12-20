import { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { cloudConfig } from "./cloud/cloudConfig";

let supabaseClient = null;
function getSupabase() {
	if (!cloudConfig.supabaseUrl || !cloudConfig.supabaseAnonKey) return null;
	if (!supabaseClient) {
		supabaseClient = createClient(cloudConfig.supabaseUrl, cloudConfig.supabaseAnonKey, {
			auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
		});
	}
	return supabaseClient;
}

export default function CloudAccountPage() {
	const [client] = useState(() => getSupabase());
	const [session, setSession] = useState(null);
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [mode, setMode] = useState("signin");
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const [error, setError] = useState("");

	useEffect(() => {
		if (!client) return undefined;
		let alive = true;
		client.auth.getSession().then(({ data, error: sessionError }) => {
			if (!alive) return;
			if (sessionError) setError(sessionError.message);
			setSession(data?.session || null);
		});
		const { data } = client.auth.onAuthStateChange((_event, nextSession) => {
			setSession(nextSession);
		});
		return () => {
			alive = false;
			data.subscription.unsubscribe();
		};
	}, [client]);

	async function submit(event) {
		event.preventDefault();
		setError("");
		setMessage("");
		if (!client) return;
		setBusy(true);
		try {
			const result = mode === "signup"
				? await client.auth.signUp({ email: email.trim(), password })
				: await client.auth.signInWithPassword({ email: email.trim(), password });
			if (result.error) throw result.error;
			if (mode === "signup" && !result.data.session) {
				setMessage("Account created. Check your email to confirm the address, then sign in.");
			} else {
				setMessage("Signed in. Your PMM Cloud session is ready.");
			}
			setPassword("");
		} catch (authError) {
			setError(authError.message || "Authentication failed.");
		} finally {
			setBusy(false);
		}
	}

	async function signOut() {
		if (!client) return;
		setBusy(true);
		setError("");
		try {
			const { error: signOutError } = await client.auth.signOut();
			if (signOutError) throw signOutError;
			setMessage("Signed out from PMM Cloud.");
		} catch (authError) {
			setError(authError.message || "Could not sign out.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="page-heading" style={{ maxWidth: 720, display: "block" }}>
			<div>
				<p className="eyebrow">PMM CLOUD</p>
				<h1>Cloud account</h1>
				<p className="muted">Sign in to authorize connections and manage cloud access. Your local workspace remains separate.</p>
			</div>
			<section className="connection-editor-section" style={{ marginTop: 22 }}>
				{!client ? (
					<>
						<h2>Cloud is not configured</h2>
						<p className="muted">Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in the Web app environment. The Gateway URL is also required before connecting clients.</p>
						<p className="connection-note">Missing: {cloudConfig.missingSettings.join(", ") || "none"}</p>
					</>
				) : session ? (
					<>
						<h2>Signed in</h2>
						<p className="muted">Account: {session.user.email || session.user.id}</p>
						<p className="connection-note">A verified Supabase session is available to PMM Web. Protected Gateway actions can now request its access token.</p>
						<button className="secondary-button" onClick={signOut} disabled={busy}>{busy ? "Signing out..." : "Sign out"}</button>
					</>
				) : (
					<form onSubmit={submit}>
						<h2>{mode === "signin" ? "Sign in" : "Create account"}</h2>
						<label>Email<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
						<label style={{ display: "block", marginTop: 12 }}>Password<input type="password" autoComplete={mode === "signin" ? "current-password" : "new-password"} minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
						<div className="connection-editor-actions" style={{ marginTop: 16 }}>
							<button className="secondary-button" type="button" onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setError(""); setMessage(""); }}>{mode === "signin" ? "Create account" : "Back to sign in"}</button>
							<button className="primary-button" type="submit" disabled={busy}>{busy ? "Please wait..." : mode === "signin" ? "Sign in" : "Create account"}</button>
						</div>
					</form>
				)}
				{error && <p className="connection-form-error" role="alert">{error}</p>}
				{message && <p className="connection-note" role="status">{message}</p>}
			</section>
			<p className="connection-note"><strong>Security:</strong> Only the browser-safe Supabase publishable/anon key belongs in VITE_ variables. Never add a service-role key here. Signing in does not upload Local Projects or Memories.</p>
		</div>
	);
}
