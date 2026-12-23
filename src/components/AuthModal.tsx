import { useState, useRef, useEffect, FormEvent } from "react";
import {
  signInWithPopup,
  signInWithPhoneNumber,
  RecaptchaVerifier,
  ConfirmationResult,
} from "firebase/auth";
import { X, Phone, ArrowLeft, Loader2, AlertCircle, ShieldCheck } from "lucide-react";
import { auth, googleProvider, facebookProvider, FIREBASE_PROJECT_ID } from "../lib/firebase";
import { RobotMascot } from "./RobotMascot";

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

const COUNTRY_CODES = [
  { code: "+91", label: "IN +91" },
  { code: "+1", label: "US +1" },
  { code: "+44", label: "UK +44" },
  { code: "+971", label: "AE +971" },
  { code: "+65", label: "SG +65" },
  { code: "+61", label: "AU +61" },
  { code: "+977", label: "NP +977" },
  { code: "+880", label: "BD +880" },
  { code: "+92", label: "PK +92" },
];

function mapAuthError(err: unknown, provider: "google" | "facebook" | "phone"): string {
  const code = (err as { code?: string })?.code || "";
  const msg = (err as { message?: string })?.message || "";
  const consoleUrl = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`;

  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return "Sign-in popup closed before completing.";
  }
  if (code === "auth/popup-blocked") {
    return "Popup blocked by browser. Please allow popups for this site and try again.";
  }
  if (code === "auth/operation-not-allowed") {
    const label = provider === "phone" ? "Phone" : provider === "facebook" ? "Facebook" : "Google";
    return `${label} Sign-In is not enabled yet. Enable it in Firebase Console (${consoleUrl}) under Sign-in method.`;
  }
  if (code === "auth/unauthorized-domain") {
    return `This domain (${window.location.hostname}) is not authorized yet in Firebase Auth settings.`;
  }
  if (code === "auth/account-exists-with-different-credential") {
    return "An account already exists with this email using a different sign-in method.";
  }
  if (code === "auth/invalid-phone-number") {
    return "Please enter a valid mobile number (digits only, without spaces).";
  }
  if (code === "auth/missing-phone-number") {
    return "Please enter your phone number.";
  }
  if (code === "auth/invalid-verification-code") {
    return "Incorrect OTP code. Please check the SMS and try again.";
  }
  if (code === "auth/code-expired") {
    return "OTP expired. Please request a new OTP.";
  }
  if (code === "auth/too-many-requests") {
    return "Too many attempts. Please wait a few minutes and try again.";
  }
  if (code === "auth/billing-not-enabled") {
    return "SMS OTP sending requires Phone Auth billing/Blaze or test phone numbers configured in Firebase Console.";
  }
  if (code === "auth/captcha-check-failed" || code === "auth/invalid-app-credential") {
    return "reCAPTCHA verification failed. Make sure Phone Sign-In and authorized domains are enabled in Firebase Console.";
  }
  return msg || "Authentication failed. Please try again.";
}

export function AuthModal({ open, onClose, onSuccess }: AuthModalProps) {
  const [step, setStep] = useState<"providers" | "phone" | "otp">("providers");
  const [countryCode, setCountryCode] = useState("+91");
  const [phoneDigits, setPhoneDigits] = useState("");
  const [otp, setOtp] = useState("");
  const [loading, setLoading] = useState<null | "google" | "facebook" | "send-otp" | "verify-otp">(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [resendSec, setResendSec] = useState(0);

  const confirmationRef = useRef<ConfirmationResult | null>(null);
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);
  const recaptchaHostRef = useRef<HTMLDivElement | null>(null);

  const clearRecaptcha = () => {
    if (recaptchaRef.current) {
      try {
        recaptchaRef.current.clear();
      } catch {
        // Ignore cleanup errors
      }
      recaptchaRef.current = null;
    }
    if (recaptchaHostRef.current) {
      recaptchaHostRef.current.innerHTML = "";
    }
  };

  useEffect(() => {
    if (!open) {
      setStep("providers");
      setError(null);
      setInfo(null);
      setOtp("");
      setLoading(null);
      clearRecaptcha();
      return;
    }
    return () => {
      clearRecaptcha();
    };
  }, [open]);

  useEffect(() => {
    if (resendSec <= 0) return;
    const t = window.setTimeout(() => setResendSec((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [resendSec]);

  if (!open) return null;

  const ensureRecaptcha = (): RecaptchaVerifier => {
    clearRecaptcha();
    if (!recaptchaHostRef.current) {
      throw new Error("Verification container not ready. Please try again.");
    }
    const container = document.createElement("div");
    recaptchaHostRef.current.appendChild(container);
    const verifier = new RecaptchaVerifier(auth, container, {
      size: "invisible",
    });
    recaptchaRef.current = verifier;
    return verifier;
  };

  const handleGoogleLogin = async () => {
    setError(null);
    setInfo(null);
    setLoading("google");
    try {
      await signInWithPopup(auth, googleProvider);
      onSuccess?.();
      onClose();
    } catch (err) {
      setError(mapAuthError(err, "google"));
    } finally {
      setLoading(null);
    }
  };

  const handleFacebookLogin = async () => {
    setError(null);
    setInfo(null);
    setLoading("facebook");
    try {
      await signInWithPopup(auth, facebookProvider);
      onSuccess?.();
      onClose();
    } catch (err) {
      setError(mapAuthError(err, "facebook"));
    } finally {
      setLoading(null);
    }
  };

  const handleSendOtp = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    setInfo(null);

    const cleaned = phoneDigits.replace(/\D/g, "");
    if (cleaned.length < 7 || cleaned.length > 15) {
      setError("Please enter a valid mobile number.");
      return;
    }

    const fullPhone = `${countryCode}${cleaned}`;
    setLoading("send-otp");
    try {
      const verifier = ensureRecaptcha();
      const result = await signInWithPhoneNumber(auth, fullPhone, verifier);
      confirmationRef.current = result;
      setStep("otp");
      setOtp("");
      setResendSec(30);
      setInfo(`OTP sent to ${fullPhone}`);
    } catch (err) {
      clearRecaptcha();
      setError(mapAuthError(err, "phone"));
    } finally {
      setLoading(null);
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const code = otp.replace(/\D/g, "");
    if (code.length !== 6) {
      setError("Please enter the 6-digit OTP code.");
      return;
    }
    if (!confirmationRef.current) {
      setError("Session expired. Please request a new OTP.");
      setStep("phone");
      return;
    }

    setLoading("verify-otp");
    try {
      await confirmationRef.current.confirm(code);
      clearRecaptcha();
      onSuccess?.();
      onClose();
    } catch (err) {
      setError(mapAuthError(err, "phone"));
    } finally {
      setLoading(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sign in to DOT AI"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-3xl bg-white/97 dark:bg-slate-900/97 border border-slate-200/70 dark:border-slate-800 shadow-2xl shadow-sky-900/20 p-6 relative"
      >
        {/* Top buttons */}
        {step !== "providers" && (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setInfo(null);
              setStep(step === "otp" ? "phone" : "providers");
            }}
            aria-label="Back"
            className="absolute left-3.5 top-3.5 w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign in dialog"
          className="absolute right-3.5 top-3.5 w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Robot Branding */}
        <div className="flex flex-col items-center text-center mb-5">
          <RobotMascot size="md" animated className="w-20 h-20 mb-2" />
          <h2 className="font-display text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
            {step === "providers"
              ? "Sign in to DOT AI"
              : step === "phone"
                ? "Continue with Phone"
                : "Enter OTP"}
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {step === "providers"
              ? "Save & sync your chats securely across devices"
              : step === "phone"
                ? "We'll send a 6-digit verification code via SMS"
                : `Enter the 6-digit code sent to ${countryCode}${phoneDigits.replace(/\D/g, "")}`}
          </p>
        </div>

        {/* Status / Error Messages */}
        {error && (
          <div className="mb-4 px-3.5 py-2.5 rounded-2xl bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 text-xs flex items-start gap-2 leading-relaxed break-words">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
        {info && !error && (
          <div className="mb-4 px-3.5 py-2.5 rounded-2xl bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 text-xs flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>{info}</span>
          </div>
        )}

        {/* Step 1: Provider Buttons */}
        {step === "providers" && (
          <div className="space-y-2.5">
            {/* Google Sign-In */}
            <button
              type="button"
              disabled={loading !== null}
              onClick={handleGoogleLogin}
              className="w-full min-h-[48px] px-4 rounded-2xl bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-750 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-sm font-medium flex items-center justify-center gap-3 shadow-sm transition active:scale-[0.98] disabled:opacity-60 cursor-pointer"
            >
              {loading === "google" ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
              )}
              <span>Continue with Google</span>
            </button>

            {/* Phone Number OTP */}
            <button
              type="button"
              disabled={loading !== null}
              onClick={() => {
                setError(null);
                setInfo(null);
                setStep("phone");
              }}
              className="w-full min-h-[48px] px-4 rounded-2xl bg-sky-500 hover:bg-sky-600 text-white text-sm font-medium flex items-center justify-center gap-3 shadow-sm shadow-sky-500/20 transition active:scale-[0.98] disabled:opacity-60 cursor-pointer"
            >
              <Phone className="w-4 h-4 shrink-0" />
              <span>Continue with Phone OTP</span>
            </button>

            {/* Facebook Sign-In */}
            <button
              type="button"
              disabled={loading !== null}
              onClick={handleFacebookLogin}
              className="w-full min-h-[48px] px-4 rounded-2xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-medium flex items-center justify-center gap-3 shadow-sm transition active:scale-[0.98] disabled:opacity-60 cursor-pointer"
            >
              {loading === "facebook" ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <svg className="w-5 h-5 shrink-0" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
                </svg>
              )}
              <span>Continue with Facebook</span>
            </button>

            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={onClose}
                className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition cursor-pointer"
              >
                Continue without signing in
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Phone Number Input */}
        {step === "phone" && (
          <form onSubmit={handleSendOtp} className="space-y-3">
            <div className="flex gap-2">
              <select
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
                aria-label="Country code"
                className="h-12 px-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400 cursor-pointer shrink-0"
              >
                {COUNTRY_CODES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
              <input
                type="tel"
                inputMode="numeric"
                autoFocus
                required
                value={phoneDigits}
                onChange={(e) => setPhoneDigits(e.target.value.replace(/[^\d\s-]/g, ""))}
                placeholder="98765 43210"
                aria-label="Mobile number"
                className="flex-1 min-w-0 h-12 px-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400 tabular-nums"
              />
            </div>

            <button
              type="submit"
              disabled={loading === "send-otp"}
              className="w-full min-h-[48px] rounded-2xl bg-sky-500 hover:bg-sky-600 text-white text-sm font-medium flex items-center justify-center gap-2 shadow-sm shadow-sky-500/20 transition active:scale-[0.98] disabled:opacity-60 cursor-pointer"
            >
              {loading === "send-otp" && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Send OTP</span>
            </button>
          </form>
        )}

        {/* Step 3: OTP Code Verification */}
        {step === "otp" && (
          <form onSubmit={handleVerifyOtp} className="space-y-3">
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              required
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="••••••"
              aria-label="6-digit OTP code"
              className="w-full h-14 px-4 rounded-2xl bg-slate-100 dark:bg-slate-800 text-center text-2xl font-mono tracking-[0.45em] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400"
            />

            <button
              type="submit"
              disabled={loading === "verify-otp" || otp.length !== 6}
              className="w-full min-h-[48px] rounded-2xl bg-sky-500 hover:bg-sky-600 text-white text-sm font-medium flex items-center justify-center gap-2 shadow-sm shadow-sky-500/20 transition active:scale-[0.98] disabled:opacity-60 cursor-pointer"
            >
              {loading === "verify-otp" && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Verify & Sign In</span>
            </button>

            <div className="flex items-center justify-between text-xs pt-1">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setInfo(null);
                  setStep("phone");
                }}
                className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                Change number
              </button>
              <button
                type="button"
                disabled={resendSec > 0 || loading === "send-otp"}
                onClick={() => handleSendOtp()}
                className="text-sky-600 dark:text-sky-400 disabled:text-slate-400 hover:underline cursor-pointer disabled:cursor-default"
              >
                {resendSec > 0 ? `Resend in ${resendSec}s` : "Resend OTP"}
              </button>
            </div>
          </form>
        )}

        {/* Invisible reCAPTCHA container for Phone OTP */}
        <div ref={recaptchaHostRef} />
      </div>
    </div>
  );
}
