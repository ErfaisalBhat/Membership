import { useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "./AuthContext";
import { useConfig } from "../api/useConfig";
import Icon from "../ui/icons";

// Classic university sign-in look: the Society's banner, a deep blue band, a serif heading and
// a plain, square-edged form on white.
const BLUE = "#002147";
const HEADER_BANNER = "/logos/header.webp"; // same banner as finance.asssr.org

const fieldClass =
  "block w-full border border-slate-400 bg-white px-3 py-2.5 text-[15px] text-slate-900 placeholder:text-slate-400 focus:border-[#002147] focus:outline-none focus:ring-2 focus:ring-[#002147]/20";

export default function LoginPage() {
  const { status, endedReason, login } = useAuth();
  const { config } = useConfig();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [bannerFailed, setBannerFailed] = useState(false);

  const target = location.state?.from || "/admin";
  if (status === "in") return <Navigate to={target} replace />;

  async function submit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await login(username, password);
      navigate(target, { replace: true });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  const year = new Date().getFullYear();

  return (
    <div className="flex min-h-screen flex-col bg-white">
      {/* Society banner */}
      <header className="border-b border-slate-200 bg-white">
        <Link to="/" aria-label="Home" className="mx-auto flex max-w-5xl justify-center px-2 py-1 sm:px-4">
          {bannerFailed ? (
            <span className="py-4 font-serif text-lg font-semibold" style={{ color: BLUE }}>
              {config?.orgName || "Membership Portal"}
            </span>
          ) : (
            <img
              src={HEADER_BANNER}
              alt="Asiatic Society for Social Science Research — Estd. under the Societies Registration Act XXI of 1860, NITI Aayog ID: DL/2021/0287154"
              className="h-auto max-h-16 w-auto max-w-full sm:max-h-20 lg:max-h-24"
              width="1600"
              height="263"
              onError={() => setBannerFailed(true)}
            />
          )}
        </Link>
      </header>

      {/* Blue band */}
      <div style={{ backgroundColor: BLUE }}>
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 sm:px-6">
          <p className="font-serif text-[15px] tracking-wide text-white">Membership Portal</p>
          <p className="text-xs uppercase tracking-[0.2em] text-white/70">Administration</p>
        </div>
      </div>

      <main className="flex flex-1 items-start justify-center px-4 py-12 sm:py-16">
        <div className="w-full max-w-md">
          <h1 className="font-serif text-3xl font-normal" style={{ color: BLUE }}>
            Admin Login
          </h1>
          <div className="mt-4 h-px w-full bg-slate-300" aria-hidden="true" />

          <form onSubmit={submit} className="mt-8 space-y-6" noValidate>
            {!error && endedReason && (
              <div role="status" className="border-l-4 border-amber-600 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                {endedReason}
              </div>
            )}
            {error && (
              <div role="alert" className="border-l-4 border-red-700 bg-red-50 px-4 py-3 text-sm text-red-900">
                {error}
              </div>
            )}

            <div>
              <label htmlFor="username" className="mb-2 block text-sm font-semibold text-slate-800">
                Username
              </label>
              <input
                id="username"
                className={fieldClass}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                autoFocus
                required
              />
            </div>

            <div>
              <label htmlFor="password" className="mb-2 block text-sm font-semibold text-slate-800">
                Password
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  className={`${fieldClass} pr-11`}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-slate-500 hover:text-slate-800"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  title={showPassword ? "Hide password" : "Show password"}
                >
                  <Icon name="eye" className="h-4 w-4" />
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={busy || !username.trim() || !password}
              className="w-full px-4 py-3 text-sm font-semibold uppercase tracking-[0.15em] text-white transition hover:brightness-125 disabled:cursor-not-allowed disabled:opacity-60"
              style={{ backgroundColor: BLUE }}
            >
              {busy ? "Signing in…" : "Sign in"}
            </button>
          </form>

          <div className="mt-10 border-t border-slate-200 pt-5 text-sm">
            <Link to="/" className="text-slate-600 underline-offset-4 hover:text-slate-900 hover:underline">
              ← Back to the website
            </Link>
          </div>
        </div>
      </main>

      <footer style={{ backgroundColor: BLUE }}>
        <div className="mx-auto max-w-5xl px-4 py-4 text-xs text-white/70 sm:px-6">
          © {year} {config?.orgName || ""}
        </div>
      </footer>
    </div>
  );
}
