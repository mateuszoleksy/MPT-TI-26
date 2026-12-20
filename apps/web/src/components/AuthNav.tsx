import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { logout, me } from '../auth';
import { AuthModal, type AuthMode } from './AuthModal';

export function AuthNav() {
  const client = useQueryClient();
  const [modal, setModal] = useState<AuthMode | null>(null);

  const session = useQuery({ queryKey: ['auth', 'me'], queryFn: me, retry: false });

  const signOut = useMutation({
    mutationFn: logout,
    onSuccess: () => client.setQueryData(['auth', 'me'], null),
  });

  useEffect(() => {
    document.body.classList.toggle('modal-open', modal !== null);
  }, [modal]);

  if (session.isPending) return null;
  const user = session.data ?? null;

  if (user) {
    return (
      <div className="d-flex align-items-center gap-2">
        <span
          className="small text-body-secondary text-truncate d-none d-sm-inline"
          style={{ maxWidth: 180 }}
          title={user.email}
        >
          Cześć, {user.name ?? user.email}
        </span>
        <button
          type="button"
          className="btn btn-sm btn-outline-secondary"
          disabled={signOut.isPending}
          onClick={() => signOut.mutate()}
        >
          {signOut.isPending && (
            <span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />
          )}
          Wyloguj
        </button>
        {signOut.error && (
          <span className="small text-danger" role="alert">
            Nie udało się wylogować.
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="d-flex align-items-center gap-2">
      <button
        type="button"
        className="btn btn-sm btn-outline-primary"
        onClick={() => setModal('login')}
      >
        Zaloguj
      </button>
      <button type="button" className="btn btn-sm btn-primary" onClick={() => setModal('register')}>
        Załóż konto
      </button>
      {modal && <AuthModal mode={modal} onModeChange={setModal} onClose={() => setModal(null)} />}
    </div>
  );
}
