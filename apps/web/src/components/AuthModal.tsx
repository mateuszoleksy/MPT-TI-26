import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AuthError, login, register } from '../auth';

export type AuthMode = 'login' | 'register';

type Props = { mode: AuthMode; onModeChange: (mode: AuthMode) => void; onClose: () => void };

export function AuthModal({ mode, onModeChange, onClose }: Props) {
  const client = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const submit = useMutation({
    mutationFn: () =>
      mode === 'login' ? login({ email, password }) : register({ email, password, name }),
    onSuccess: (user) => {
      client.setQueryData(['auth', 'me'], user);
      onClose();
    },
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !submit.isPending && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, submit.isPending]);

  const err = submit.error instanceof AuthError ? submit.error : null;
  const fieldError = (field: string) => err?.fieldErrors?.[field]?.[0];
  const isLogin = mode === 'login';
  const title = isLogin ? 'Zaloguj się' : 'Załóż konto';

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit.mutate();
  };

  const switchMode = () => {
    submit.reset();
    onModeChange(isLogin ? 'register' : 'login');
  };

  const field = (
    id: string,
    label: string,
    value: string,
    set: (v: string) => void,
    type: string,
    autoComplete: string,
  ) => (
    <div className="mb-3">
      <label htmlFor={`auth-${id}`} className="form-label">
        {label}
      </label>
      <div className="input-group has-validation">
        <input
          id={`auth-${id}`}
          type={type === 'password' && showPassword ? 'text' : type}
          autoComplete={autoComplete}
          className={`form-control ${fieldError(id) ? 'is-invalid' : ''}`}
          value={value}
          disabled={submit.isPending}
          onChange={(e) => set(e.target.value)}
        />
        {type === 'password' && (
          <button
            type="button"
            className="btn btn-outline-secondary"
            aria-label={showPassword ? 'Ukryj hasło' : 'Pokaż hasło'}
            aria-pressed={showPassword}
            title={showPassword ? 'Ukryj hasło' : 'Pokaż hasło'}
            onClick={() => setShowPassword(!showPassword)}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
              <circle cx="12" cy="12" r="3" />
              {showPassword && <path d="M4 4l16 16" />}
            </svg>
          </button>
        )}
        {fieldError(id) && <div className="invalid-feedback">{fieldError(id)}</div>}
      </div>
    </div>
  );

  return (
    <>
      <div
        className="modal d-block"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        onClick={(e) => e.target === e.currentTarget && !submit.isPending && onClose()}
      >
        <div className="modal-dialog modal-dialog-centered">
          <form className="modal-content" noValidate onSubmit={onSubmit}>
            <div className="modal-header">
              <h2 id="auth-title" className="modal-title h5">
                {title}
              </h2>
              <button
                type="button"
                className="btn-close"
                aria-label="Zamknij"
                disabled={submit.isPending}
                onClick={onClose}
              />
            </div>

            <div className="modal-body">
              {err && !err.fieldErrors && (
                <div className="alert alert-danger py-2" role="alert">
                  {err.message}
                </div>
              )}
              {!isLogin && field('name', 'Imię (opcjonalnie)', name, setName, 'text', 'given-name')}
              {field('email', 'E-mail', email, setEmail, 'email', 'email')}
              {field(
                'password',
                'Hasło',
                password,
                setPassword,
                'password',
                isLogin ? 'current-password' : 'new-password',
              )}
              {!isLogin && !fieldError('password') && (
                <div className="form-text mt-n2">Minimum 8 znaków.</div>
              )}
            </div>

            <div className="modal-footer justify-content-between">
              <button
                type="button"
                className="btn btn-link px-0"
                disabled={submit.isPending}
                onClick={switchMode}
              >
                {isLogin ? 'Nie masz konta? Załóż je' : 'Masz już konto? Zaloguj się'}
              </button>
              <button type="submit" className="btn btn-primary" disabled={submit.isPending}>
                {submit.isPending && (
                  <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
                )}
                {title}
              </button>
            </div>
          </form>
        </div>
      </div>
      <div className="modal-backdrop show" />
    </>
  );
}
