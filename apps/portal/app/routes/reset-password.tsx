import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { Key } from "@phosphor-icons/react/dist/csr/Key";
import { LockKey } from "@phosphor-icons/react/dist/csr/LockKey";
import { Sun } from "@phosphor-icons/react/dist/csr/Sun";
import { Moon } from "@phosphor-icons/react/dist/csr/Moon";
import { Eye } from "@phosphor-icons/react/dist/csr/Eye";
import { EyeSlash } from "@phosphor-icons/react/dist/csr/EyeSlash";
import { Check } from "@phosphor-icons/react/dist/csr/Check";
import { CheckCircle } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { ArrowUpRight } from "@phosphor-icons/react/dist/csr/ArrowUpRight";
import { Button, Badge, Input } from "@anvi/ui";
import {
  employeeValidateResetToken,
  employeeResetPassword,
} from "../lib/api";
import { usePreferences } from "../lib/preferences";
import { Brand } from "../components/brand";
import { Aurora } from "../components/ambient";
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
import "./employee-login.css";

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

function evaluatePasswordRules(pw: string) {
  return {
    length: pw.length >= 10,
    upper: /[A-Z]/.test(pw),
    lower: /[a-z]/.test(pw),
    number: /[0-9]/.test(pw),
    special: /[^A-Za-z0-9]/.test(pw),
  };
}

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const { dark, update } = usePreferences();

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [completed, setCompleted] = useState(false);

  const validation = useQuery({
    queryKey: ["employee-reset-validate", token],
    queryFn: () => employeeValidateResetToken(token),
    enabled: token.length > 0 && !completed,
    retry: false,
    staleTime: 0,
  });

  const rules = evaluatePasswordRules(newPassword);
  const allRulesMet =
    rules.length && rules.upper && rules.lower && rules.number && rules.special;
  const passwordsMatch =
    confirmPassword.length > 0 && newPassword === confirmPassword;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    if (newPassword !== confirmPassword) {
      setError(text.employeeLogin.passwordMismatch);
      return;
    }
    setError("");
    setBusy(true);
    try {
      await employeeResetPassword({
        token,
        newPassword,
        confirmPassword,
      });
      setCompleted(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not reset your password.",
      );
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
            {completed ? (
              <CheckCircle size={28} weight="duotone" />
            ) : (
              <Key size={28} weight="duotone" />
            )}
          </div>
          <Badge>{text.badge}</Badge>

          {completed ? (
            <>
              <h2>{text.employeeLogin.passwordUpdatedTitle}</h2>
              <p>{text.employeeLogin.passwordUpdatedBody}</p>
              <div className="form-actions" style={{ marginTop: "16px" }}>
                <Link to="/login" className="no-underline">
                  <Button variant="primary">
                    {text.employeeLogin.goToSignIn}
                    <ArrowRight size={18} />
                  </Button>
                </Link>
              </div>
            </>
          ) : !token ? (
            <>
              <h2>{text.employeeLogin.resetExpiredTitle}</h2>
              <p className="inline-error" role="alert">
                This password reset link is incomplete or missing a token.
              </p>
              <div className="form-actions" style={{ marginTop: "12px" }}>
                <Link to="/login?mode=forgot" className="no-underline">
                  <Button variant="primary">
                    {text.employeeLogin.requestNewReset}
                    <ArrowRight size={18} />
                  </Button>
                </Link>
              </div>
            </>
          ) : validation.isLoading ? (
            <>
              <h2>{text.employeeLogin.resetPageTitle}</h2>
              <p>Verifying your reset link…</p>
            </>
          ) : validation.isError || !validation.data?.valid ? (
            <>
              <h2>{text.employeeLogin.resetExpiredTitle}</h2>
              <p className="inline-error" role="alert">
                {validation.data?.reason ??
                  (validation.error instanceof Error
                    ? validation.error.message
                    : "This password reset link is invalid or has expired.")}
              </p>
              <div className="form-actions" style={{ marginTop: "12px" }}>
                <Link to="/login?mode=forgot" className="no-underline">
                  <Button variant="primary">
                    {text.employeeLogin.requestNewReset}
                    <ArrowRight size={18} />
                  </Button>
                </Link>
              </div>
              <div className="mode-toggle-link">
                <Link to="/login">{text.employeeLogin.backToSignIn}</Link>
              </div>
            </>
          ) : (
            <>
              <h2>{text.employeeLogin.resetPageTitle}</h2>
              <p>
                {text.employeeLogin.resetPageSubtitle(
                  validation.data.email ?? "your account",
                )}
              </p>
              {error && (
                <p className="inline-error" role="alert">
                  {error}
                </p>
              )}
              <form
                onSubmit={(e) => void handleSubmit(e)}
                className="employee-login-form"
              >
                <div className="form-field">
                  <label htmlFor="reset-new-pw">
                    {text.employeeLogin.newPasswordLabel}
                  </label>
                  <div className="input-with-action">
                    <Input
                      id="reset-new-pw"
                      type={showNew ? "text" : "password"}
                      placeholder={text.employeeLogin.newPasswordPlaceholder}
                      value={newPassword}
                      onChange={setNewPassword}
                      isRequired
                      autoFocus
                    />
                    <button
                      type="button"
                      className="input-action-btn"
                      onClick={() => setShowNew(!showNew)}
                      aria-label={
                        showNew
                          ? text.employeeLogin.hidePassword
                          : text.employeeLogin.showPassword
                      }
                    >
                      {showNew ? <EyeSlash size={18} /> : <Eye size={18} />}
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
                  <label htmlFor="reset-confirm-pw">
                    {text.employeeLogin.confirmPasswordLabel}
                  </label>
                  <div className="input-with-action">
                    <Input
                      id="reset-confirm-pw"
                      type={showConfirm ? "text" : "password"}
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
                      onClick={() => setShowConfirm(!showConfirm)}
                      aria-label={
                        showConfirm
                          ? text.employeeLogin.hidePassword
                          : text.employeeLogin.showPassword
                      }
                    >
                      {showConfirm ? (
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
                    isDisabled={busy || !allRulesMet || !passwordsMatch}
                  >
                    {busy
                      ? text.employeeLogin.updatingPassword
                      : text.employeeLogin.resetSubmit}
                    <ArrowRight size={18} />
                  </Button>
                </div>

                <div className="mode-toggle-link">
                  <Link to="/login">{text.employeeLogin.backToSignIn}</Link>
                </div>
              </form>
            </>
          )}

          <div className="login-divider" />
          <div className="login-access-note">
            <LockKey size={19} />
            <span>{text.accessNote}</span>
          </div>
        </div>
        <footer className="login-footer">
          <span>{text.footerBrand}</span>
        </footer>
      </section>
    </main>
  );
}
