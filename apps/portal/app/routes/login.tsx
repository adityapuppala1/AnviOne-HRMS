import { useState, useEffect, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { Key } from "@phosphor-icons/react/dist/csr/Key";
import { LockKey } from "@phosphor-icons/react/dist/csr/LockKey";
import { Sun } from "@phosphor-icons/react/dist/csr/Sun";
import { Moon } from "@phosphor-icons/react/dist/csr/Moon";
import { ArrowUpRight } from "@phosphor-icons/react/dist/csr/ArrowUpRight";
import { Eye } from "@phosphor-icons/react/dist/csr/Eye";
import { EyeSlash } from "@phosphor-icons/react/dist/csr/EyeSlash";
import { Check } from "@phosphor-icons/react/dist/csr/Check";
import { Button, Badge, DialogPanel, Input } from "@anvi/ui";
import { z } from "zod";
import { roleLabels, roleSchema } from "@anvi/contracts";
import {
  api,
  ApiError,
  useAuthConfig,
  employeePasswordLogin,
  employeeSetInitialPassword,
  employeeForgotPassword,
} from "../lib/api";
import { usePreferences } from "../lib/preferences";
import { Brand } from "../components/brand";
import { Aurora } from "../components/ambient";
import "./employee-login.css";
import {
  GlobeStage,
  type FloatCard,
  type Satellite,
} from "../components/globe-stage";
import { CalendarCheck } from "@phosphor-icons/react/dist/csr/CalendarCheck";
import { Fingerprint } from "@phosphor-icons/react/dist/csr/Fingerprint";
import { Files } from "@phosphor-icons/react/dist/csr/Files";
import { SealCheck } from "@phosphor-icons/react/dist/csr/SealCheck";
import { CalendarDots } from "@phosphor-icons/react/dist/csr/CalendarDots";
import { UsersThree } from "@phosphor-icons/react/dist/csr/UsersThree";
import { loginCopy as text } from "../lib/copy/screens";

// Product modules orbit the globe, each in its own accent colour.
const MODULES: Satellite[] = [
  {
    key: "leave",
    node: <CalendarCheck size={19} weight="duotone" />,
    accent: "#f4b23e",
  },
  {
    key: "attendance",
    node: <Fingerprint size={19} weight="duotone" />,
    accent: "#58d6ee",
  },
  {
    key: "documents",
    node: <Files size={19} weight="duotone" />,
    accent: "#ff8a73",
  },
  {
    key: "approvals",
    node: <SealCheck size={19} weight="duotone" />,
    accent: "#5fdc9f",
  },
  {
    key: "holidays",
    node: <CalendarDots size={19} weight="duotone" />,
    accent: "#c7a4ff",
  },
  {
    key: "people",
    node: <UsersThree size={19} weight="duotone" />,
    accent: "#ffffff",
  },
];
const CARDS: FloatCard[] = [
  {
    key: "leave",
    icon: <CalendarCheck size={19} weight="fill" />,
    ...text.stage.leave,
    accent: "#f4b23e",
  },
  {
    key: "attendance",
    icon: <Fingerprint size={19} weight="fill" />,
    ...text.stage.attendance,
    accent: "#58d6ee",
  },
  {
    key: "documents",
    icon: <SealCheck size={19} weight="fill" />,
    ...text.stage.documents,
    accent: "#5fdc9f",
  },
];

// Demo-only personas; the API answers 404 outside demo mode.
const personasSchema = z.array(
  z.object({
    key: z.string(),
    name: z.string(),
    title: z.string(),
    roles: z.array(roleSchema),
    summary: z.string(),
  }),
);
type Persona = z.infer<typeof personasSchema>[number];
const personaRoleLabel = (roles: Persona["roles"]) =>
  roles.length === 1 ? roleLabels[roles[0]!] : text.personas.allRoles;

function evaluatePasswordRules(pw: string) {
  return {
    length: pw.length >= 10,
    upper: /[A-Z]/.test(pw),
    lower: /[a-z]/.test(pw),
    number: /[0-9]/.test(pw),
    special: /[^A-Za-z0-9]/.test(pw),
  };
}

export default function Login() {
  const config = useAuthConfig();
  const [params] = useSearchParams();
  const [busy, setBusy] = useState<string | false>(false),
    [error, setError] = useState(""),
    [help, setHelp] = useState(false);
  const { dark, update } = usePreferences();
  const navigate = useNavigate();
  const client = useQueryClient();

  // Employee login state
  const [authTab, setAuthTab] = useState<"employee" | "demo">("employee");
  const [employeeStep, setEmployeeStep] = useState<
    "sign_in" | "set_initial_password" | "forgot_password"
  >(() => (params.get("mode") === "forgot" ? "forgot_password" : "sign_in"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // First-login set new password state
  const [setupContext, setSetupContext] = useState<{
    setupToken: string;
    name: string;
    employeeCode: string;
    email: string;
  } | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Forgot password state
  const [successMsg, setSuccessMsg] = useState("");
  const [resetCooldown, setResetCooldown] = useState(0);

  useEffect(() => {
    if (resetCooldown <= 0) return;
    const interval = setInterval(() => {
      setResetCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [resetCooldown]);

  const rules = evaluatePasswordRules(newPassword);
  const allRulesMet =
    rules.length && rules.upper && rules.lower && rules.number && rules.special;
  const passwordsMatch =
    confirmPassword.length > 0 && newPassword === confirmPassword;

  async function handlePasswordLogin(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setError("");
    setSuccessMsg("");
    setBusy("login");
    try {
      const result = await employeePasswordLogin({
        email: email.trim(),
        password,
      });

      if (result.status === "password_change_required") {
        setSetupContext({
          setupToken: result.setupToken,
          name: result.name,
          employeeCode: result.employeeCode,
          email: result.email,
        });
        setPassword("");
        setNewPassword("");
        setConfirmPassword("");
        setEmployeeStep("set_initial_password");
        return;
      }

      await client.cancelQueries();
      client.removeQueries({
        predicate: (query) => query.queryKey[0] !== "auth-config",
      });
      void navigate("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : text.signInFailed);
    } finally {
      setBusy(false);
    }
  }

  async function handleSetInitialPassword(e: FormEvent) {
    e.preventDefault();
    if (!setupContext) return;
    if (newPassword !== confirmPassword) {
      setError(text.employeeLogin.passwordMismatch);
      return;
    }
    setError("");
    setSuccessMsg("");
    setBusy("set-initial-password");
    try {
      await employeeSetInitialPassword({
        setupToken: setupContext.setupToken,
        newPassword,
        confirmPassword,
      });
      await client.cancelQueries();
      client.removeQueries({
        predicate: (query) => query.queryKey[0] !== "auth-config",
      });
      void navigate("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : text.signInFailed);
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotPassword(e: FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setError("");
    setSuccessMsg("");
    setBusy("forgot-password");
    try {
      const res = await employeeForgotPassword({ email: email.trim() });
      setSuccessMsg(res.message);
      setResetCooldown(60);
    } catch (err) {
      setError(err instanceof Error ? err.message : text.signInFailed);
    } finally {
      setBusy(false);
    }
  }

  // Kept under the auth-config key so sign-in does not drop and refetch it.
  const personas = useQuery({
    queryKey: ["auth-config", "personas"],
    enabled: config.data?.demo === true,
    staleTime: 60000,
    retry: false,
    queryFn: ({ signal }) =>
      api("/auth/demo/personas", personasSchema, { signal }),
  });

  async function demo(persona?: string) {
    setBusy(persona ?? "default");
    setError("");
    try {
      await api(
        "/auth/demo",
        z.unknown(),
        persona
          ? { method: "POST", body: JSON.stringify({ persona }) }
          : { method: "POST" },
      );
      await client.cancelQueries();
      client.removeQueries({
        predicate: (query) => query.queryKey[0] !== "auth-config",
      });
      void navigate("/");
    } catch (e) {
      setError(e instanceof Error ? e.message : text.signInFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login-layout">
      <section className="login-story">
        <Aurora />
        <Brand />
        <div className="login-story-copy">
          <h1>{text.story.title}</h1>
          <p>{text.story.body}</p>
        </div>
        <div className="login-loom">
          <GlobeStage satellites={MODULES} cards={CARDS} />
        </div>
        <div className="login-story-footer">
          <span>{text.story.footerBrand}</span>
          <span>
            {text.story.footerTagline} <ArrowUpRight size={16} />
          </span>
        </div>
      </section>
      <section className="login-form-area">
        <div className="login-top">
          <div className="login-mobile-brand">
            <Brand />
          </div>
          <Button
            variant="icon"
            aria-label={dark ? text.useLightTheme : text.useDarkTheme}
            onPress={() => update({ mode: dark ? "light" : "dark" })}
          >
            {dark ? <Sun size={21} /> : <Moon size={21} />}
          </Button>
        </div>
        <div className="login-form">
          <div className="login-icon">
            <Key size={28} weight="duotone" />
          </div>
          <Badge>{text.badge}</Badge>
          <h2>{text.welcome}</h2>
          <p>{text.welcomeSubtitle}</p>
          {(config.data?.maintenanceMode ||
            config.data?.employeePortalEnabled === false) && (
            <p className="inline-error" role="status">
              {config.data.maintenanceMode
                ? config.data.maintenanceMessage ||
                  "Portal maintenance mode is active for non-admin accounts."
                : "Employee portal access is currently disabled by HR."}
            </p>
          )}
          {config.data?.demo && (
            <div className="demo-login-note">
              <span className="status-dot" />
              <div>
                <strong>{text.demoNote.title}</strong>
                <p>{text.demoNote.body}</p>
              </div>
            </div>
          )}
          {params.get("reason") === "idle" &&
            !error &&
            !params.has("error") && (
              <p className="inline-notice" role="status">
                {text.idleSignedOut}
              </p>
            )}
          {(error || params.has("error")) && (
            <p className="inline-error" role="alert">
              {error || text.verifyFailed}
            </p>
          )}
          {config.error ? (
            <>
              <p className="inline-error" role="alert">
                {config.error instanceof ApiError && config.error.status === 429
                  ? text.tooManyRequests
                  : text.serviceUnavailable}
              </p>
              <Button
                variant="secondary"
                isDisabled={config.isFetching}
                onPress={() => void config.refetch()}
              >
                {config.isFetching ? text.retrying : text.retry}
              </Button>
            </>
          ) : !config.data ? (
            <Button isDisabled>{text.preparing}</Button>
          ) : (
            <>
              {config.data.demo && (
                <div className="auth-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authTab === "employee"}
                    className={`auth-tab-btn ${authTab === "employee" ? "active" : ""}`}
                    onClick={() => {
                      setAuthTab("employee");
                      setError("");
                      setSuccessMsg("");
                    }}
                  >
                    <Key size={16} />
                    {text.employeeLogin.title}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authTab === "demo"}
                    className={`auth-tab-btn ${authTab === "demo" ? "active" : ""}`}
                    onClick={() => {
                      setAuthTab("demo");
                      setError("");
                      setSuccessMsg("");
                    }}
                  >
                    <UsersThree size={16} />
                    Demo Personas
                  </button>
                </div>
              )}

              {authTab === "employee" ? (
                <div>
                  {employeeStep === "sign_in" && (
                    <form
                      onSubmit={(e) => void handlePasswordLogin(e)}
                      className="employee-login-form"
                    >
                      <div className="form-field">
                        <label htmlFor="emp-email">
                          {text.employeeLogin.emailLabel}
                        </label>
                        <Input
                          id="emp-email"
                          type="email"
                          placeholder={text.employeeLogin.emailPlaceholder}
                          value={email}
                          onChange={setEmail}
                          isRequired
                          autoFocus
                        />
                      </div>
                      <div className="form-field">
                        <div className="form-field-header">
                          <label htmlFor="emp-password">
                            {text.employeeLogin.passwordLabel}
                          </label>
                          <button
                            type="button"
                            className="forgot-link-btn"
                            onClick={() => {
                              setEmployeeStep("forgot_password");
                              setError("");
                              setSuccessMsg("");
                            }}
                          >
                            {text.employeeLogin.forgotPasswordLink}
                          </button>
                        </div>
                        <div className="input-with-action">
                          <Input
                            id="emp-password"
                            type={showPassword ? "text" : "password"}
                            placeholder={text.employeeLogin.passwordPlaceholder}
                            value={password}
                            onChange={setPassword}
                            isRequired
                          />
                          <button
                            type="button"
                            className="input-action-btn"
                            onClick={() => setShowPassword(!showPassword)}
                            aria-label={
                              showPassword
                                ? text.employeeLogin.hidePassword
                                : text.employeeLogin.showPassword
                            }
                          >
                            {showPassword ? (
                              <EyeSlash size={18} />
                            ) : (
                              <Eye size={18} />
                            )}
                          </button>
                        </div>
                        <span className="form-helper-note">
                          {text.employeeLogin.signInNote}
                        </span>
                      </div>
                      <div className="form-actions">
                        <Button
                          variant="primary"
                          type="submit"
                          isDisabled={
                            Boolean(busy) || !email.trim() || !password
                          }
                        >
                          {busy === "login"
                            ? text.employeeLogin.signingIn
                            : text.employeeLogin.signInSubmit}
                          <ArrowRight size={18} />
                        </Button>
                      </div>
                    </form>
                  )}

                  {employeeStep === "set_initial_password" && setupContext && (
                    <form
                      onSubmit={(e) => void handleSetInitialPassword(e)}
                      className="employee-login-form"
                    >
                      <div className="password-stage-banner">
                        <strong>{text.employeeLogin.setPasswordTitle}</strong>
                        <p>
                          {text.employeeLogin.setPasswordSubtitle(
                            setupContext.name,
                          )}{" "}
                          ({setupContext.employeeCode})
                        </p>
                      </div>

                      <div className="form-field">
                        <label htmlFor="emp-new-password">
                          {text.employeeLogin.newPasswordLabel}
                        </label>
                        <div className="input-with-action">
                          <Input
                            id="emp-new-password"
                            type={showNewPassword ? "text" : "password"}
                            placeholder={
                              text.employeeLogin.newPasswordPlaceholder
                            }
                            value={newPassword}
                            onChange={setNewPassword}
                            isRequired
                            autoFocus
                          />
                          <button
                            type="button"
                            className="input-action-btn"
                            onClick={() => setShowNewPassword(!showNewPassword)}
                            aria-label={
                              showNewPassword
                                ? text.employeeLogin.hidePassword
                                : text.employeeLogin.showPassword
                            }
                          >
                            {showNewPassword ? (
                              <EyeSlash size={18} />
                            ) : (
                              <Eye size={18} />
                            )}
                          </button>
                        </div>
                        <ul
                          className="password-rules"
                          aria-label="Password requirements"
                        >
                          <li className={rules.length ? "met" : ""}>
                            <Check size={12} /> 10+ characters
                          </li>
                          <li className={rules.upper ? "met" : ""}>
                            <Check size={12} /> Uppercase letter
                          </li>
                          <li className={rules.lower ? "met" : ""}>
                            <Check size={12} /> Lowercase letter
                          </li>
                          <li className={rules.number ? "met" : ""}>
                            <Check size={12} /> Number
                          </li>
                          <li className={rules.special ? "met" : ""}>
                            <Check size={12} /> Special character
                          </li>
                        </ul>
                      </div>

                      <div className="form-field">
                        <label htmlFor="emp-confirm-password">
                          {text.employeeLogin.confirmPasswordLabel}
                        </label>
                        <div className="input-with-action">
                          <Input
                            id="emp-confirm-password"
                            type={showConfirmPassword ? "text" : "password"}
                            placeholder={
                              text.employeeLogin.confirmPasswordPlaceholder
                            }
                            value={confirmPassword}
                            onChange={setConfirmPassword}
                            isRequired
                          />
                          <button
                            type="button"
                            className="input-action-btn"
                            onClick={() =>
                              setShowConfirmPassword(!showConfirmPassword)
                            }
                            aria-label={
                              showConfirmPassword
                                ? text.employeeLogin.hidePassword
                                : text.employeeLogin.showPassword
                            }
                          >
                            {showConfirmPassword ? (
                              <EyeSlash size={18} />
                            ) : (
                              <Eye size={18} />
                            )}
                          </button>
                        </div>
                        {confirmPassword.length > 0 && !passwordsMatch && (
                          <span
                            className="form-helper-note"
                            style={{ color: "var(--crimson, #c62828)" }}
                          >
                            {text.employeeLogin.passwordMismatch}
                          </span>
                        )}
                      </div>

                      <div className="form-actions">
                        <Button
                          variant="primary"
                          type="submit"
                          isDisabled={
                            Boolean(busy) || !allRulesMet || !passwordsMatch
                          }
                        >
                          {busy === "set-initial-password"
                            ? text.employeeLogin.savingPassword
                            : text.employeeLogin.setPasswordSubmit}
                          <ArrowRight size={18} />
                        </Button>
                      </div>

                      <div className="mode-toggle-link">
                        <button
                          type="button"
                          onClick={() => {
                            setSetupContext(null);
                            setNewPassword("");
                            setConfirmPassword("");
                            setError("");
                            setEmployeeStep("sign_in");
                          }}
                        >
                          {text.employeeLogin.backToSignIn}
                        </button>
                      </div>
                    </form>
                  )}

                  {employeeStep === "forgot_password" && (
                    <form
                      onSubmit={(e) => void handleForgotPassword(e)}
                      className="employee-login-form"
                    >
                      <div className="password-stage-banner">
                        <strong>{text.employeeLogin.forgotTitle}</strong>
                        <p>{text.employeeLogin.forgotSubtitle}</p>
                      </div>

                      {successMsg && (
                        <div className="inline-success" role="status">
                          {successMsg}
                        </div>
                      )}

                      <div className="form-field">
                        <label htmlFor="emp-forgot-email">
                          {text.employeeLogin.emailLabel}
                        </label>
                        <Input
                          id="emp-forgot-email"
                          type="email"
                          placeholder={text.employeeLogin.emailPlaceholder}
                          value={email}
                          onChange={setEmail}
                          isRequired
                          autoFocus
                        />
                      </div>

                      <div className="form-actions">
                        <Button
                          variant="primary"
                          type="submit"
                          isDisabled={
                            Boolean(busy) || !email.trim() || resetCooldown > 0
                          }
                        >
                          {busy === "forgot-password"
                            ? text.employeeLogin.sendingReset
                            : resetCooldown > 0
                              ? `Resend in ${resetCooldown}s`
                              : text.employeeLogin.forgotSubmit}
                          <ArrowRight size={18} />
                        </Button>
                      </div>

                      <div className="mode-toggle-link">
                        <button
                          type="button"
                          onClick={() => {
                            setError("");
                            setSuccessMsg("");
                            setEmployeeStep("sign_in");
                          }}
                        >
                          {text.employeeLogin.backToSignIn}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              ) : (
                <>
                  <Button isDisabled={!!busy} onPress={() => void demo()}>
                    {busy === "default" ? text.openingDemo : text.exploreDemo}
                    <ArrowRight size={19} />
                  </Button>
                  {personas.data && personas.data.length > 0 && (
                    <section
                      className="persona-picker"
                      aria-labelledby="persona-picker-title"
                    >
                      <h3 id="persona-picker-title">{text.personas.title}</h3>
                      <p>{text.personas.body}</p>
                      <ul>
                        {personas.data.map((persona) => {
                          const role = personaRoleLabel(persona.roles);
                          return (
                            <li key={persona.key}>
                              <Button
                                variant="secondary"
                                className="persona-option"
                                isDisabled={!!busy}
                                aria-label={text.personas.signInAs(
                                  persona.name,
                                  role,
                                )}
                                onPress={() => void demo(persona.key)}
                              >
                                <span className="persona-name">
                                  {busy === persona.key
                                    ? text.personas.opening(persona.name)
                                    : persona.name}
                                  <small>{persona.title}</small>
                                </span>
                                <Badge>{role}</Badge>
                              </Button>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  )}
                </>
              )}

              {!config.data.demo && (
                <div style={{ marginTop: "16px" }}>
                  <a
                    className="button button-secondary"
                    href="/api/v1/auth/login"
                    style={{ width: "100%", justifyContent: "center" }}
                  >
                    <span className="microsoft-mark" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>
                    {text.microsoft}
                    <ArrowRight size={19} />
                  </a>
                </div>
              )}
            </>
          )}
          <p className="login-help">
            {text.helpIdentity}
            <br />
            {text.helpInvite}
          </p>
          <div className="login-divider" />
          <div className="login-access-note">
            <LockKey size={19} />
            <span>{text.accessNote}</span>
          </div>
        </div>
        <footer className="login-footer">
          <span>{text.footerBrand}</span>
          <Button variant="ghost" onPress={() => setHelp(true)}>
            {text.signInHelp} <ArrowUpRight size={15} />
          </Button>
        </footer>
      </section>
      <DialogPanel open={help} onOpenChange={setHelp} title={text.help.title}>
        <dl className="guide-list">
          <div>
            <dt>{text.help.teamQuestion}</dt>
            <dd>{text.help.teamAnswer}</dd>
          </div>
          <div>
            <dt>{text.help.joiningQuestion}</dt>
            <dd>{text.help.joiningAnswer}</dd>
          </div>
          {config.data?.demo && (
            <div>
              <dt>{text.help.previewQuestion}</dt>
              <dd>{text.help.previewAnswer}</dd>
            </div>
          )}
        </dl>
      </DialogPanel>
    </main>
  );
}
