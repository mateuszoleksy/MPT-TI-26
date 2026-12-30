# Kontrakt API logowania (MPT26-101)

Schematy Zod i typy TS leżą w `packages/shared/src/auth.ts` (eksport z `@promo/shared`).

## Sesja i cookie

Logowanie działa na sesji w Postgresie i cookie `promo_session` (`HttpOnly; Path=/; SameSite=Lax; Max-Age=604800`, czyli 7 dni). Na produkcji z HTTPS dochodzi `Secure` (`AUTH_COOKIE_SECURE=true`).

- Hasło zapisujemy tylko jako hash `crypto.scrypt` (każde hasło z osobnym losowym saltem), nigdy jawnie.
- Token w cookie to losowe 32 bajty (`hex`), w bazie trzymamy tylko `HMAC-SHA256(token, AUTH_SESSION_SECRET)`.
- W odpowiedziach nigdy nie zwracamy `passwordHash`.
- Na froncie przy każdym zapytaniu do `/api/auth/*` trzeba podać `credentials: 'include'`.

## Endpointy

### `POST /api/auth/register`

Tworzy konto, zakłada sesję i ustawia `promo_session`. `name` jest opcjonalne (`1-80` znaków po `trim`), `email` sprowadzamy do małych liter i przycinamy spacje, `password` ma `8-128` znaków (spacji z hasła nie wycinamy).

Request:

```json
{ "email": "student@example.com", "password": "bezpieczneHaslo123", "name": "Jan Kowalski" }
```

`201 Created`:

```json
{
  "user": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "email": "student@example.com",
    "name": "Jan Kowalski",
    "createdAt": "2026-12-14T19:00:00.000Z"
  }
}
```

(bez podanego `name` zwraca `"name": null`). Błędy: `400 VALIDATION_ERROR`, `409 EMAIL_TAKEN`.

### `POST /api/auth/login`

Request:

```json
{ "email": "student@example.com", "password": "bezpieczneHaslo123" }
```

`200 OK`: taki sam JSON z `{ "user": ... }` i `Set-Cookie`.
Błędy: `400 VALIDATION_ERROR`, `401 INVALID_CREDENTIALS` (ten sam komunikat dla złego maila i hasła).

### `POST /api/auth/logout`

Unieważnia sesję w bazie (jeśli była) i czyści cookie (`Max-Age=0`). Zwraca `200 OK` również wtedy, gdy nikt nie był zalogowany:

```json
{ "ok": true }
```

### `GET /api/auth/me`

Zwraca `200 OK` z `{ "user": ... }` na podstawie `promo_session`. Gdy brak sesji lub wygasła, zwraca `401` (`UNAUTHORIZED` albo `SESSION_EXPIRED`).

## Format błędów

```json
{
  "code": "VALIDATION_ERROR",
  "message": "Nieprawidłowe dane formularza.",
  "fieldErrors": { "email": ["Podaj poprawny adres e-mail."] }
}
```

Kody w `AuthErrorCodeSchema`: `VALIDATION_ERROR` (`400`), `EMAIL_TAKEN` (`409`), `INVALID_CREDENTIALS` (`401`), `UNAUTHORIZED` (`401`), `SESSION_EXPIRED` (`401`), `INTERNAL_ERROR` (`500`). `fieldErrors` jest opcjonalne.

## Baza, env i front

### Baza (`MPT26-102`)

- `users`: `id`, unikalny `email`, `password_hash`, `name`, `created_at`
- `user_sessions`: `id`, `user_id` (FK do `users.id` z `ON DELETE CASCADE`), unikalny `token_hash`, `expires_at`, `revoked_at`, `created_at`

### Zmienne środowiskowe (`MPT26-107`)

- `AUTH_SESSION_SECRET`: losowy sekret do podpisywania tokenów sesji
- `AUTH_COOKIE_SECURE`: `false` lokalnie, `true` na hostingu (HTTPS)
- `CORS_ORIGIN`: opcjonalnie, jeśli front i API stoją pod innymi domenami

### Front i ochrona tras (`MPT26-104`, `MPT26-105`)

- Importujcie `AUTH_ROUTES` i typy z `@promo/shared`.
- Publiczne oferty działają bez konta.
- Widoki chronione sprawdzają `GET /api/auth/me` i przy `401` przekierowują na logowanie.

## Ochrona tras i widoków (MPT26-105)

### Frontend

- `/` – publiczna wyszukiwarka ofert.
- `/konto` – chroniony widok danych użytkownika.
- `/logowanie` – formularz logowania z powrotem do widoku konta.

Chroniony widok korzysta z istniejącego `GET /api/auth/me`.
Brak sesji lub jej wygaśnięcie powodują przekierowanie na logowanie.
Sesja jest sprawdzana ponownie co 30 sekund oraz po powrocie do okna aplikacji.
Błąd weryfikacji sesji blokuje dostęp do chronionego widoku.

### Backend

Funkcja `withAuthenticatedUser` w `apps/api/src/auth-guard.ts`
umożliwia zabezpieczenie wybranych endpointów Fastify.

Przyjmuje funkcję weryfikującą rzeczywistą sesję oraz właściwy handler
endpointu. Obsługuje odpowiedzi 401 dla braku lub wygaśnięcia sesji
oraz 500 w przypadku błędu jej weryfikacji.

Mechanizm został przetestowany z symulowanym resolverem sesji.
Podłączenie rzeczywistego resolvera i wybór chronionych endpointów
pozostają do wykonania po zakończeniu MPT26-103.

Publiczne endpointy ofert i healthcheck pozostają dostępne bez logowania.
