import { ArrowLeft, ArrowRight, CircleAlert, Eye, EyeOff, LockKeyhole, Mail, Network } from 'lucide-react';
import { FocusEvent, FormEvent, useId, useState } from 'react';
import { PublicAppearanceToggle, type PublicAppearanceProps } from './PublicAppearanceToggle';
import { IdeaWorkflowDemo } from './IdeaWorkflowDemo';
import './public-pages.css';

export type LoginSubmitResult =
  | { ok: true }
  | { ok: false; message: string };

interface LoginPageProps extends PublicAppearanceProps {
  onSubmit: (email: string, password: string) => Promise<LoginSubmitResult>;
  isLoading: boolean;
  onBackHome: () => void;
}

export function LoginPage({ onSubmit, isLoading, onBackHome, colorMode, onColorModeChange }: LoginPageProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({ email: '', password: '' });
  const [submissionError, setSubmissionError] = useState('');
  const [formFocused, setFormFocused] = useState(false);
  const emailId = useId();
  const passwordId = useId();
  const emailErrorId = useId();
  const passwordErrorId = useId();
  const submissionErrorId = useId();

  const clearFieldError = (field: 'email' | 'password') => {
    setFieldErrors((current) => ({ ...current, [field]: '' }));
    setSubmissionError('');
  };

  const keepFocusedFieldVisible = (event: FocusEvent<HTMLInputElement>) => {
    if (typeof window.matchMedia !== 'function' || !window.matchMedia('(max-width: 640px)').matches) return;
    const input = event.currentTarget;
    window.requestAnimationFrame(() => {
      input.scrollIntoView({ behavior: 'auto', block: 'center' });
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isLoading) return;

    const trimmedEmail = email.trim();
    const nextFieldErrors = {
      email: !trimmedEmail
        ? 'Masukkan email Anda.'
        : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)
          ? 'Masukkan format email yang valid.'
          : '',
      password: !password ? 'Masukkan kata sandi Anda.' : '',
    };
    setFieldErrors(nextFieldErrors);
    setSubmissionError('');
    if (nextFieldErrors.email || nextFieldErrors.password) {
      window.requestAnimationFrame(() => document.getElementById(nextFieldErrors.email ? emailId : passwordId)?.focus());
      return;
    }

    try {
      const result = await onSubmit(trimmedEmail, password);
      if (!result.ok) {
        setSubmissionError(result.message);
      }
    } catch (err) {
      setSubmissionError(err instanceof Error ? err.message : 'Login gagal. Coba kembali.');
    }
  };

  return (
    <div className="access-page">
      <header className="public-nav access-nav">
        <button className="public-brand" type="button" onClick={onBackHome} aria-label="Kembali ke halaman utama Peta Community"><span className="public-brand-mark" aria-hidden="true"><Network size={21} /></span><span>Peta <b>Community</b></span></button>
        <PublicAppearanceToggle {...(colorMode ? { colorMode } : {})} {...(onColorModeChange ? { onColorModeChange } : {})} />
      </header>
      <main className="access-layout">
      <section className="access-form-region" aria-labelledby="login-title"
        onFocusCapture={() => setFormFocused(true)}
        onBlurCapture={(event) => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFormFocused(false);
        }}>
        <div className="access-form-wrap">
          <button className="access-back" type="button" onClick={onBackHome}>
            <ArrowLeft size={16} aria-hidden="true" /> Kembali ke halaman utama
          </button>

          <div className="access-form-heading">
            <p className="public-eyebrow">Selamat datang kembali</p>
            <h1 id="login-title">Masuk ke akun Anda</h1>
            <p>Gunakan email dan kata sandi akun yang telah ditambahkan ke workspace ini.</p>
          </div>

            <form className="access-form" onSubmit={handleSubmit} noValidate aria-busy={isLoading}>
            <div className="access-field">
              <label htmlFor={emailId}>Email</label>
              <div className="access-input-wrap">
                <Mail size={17} aria-hidden="true" />
                <input
                  id={emailId}
                  type="email"
                  value={email}
                  placeholder="nama@example.test"
                  onChange={(event) => {
                    setEmail(event.target.value);
                    clearFieldError('email');
                  }}
                  onFocus={keepFocusedFieldVisible}
                  autoComplete="username"
                  autoFocus
                  inputMode="email"
                  required
                  readOnly={isLoading}
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? emailErrorId : undefined}
                />
              </div>
              {fieldErrors.email ? <span className="access-field-error" id={emailErrorId}>{fieldErrors.email}</span> : null}
            </div>

            <div className="access-field">
              <label htmlFor={passwordId}>Password</label>
              <div className="access-input-wrap">
                <LockKeyhole size={17} aria-hidden="true" />
                <input
                  id={passwordId}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  placeholder="Masukkan password"
                  onChange={(event) => {
                    setPassword(event.target.value);
                    clearFieldError('password');
                  }}
                  onFocus={keepFocusedFieldVisible}
                  autoComplete="current-password"
                  required
                  readOnly={isLoading}
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={fieldErrors.password ? passwordErrorId : undefined}
                />
                <button
                  className="access-password-toggle"
                  type="button"
                  onClick={() => !isLoading && setShowPassword((visible) => !visible)}
                  aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                  aria-pressed={showPassword}
                  aria-disabled={isLoading}
                >
                  {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>
              {fieldErrors.password ? <span className="access-field-error" id={passwordErrorId}>{fieldErrors.password}</span> : null}
            </div>

            {submissionError ? (
              <div className="access-error" id={submissionErrorId} role="alert">
                <CircleAlert size={17} aria-hidden="true" />
                <p>{submissionError}</p>
              </div>
            ) : null}

            <button className="login-submit access-submit" type="submit" aria-disabled={isLoading} aria-busy={isLoading}>
              {isLoading ? <span className="access-spinner" aria-hidden="true" /> : null}
              {isLoading ? 'Menyiapkan workspace...' : 'Masuk ke workspace'}
              {!isLoading ? <ArrowRight size={18} aria-hidden="true" /> : null}
            </button>
            <span className="sr-only" role="status" aria-live="polite">{isLoading ? 'Login sedang diproses.' : ''}</span>
            </form>
          <div className="access-note">
            <LockKeyhole size={16} aria-hidden="true" />
            <p><strong>Tidak ada registrasi publik.</strong> Jika akun Anda belum tersedia, hubungi pemilik workspace untuk ditambahkan.</p>
          </div>
        </div>
      </section>
      <section className="access-context" aria-labelledby="access-context-title">
        <div className="access-context-copy"><p className="public-eyebrow">Ruang untuk ide berikutnya</p><h2 id="access-context-title">Lanjutkan ide.<br /><span>Temukan alur baru.</span></h2><p>Rencana besar boleh dimulai dari satu catatan kecil. Buka peta Anda dan sambungkan langkah berikutnya.</p></div>
        <IdeaWorkflowDemo compact paused={formFocused || isLoading} />
        <p className="access-context-note">Contoh alur untuk dicoba. Peta Anda tersedia setelah masuk.</p>
      </section>
      </main>
    </div>
  );
}
