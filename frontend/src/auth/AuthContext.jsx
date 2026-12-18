import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, tokenStore } from "../api/client";

const AuthContext = createContext(null);

// How often the portal asks the server whether this login is still valid, so a login replaced
// by one on another device is logged out within this time even if the admin does nothing.
const CHECK_EVERY_MS = 15 * 1000;
const TIMED_OUT = "Your session has ended after 30 minutes. Please log in again.";
// The end of the session on this computer's clock, from the time left the server reports.
// null when the server does not say (e.g. a server not yet updated): then no timer is shown and
// nothing is logged out here; the server still ends the session itself.
const endsAt = (data) => {
  const left = Number(data && data.expiresIn);
  return Number.isFinite(left) && left > 0 ? Date.now() + left : null;
};

export function AuthProvider({ children }) {
  // status: "checking" | "in" | "out"
  const [status, setStatus] = useState(() => (tokenStore.get() ? "checking" : "out"));
  const [username, setUsername] = useState("");
  // When the session ends (ms). Opening a page of the portal moves it 30 minutes ahead.
  const [expiresAt, setExpiresAt] = useState(null);

  useEffect(() => {
    if (status !== "checking") return;
    api("/auth/me")
      .then((me) => {
        setUsername(me.username);
        setExpiresAt(endsAt(me));
        setStatus("in");
      })
      .catch(() => {
        tokenStore.clear();
        setStatus("out");
      });
  }, [status]);

  // Why the last session ended on its own (shown on the login page).
  const [endedReason, setEndedReason] = useState("");

  // Any request that gets 401 ends the session (the server says why: timed out, or logged in elsewhere).
  useEffect(() => {
    const end = (e) => {
      // Logged in on another device: logged out without a message (the admin asked for none).
      if (e.detail?.code === "SESSION_REPLACED") setEndedReason("");
      else setEndedReason(e.detail?.message || "Your session has expired. Please log in again.");
      setExpiresAt(null);
      setStatus("out");
    };
    window.addEventListener("mp:session-ended", end);
    return () => window.removeEventListener("mp:session-ended", end);
  }, []);

  // Timer ran out: log out here at once (the server no longer accepts the login either).
  useEffect(() => {
    if (status !== "in" || !Number.isFinite(expiresAt)) return;
    const timeout = setTimeout(() => {
      tokenStore.clear();
      setEndedReason(TIMED_OUT);
      setExpiresAt(null);
      setStatus("out");
    }, Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timeout);
  }, [status, expiresAt]);

  // Logged in on another device: noticed by this check (a 401 ends the session above),
  // every few seconds and whenever the tab comes back into view.
  useEffect(() => {
    if (status !== "in") return;
    const check = () => {
      if (document.visibilityState === "visible") api("/auth/me").catch(() => {});
    };
    const interval = setInterval(check, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", check);
    };
  }, [status]);

  const login = useCallback(async (user, password) => {
    const data = await api("/auth/login", { method: "POST", json: { username: user, password }, auth: false });
    tokenStore.set(data.token);
    setEndedReason("");
    setUsername(data.username);
    setExpiresAt(endsAt(data));
    setStatus("in");
  }, []);

  // The admin opened a page of the portal: the 30 minutes start again. Only page changes do this,
  // not clicks, typing or scrolling within a page.
  const lastExtend = useRef(0);
  const extendSession = useCallback(async () => {
    if (!tokenStore.get()) return;
    // One request is enough when several page changes come together (e.g. a redirect).
    if (Date.now() - lastExtend.current < 2000) return;
    lastExtend.current = Date.now();
    try {
      const data = await api("/auth/extend", { method: "POST" });
      const next = endsAt(data);
      if (next) setExpiresAt(next);
    } catch {
      /* 401: the session-ended event above logs out */
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } catch {
      /* already logged out */
    }
    tokenStore.clear();
    setExpiresAt(null);
    setStatus("out");
  }, []);

  const value = useMemo(
    () => ({ status, username, expiresAt, endedReason, login, logout, extendSession }),
    [status, username, expiresAt, endedReason, login, logout, extendSession]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
