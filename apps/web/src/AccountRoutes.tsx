import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuthUser } from '@promo/shared';
import { me } from './auth';
import { App } from './App';
import { AuthNav } from './components/AuthNav';
import { AuthModal, type AuthMode } from './components/AuthModal';

type Navigate = (path: string) => void;

const navigatePage: Navigate = (path) => window.location.replace(path);

function useSession() {
  return useQuery({
    queryKey: ['auth', 'me'],
    queryFn: me,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchInterval: 30_000,
  });
}

function SessionLoading() {
  return (
    <main className="container py-5">
      <p role="status">Sprawdzanie sesji...</p>
    </main>
  );
}

function SessionError({ onRetry }: { onRetry: () => void }) {
  return (
    <main className="container py-5">
      <div className="alert alert-danger" role="alert">
        Nie udało się sprawdzić sesji. Spróbuj ponownie.
      </div>
      <button className="btn btn-primary" onClick={onRetry}>
        Ponów próbę
      </button>
      <a className="btn btn-link" href="/">
        Wróć do ofert
      </a>
    </main>
  );
}

export function ProtectedAccount({ navigate }: { navigate: Navigate }) {
  const session = useSession();

  useEffect(() => {
    if (!session.isFetching && !session.isError && session.data === null) {
      navigate('/logowanie');
    }
  }, [session.isFetching, session.isError, session.data, navigate]);

  if (session.isError) {
    return <SessionError onRetry={() => void session.refetch()} />;
  }

  if (session.isPending || !session.data) {
    return <SessionLoading />;
  }

  return (
    <main className="container py-5">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <h1 className="h3">Moje konto</h1>
        <AuthNav />
      </div>

      <div className="card">
        <div className="card-body">
          <h2 className="h5">Dane użytkownika</h2>
          <p>Imię: {session.data.name ?? 'Nie podano'}</p>
          <p>E-mail: {session.data.email}</p>
        </div>
      </div>

      <a className="btn btn-outline-primary mt-3" href="/">
        Wróć do ofert
      </a>
    </main>
  );
}

export function LoginPage({ navigate }: { navigate: Navigate }) {
  const session = useSession();
  const client = useQueryClient();
  const [mode, setMode] = useState<AuthMode>('login');

  useEffect(() => {
    if (!session.isFetching && !session.isError && session.data) {
      navigate('/konto');
    }
  }, [session.isFetching, session.isError, session.data, navigate]);

  if (session.isError) {
    return <SessionError onRetry={() => void session.refetch()} />;
  }

  if (session.isPending || session.data) {
    return <SessionLoading />;
  }

  return (
    <main className="container py-5">
      <h1 className="h3">Zaloguj się, aby przejść do konta</h1>
      <AuthModal
        mode={mode}
        onModeChange={setMode}
        onClose={() => {
          if (!client.getQueryData<AuthUser | null>(['auth', 'me'])) {
            navigate('/');
          }
        }}
      />
    </main>
  );
}

export function AccountRoutes({
  path = window.location.pathname,
  navigate = navigatePage,
}: {
  path?: string;
  navigate?: Navigate;
}) {
  if (path === '/konto') {
    return <ProtectedAccount navigate={navigate} />;
  }

  if (path === '/logowanie') {
    return <LoginPage navigate={navigate} />;
  }

  return <App />;
}
